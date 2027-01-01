import 'reflect-metadata';
import {
  createHash,
  generateKeyPairSync,
  randomUUID,
  sign as signData,
  type KeyObject,
} from 'node:crypto';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { Logger } from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/configure-app';
import {
  redactHeaders,
  setStructuredLogSink,
} from '../../src/common/structured-logger';
import {
  authConfigWarnings,
  parseSessionConfig,
  validateAuthConfig,
  type UnmappedAccess,
} from '../../src/auth/auth-config';
import { AuthGuard } from '../../src/auth/auth.guard';
import { isSecureRequest } from '../../src/auth/cookies';
import { accountChooserPrompt, OidcClient } from '../../src/auth/oidc-client';
import { createPkcePair } from '../../src/auth/pkce';
import { validateReturnTo } from '../../src/auth/return-to';
import { mapRoles } from '../../src/auth/roles';
import { InMemorySessionStore } from '../../src/auth/session-store';
import { verifyIdTokenSignature, type JwkKey } from '../../src/auth/jwt';
import { startResourceHarness } from './support/harness';
import type { ResourceHarness } from './support/harness';
import { integrationAppUrl } from './support/nest-app';

const CLIENT_ID = 'flowboard-integration';
const CLIENT_SECRET = 'integration-client-secret';
const REDIRECT_URI = 'http://127.0.0.1/api/auth/callback';

interface IssuedCode {
  codeChallenge: string;
  nonce: string;
  claims: Record<string, unknown>;
  nonceOverride?: string;
  corruptSignature?: boolean;
  /** Signs with a key the JWKS does not publish, under the published `kid`. */
  foreignSignature?: boolean;
}

interface MockIdp {
  issuer: string;
  clientId: string;
  close(): Promise<void>;
  issue(
    entry: Omit<IssuedCode, 'codeChallenge'> & { codeChallenge: string }
  ): string;
  jwks(): { keys: Record<string, unknown>[] };
  /** Publishes a fresh signing key and signs subsequent tokens with it. */
  rotateKey(): void;
  /** Makes the token endpoint answer 503 to simulate a provider outage. */
  setTokenOutage(on: boolean): void;
  requests: { token: URLSearchParams[] };
}

function signJwt(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
  privateKey: KeyObject
): string {
  const encodedHeader = Buffer.from(JSON.stringify(header)).toString(
    'base64url'
  );
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString(
    'base64url'
  );
  const signature = signData(
    'sha256',
    Buffer.from(`${encodedHeader}.${encodedPayload}`, 'ascii'),
    privateKey
  ).toString('base64url');
  return `${encodedHeader}.${encodedPayload}.${signature}`;
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function sendJson(response: ServerResponse, status: number, body: unknown) {
  response.statusCode = status;
  response.setHeader('content-type', 'application/json');
  response.end(JSON.stringify(body));
}

/**
 * In-process OIDC provider: discovery, JWKS, and a token endpoint that enforces
 * PKCE S256 exactly like a production IdP. Tokens are real RS256 JWTs signed
 * with a freshly generated key, so the backend's signature and claim checks
 * run against cryptographic material rather than stubs.
 */
async function startMockIdp(
  metadata: Record<string, unknown> = {}
): Promise<MockIdp> {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  }) as { publicKey: KeyObject; privateKey: KeyObject };
  // A second keypair the JWKS never publishes: a token signed with it carries
  // the published `kid`, so only the real cryptographic check can reject it.
  const { privateKey: foreignPrivateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
  }) as { privateKey: KeyObject };
  const publicJwk = publicKey.export({ format: 'jwk' }) as Record<
    string,
    unknown
  >;
  let kid = 'integration-key-1';
  let publishedJwk = { ...publicJwk, kid, alg: 'RS256', use: 'sig' };
  let signingKey: KeyObject = privateKey;
  let rotations = 1;
  const codes = new Map<string, IssuedCode>();
  const requests: { token: URLSearchParams[] } = { token: [] };
  let tokenOutage = false;
  let issuer = '';

  const server: Server = createServer(async (request, response) => {
    const url = new URL(request.url ?? '/', issuer);
    if (url.pathname === '/.well-known/openid-configuration') {
      return sendJson(response, 200, {
        issuer,
        authorization_endpoint: `${issuer}/authorize`,
        token_endpoint: `${issuer}/token`,
        jwks_uri: `${issuer}/jwks`,
        response_types_supported: ['code'],
        subject_types_supported: ['public'],
        id_token_signing_alg_values_supported: ['RS256'],
        ...metadata,
      });
    }
    if (url.pathname === '/jwks') {
      return sendJson(response, 200, { keys: [publishedJwk] });
    }
    if (url.pathname === '/token' && request.method === 'POST') {
      if (tokenOutage) {
        return sendJson(response, 503, { error: 'temporarily_unavailable' });
      }
      const params = new URLSearchParams(await readBody(request));
      requests.token.push(params);
      const code = params.get('code') ?? '';
      const issued = codes.get(code);
      codes.delete(code);
      const verifier = params.get('code_verifier') ?? '';
      const challenge = createHash('sha256')
        .update(verifier, 'ascii')
        .digest('base64url');
      if (
        !issued ||
        params.get('grant_type') !== 'authorization_code' ||
        params.get('redirect_uri') !== REDIRECT_URI ||
        params.get('client_id') !== CLIENT_ID ||
        params.get('client_secret') !== CLIENT_SECRET ||
        challenge !== issued.codeChallenge
      ) {
        return sendJson(response, 400, { error: 'invalid_grant' });
      }
      const now = Math.floor(Date.now() / 1000);
      const claims = issued.claims;
      const token = signJwt(
        {
          alg: 'RS256',
          kid: issued.corruptSignature ? 'unknown-key' : kid,
          typ: 'JWT',
        },
        {
          iss: issuer,
          aud: CLIENT_ID,
          iat: now,
          exp: now + 3600,
          nonce: issued.nonceOverride ?? issued.nonce,
          ...claims,
        },
        issued.foreignSignature ? foreignPrivateKey : signingKey
      );
      return sendJson(response, 200, {
        token_type: 'Bearer',
        expires_in: 3600,
        access_token: 'opaque-access-token',
        id_token: token,
      });
    }
    sendJson(response, 404, { error: 'not_found' });
  });

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  issuer = `http://127.0.0.1:${port}`;
  return {
    issuer,
    clientId: CLIENT_ID,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close(error => (error ? reject(error) : resolve()))
      ),
    issue: entry => {
      const code = `code-${randomUUID()}`;
      codes.set(code, entry);
      return code;
    },
    jwks: () => ({ keys: [publishedJwk] }),
    rotateKey: () => {
      const pair = generateKeyPairSync('rsa', { modulusLength: 2048 }) as {
        publicKey: KeyObject;
        privateKey: KeyObject;
      };
      rotations += 1;
      kid = `integration-key-${rotations}`;
      signingKey = pair.privateKey;
      publishedJwk = {
        ...(pair.publicKey.export({ format: 'jwk' }) as Record<
          string,
          unknown
        >),
        kid,
        alg: 'RS256',
        use: 'sig',
      };
    },
    setTokenOutage: on => {
      tokenOutage = on;
    },
    requests,
  };
}

/** Runs `work` with some settings changed, then puts the old ones back. */
async function withEnv<T>(
  values: Record<string, string>,
  work: () => Promise<T> | T
): Promise<T> {
  const previous = Object.keys(values).map(
    key => [key, process.env[key]] as const
  );
  Object.assign(process.env, values);
  try {
    return await work();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

describe('BL-49 OIDC Authorization Code + PKCE sessions (AUTH_MODE=enforced)', () => {
  let harness: ResourceHarness;
  let idp: MockIdp;
  let baseUrl: string;
  const envKeys = [
    'AUTH_MODE',
    'OIDC_ISSUER',
    'OIDC_CLIENT_ID',
    'OIDC_CLIENT_SECRET',
    'OIDC_REDIRECT_URI',
    'OIDC_SCOPES',
    'OIDC_ROLE_CLAIM',
    'OIDC_ADMIN_ROLES',
    'OIDC_MEMBER_ROLES',
    'OIDC_ADMIN_EMAILS',
    'OIDC_MEMBER_EMAILS',
    'OIDC_UNMAPPED_ACCESS',
    'THROTTLE_AUTH_LIMIT',
  ];

  beforeAll(async () => {
    idp = await startMockIdp();
    // This suite signs in dozens of times from one address; the dedicated
    // auth budget is asserted in throttler.integration.spec.ts instead.
    process.env.THROTTLE_AUTH_LIMIT = '100000';
    process.env.AUTH_MODE = 'enforced';
    process.env.OIDC_ISSUER = idp.issuer;
    process.env.OIDC_CLIENT_ID = CLIENT_ID;
    process.env.OIDC_CLIENT_SECRET = CLIENT_SECRET;
    process.env.OIDC_REDIRECT_URI = REDIRECT_URI;
    process.env.OIDC_SCOPES = 'openid profile email';
    process.env.OIDC_ROLE_CLAIM = 'roles';
    process.env.OIDC_ADMIN_ROLES = 'admin';
    process.env.OIDC_MEMBER_ROLES = 'member';
    harness = await startResourceHarness();
    baseUrl = integrationAppUrl(harness.app);
  });

  afterAll(async () => {
    setStructuredLogSink();
    await harness?.close();
    await idp?.close();
    for (const key of envKeys) delete process.env[key];
  });

  async function call(
    path: string,
    init: {
      method?: string;
      cookie?: string;
      csrf?: string;
      body?: unknown;
      headers?: Record<string, string>;
    } = {},
    target: string = baseUrl
  ): Promise<Response> {
    const headers: Record<string, string> = {};
    if (init.cookie) headers.cookie = init.cookie;
    if (init.csrf) headers['x-csrf-token'] = init.csrf;
    if (init.body !== undefined) headers['content-type'] = 'application/json';
    Object.assign(headers, init.headers);
    return fetch(`${target}${path}`, {
      method: init.method ?? 'GET',
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      redirect: 'manual',
    });
  }

  function cookieValues(response: Response): Record<string, string> {
    const values: Record<string, string> = {};
    for (const header of response.headers.getSetCookie()) {
      const [pair = ''] = header.split(';');
      const index = pair.indexOf('=');
      if (index <= 0) continue;
      values[pair.slice(0, index).trim()] = decodeURIComponent(
        pair.slice(index + 1).trim()
      );
    }
    return values;
  }

  async function beginLogin(returnTo?: string, target?: string) {
    const query =
      returnTo === undefined ? '' : `?returnTo=${encodeURIComponent(returnTo)}`;
    const response = await call(`/api/auth/login${query}`, {}, target);
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get('location') ?? '');
    const tx = cookieValues(response)['fb_auth_tx'];
    return {
      response,
      location,
      tx,
      state: location.searchParams.get('state') ?? '',
      nonce: location.searchParams.get('nonce') ?? '',
      codeChallenge: location.searchParams.get('code_challenge') ?? '',
    };
  }

  async function signIn(
    claims: Record<string, unknown>,
    returnTo = '/board',
    target?: string
  ): Promise<{
    login: Awaited<ReturnType<typeof beginLogin>>;
    code: string;
    sessionId: string;
    csrf: string;
    cookie: string;
    setCookies: string[];
  }> {
    const login = await beginLogin(returnTo, target);
    const code = idp.issue({
      codeChallenge: login.codeChallenge,
      nonce: login.nonce,
      claims,
    });
    const callback = await call(
      `/api/auth/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(login.state)}`,
      { cookie: `fb_auth_tx=${login.tx}` },
      target
    );
    expect(callback.status).toBe(302);
    const cookies = cookieValues(callback);
    return {
      login,
      code,
      sessionId: cookies.fb_session,
      csrf: cookies.fb_csrf,
      cookie: `fb_session=${cookies.fb_session}`,
      setCookies: callback.headers.getSetCookie(),
    };
  }

  /** Completes one sign-in and returns the callback's answer, whatever it is. */
  async function finishLogin(
    claims: Record<string, unknown>,
    options: { returnTo?: string; cookie?: string } = {}
  ): Promise<Response> {
    const login = await beginLogin(options.returnTo);
    const code = idp.issue({
      codeChallenge: login.codeChallenge,
      nonce: login.nonce,
      claims,
    });
    return call(
      `/api/auth/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(login.state)}`,
      {
        cookie: [`fb_auth_tx=${login.tx}`, options.cookie]
          .filter(Boolean)
          .join('; '),
      }
    );
  }

  async function rolesOf(cookie: string): Promise<string[]> {
    const response = await call('/api/auth/session', { cookie });
    const body = (await response.json()) as {
      principal: { roles: string[] } | null;
    };
    return body.principal?.roles ?? [];
  }

  it('rejects anonymous access to protected routes while probes stay public', async () => {
    for (const [method, path] of [
      ['GET', '/api/tasks'],
      ['GET', '/api/states'],
      ['GET', '/api/assignees'],
      ['GET', '/api/health'],
      ['POST', '/api/tasks'],
      ['DELETE', '/api/assignees/x'],
    ] as const) {
      const response = await call(path, {
        method,
        ...(method === 'POST' ? { body: {} } : {}),
      });
      expect(response.status).toBe(401);
      const body = (await response.json()) as Record<string, unknown>;
      expect(body).toMatchObject({ statusCode: 401 });
      expect(body).not.toHaveProperty('stack');
    }
    for (const path of ['/api/health/live', '/api/health/ready']) {
      expect((await call(path)).status).toBe(200);
    }
    const anonymous = await call('/api/auth/session');
    expect(anonymous.status).toBe(200);
    expect(await anonymous.json()).toEqual({
      authenticated: false,
      mode: 'enforced',
      principal: null,
    });
  });

  it('completes the Authorization Code + PKCE handshake and establishes a session', async () => {
    const loginResponse = await call('/api/auth/login?returnTo=%2Fboard');
    expect(loginResponse.status).toBe(302);
    const location = new URL(loginResponse.headers.get('location') ?? '');
    expect(`${location.origin}${location.pathname}`).toBe(
      `${idp.issuer}/authorize`
    );
    expect(location.searchParams.get('response_type')).toBe('code');
    expect(location.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(location.searchParams.get('redirect_uri')).toBe(REDIRECT_URI);
    expect(location.searchParams.get('scope')).toContain('openid');
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');
    expect(location.searchParams.get('code_challenge')).toMatch(/^[\w-]{43}$/);
    expect(location.searchParams.get('state')).toMatch(/^[\w-]{20,}$/);
    expect(location.searchParams.get('nonce')).toMatch(/^[\w-]{20,}$/);
    expect(loginResponse.headers.get('cache-control')).toBe('no-store');
    const txCookie = loginResponse.headers.getSetCookie().join('\n');
    expect(txCookie).toContain('fb_auth_tx=');
    expect(txCookie).toContain('HttpOnly');
    expect(txCookie).toContain('SameSite=Lax');
    const tx = cookieValues(loginResponse)['fb_auth_tx'];

    const code = idp.issue({
      codeChallenge: location.searchParams.get('code_challenge') ?? '',
      nonce: location.searchParams.get('nonce') ?? '',
      claims: {
        sub: 'user-1',
        email: 'ada@example.test',
        roles: ['admin'],
      },
    });
    const callback = await call(
      `/api/auth/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(location.searchParams.get('state') ?? '')}`,
      { cookie: `fb_auth_tx=${tx}` }
    );
    expect(callback.status).toBe(302);
    expect(callback.headers.get('location')).toBe('/board');
    const setCookies = callback.headers.getSetCookie();
    const sessionCookie = setCookies.find(value =>
      value.startsWith('fb_session=')
    );
    const csrfCookie = setCookies.find(value => value.startsWith('fb_csrf='));
    expect(sessionCookie).toBeDefined();
    expect(csrfCookie).toBeDefined();
    expect(sessionCookie).toContain('HttpOnly');
    expect(sessionCookie).toContain('SameSite=Lax');
    expect(sessionCookie).toContain('Path=/');
    expect(csrfCookie).not.toContain('HttpOnly');
    expect(csrfCookie).toContain('SameSite=Lax');
    expect(setCookies.join('\n')).toMatch(/fb_auth_tx=; .*Max-Age=0/);
    const tokenRequest = idp.requests.token.at(-1);
    expect(tokenRequest?.get('code_verifier')).toMatch(/^[\w-]{43}$/);
    expect(tokenRequest?.get('grant_type')).toBe('authorization_code');

    const cookie = `fb_session=${cookieValues(callback)['fb_session']}`;
    const session = await call('/api/auth/session', { cookie });
    expect(await session.json()).toEqual({
      authenticated: true,
      mode: 'enforced',
      principal: {
        actorId: 'user-1',
        actorType: 'human',
        roles: ['viewer', 'member', 'admin'],
        scopes: [],
        workspaceId: 'default',
        email: 'ada@example.test',
      },
    });
    expect((await call('/api/states', { cookie })).status).toBe(200);
  });

  it('honors a safe returnTo and rejects open-redirect targets', async () => {
    const login = await beginLogin('/archive?state=open');
    const code = idp.issue({
      codeChallenge: login.codeChallenge,
      nonce: login.nonce,
      claims: { sub: 'user-return', roles: ['member'] },
    });
    const callback = await call(
      `/api/auth/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(login.state)}`,
      { cookie: `fb_auth_tx=${login.tx}` }
    );
    expect(callback.status).toBe(302);
    expect(callback.headers.get('location')).toBe('/archive?state=open');
    for (const target of [
      '//evil.example/steal',
      'https://evil.example/steal',
      '/\\evil.example',
      '/board\r\nSet-Cookie: x=1',
    ]) {
      const response = await call(
        `/api/auth/login?returnTo=${encodeURIComponent(target)}`
      );
      expect(response.status).toBe(400);
    }
  });

  it('rejects invalid, replayed, unbrowser-bound, nonce-mismatched and PKCE-mismatched callbacks', async () => {
    const login = await beginLogin();
    expect(
      (
        await call('/api/auth/callback?code=x&state=not-a-real-state', {
          cookie: `fb_auth_tx=${login.tx}`,
        })
      ).status
    ).toBe(401);

    const unbrowserBound = await beginLogin();
    const codeNoCookie = idp.issue({
      codeChallenge: unbrowserBound.codeChallenge,
      nonce: unbrowserBound.nonce,
      claims: { sub: 'user-2' },
    });
    expect(
      (
        await call(
          `/api/auth/callback?code=${encodeURIComponent(codeNoCookie)}&state=${encodeURIComponent(unbrowserBound.state)}`
        )
      ).status
    ).toBe(401);

    const wrongNonce = await beginLogin();
    const codeWrongNonce = idp.issue({
      codeChallenge: wrongNonce.codeChallenge,
      nonce: wrongNonce.nonce,
      nonceOverride: 'attacker-nonce',
      claims: { sub: 'user-3' },
    });
    expect(
      (
        await call(
          `/api/auth/callback?code=${encodeURIComponent(codeWrongNonce)}&state=${encodeURIComponent(wrongNonce.state)}`,
          { cookie: `fb_auth_tx=${wrongNonce.tx}` }
        )
      ).status
    ).toBe(401);

    const wrongPkce = await beginLogin();
    const codeWrongPkce = idp.issue({
      codeChallenge: 'challenge-that-never-matches',
      nonce: wrongPkce.nonce,
      claims: { sub: 'user-4' },
    });
    expect(
      (
        await call(
          `/api/auth/callback?code=${encodeURIComponent(codeWrongPkce)}&state=${encodeURIComponent(wrongPkce.state)}`,
          { cookie: `fb_auth_tx=${wrongPkce.tx}` }
        )
      ).status
    ).toBe(401);

    const badSignature = await beginLogin();
    const codeBadSignature = idp.issue({
      codeChallenge: badSignature.codeChallenge,
      nonce: badSignature.nonce,
      corruptSignature: true,
      claims: { sub: 'user-5' },
    });
    expect(
      (
        await call(
          `/api/auth/callback?code=${encodeURIComponent(codeBadSignature)}&state=${encodeURIComponent(badSignature.state)}`,
          { cookie: `fb_auth_tx=${badSignature.tx}` }
        )
      ).status
    ).toBe(401);

    const replay = await beginLogin();
    const replayCode = idp.issue({
      codeChallenge: replay.codeChallenge,
      nonce: replay.nonce,
      claims: { sub: 'user-6', roles: ['member'] },
    });
    const callbackPath = `/api/auth/callback?code=${encodeURIComponent(replayCode)}&state=${encodeURIComponent(replay.state)}`;
    expect(
      (await call(callbackPath, { cookie: `fb_auth_tx=${replay.tx}` })).status
    ).toBe(302);
    expect(
      (await call(callbackPath, { cookie: `fb_auth_tx=${replay.tx}` })).status
    ).toBe(401);
  });

  /**
   * Runs one callback with an ID token shaped by `entry` and returns the HTTP
   * status. Every forgery the claim and signature checks exist for goes through
   * here: a behaviour that is not refused below would ship untested.
   */
  async function callbackStatus(
    entry: Partial<Omit<IssuedCode, 'codeChallenge' | 'nonce'>> & {
      claims: Record<string, unknown>;
    }
  ): Promise<number> {
    const login = await beginLogin();
    const code = idp.issue({
      codeChallenge: login.codeChallenge,
      nonce: login.nonce,
      ...entry,
    });
    const response = await call(
      `/api/auth/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(login.state)}`,
      { cookie: `fb_auth_tx=${login.tx}` }
    );
    return response.status;
  }

  it('rejects ID tokens with a bad signature, wrong issuer, wrong audience or wrong timing', async () => {
    const nowSeconds = Math.floor(Date.now() / 1000);
    // Signed by a key the JWKS does not publish, under the published `kid`:
    // only the cryptographic check can tell this apart from a valid token.
    expect(
      await callbackStatus({
        claims: { sub: 'forged-1', roles: ['admin'] },
        foreignSignature: true,
      })
    ).toBe(401);
    for (const [label, claims] of [
      ['issuer', { iss: 'http://127.0.0.1:1/other-realm' }],
      ['audience', { aud: 'some-other-client' }],
      ['authorized party', { azp: 'some-other-client' }],
      ['expired', { exp: nowSeconds - 3600 }],
      ['issued in the future', { iat: nowSeconds + 3600 }],
      ['missing subject', { sub: '' }],
    ] as Array<[string, Record<string, unknown>]>) {
      expect([
        label,
        await callbackStatus({
          claims: { sub: 'subject-1', roles: ['member'], ...claims },
        }),
      ]).toEqual([label, 401]);
    }
  });

  it('revokes the previous session when the browser signs in again', async () => {
    const first = await signIn({ sub: 'switch-1', roles: ['member'] });
    const login = await beginLogin();
    const code = idp.issue({
      codeChallenge: login.codeChallenge,
      nonce: login.nonce,
      claims: { sub: 'switch-1', roles: ['member'] },
    });
    const second = await call(
      `/api/auth/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(login.state)}`,
      { cookie: `fb_auth_tx=${login.tx}; fb_session=${first.sessionId}` }
    );
    expect(second.status).toBe(302);
    expect(cookieValues(second).fb_session).not.toBe(first.sessionId);
    const staleSession = (await (
      await call('/api/auth/session', { cookie: first.cookie })
    ).json()) as { authenticated: boolean };
    expect(staleSession.authenticated).toBe(false);
    const stale = await call('/api/states', {
      method: 'POST',
      cookie: first.cookie,
      csrf: first.csrf,
      body: { name: 'Stale session write', color: '#123456' },
    });
    expect(stale.status).toBe(401);
  });

  it('refuses an account on no list: no session, no cookie and no board', async () => {
    await withEnv(
      {
        OIDC_ADMIN_EMAILS: 'boss@example.test',
        OIDC_MEMBER_EMAILS: 'staff@example.test',
      },
      async () => {
        for (const claims of [
          { email: 'stranger@example.test', email_verified: true },
          { roles: ['some-other-app'] },
          // No list names read-only people, so this role opens nothing either.
          { roles: ['viewer'] },
          {},
        ]) {
          const response = await finishLogin(
            { sub: `stranger-${randomUUID()}`, ...claims },
            { returnTo: '/archive?q=plan' }
          );
          expect(response.status).toBe(302);
          expect(response.headers.get('location')).toBe(
            '/archive?q=plan&signin=denied'
          );
          expect(response.headers.get('cache-control')).toBe('no-store');
          // The only cookie in the answer is the spent login transaction.
          const setCookies = response.headers.getSetCookie();
          expect(setCookies).toHaveLength(1);
          expect(setCookies[0]).toMatch(/^fb_auth_tx=; .*Max-Age=0/);
          const cookie = setCookies[0].split(';')[0];
          expect((await call('/api/tasks', { cookie })).status).toBe(401);
          expect(await rolesOf(cookie)).toEqual([]);
        }
      }
    );
  });

  it('lets listed members and admins in and refuses an unverified address', async () => {
    await withEnv(
      {
        OIDC_ADMIN_EMAILS: 'Boss@example.test',
        OIDC_MEMBER_EMAILS: 'staff@example.test',
        OIDC_ADMIN_ROLES: 'Flowboard-Admins',
      },
      async () => {
        const admin = await signIn({
          sub: 'listed-admin',
          email: 'boss@example.test',
          email_verified: true,
        });
        expect(await rolesOf(admin.cookie)).toContain('admin');

        const member = await signIn({
          sub: 'listed-member',
          email: 'STAFF@example.test',
          email_verified: true,
        });
        expect(await rolesOf(member.cookie)).toEqual(['viewer', 'member']);
        const write = await call('/api/states', {
          method: 'POST',
          cookie: member.cookie,
          csrf: member.csrf,
          body: { name: `Listed ${randomUUID()}`, color: '#123456' },
        });
        expect(write.status).toBe(201);

        // Role names match whatever their case.
        const groupAdmin = await signIn({
          sub: 'group-admin',
          roles: ['flowboard-admins'],
        });
        expect(await rolesOf(groupAdmin.cookie)).toContain('admin');

        // Anyone can type an address at a self-service provider, so a listed
        // one counts only when the provider has verified it.
        for (const email_verified of [false, 'true', undefined]) {
          const response = await finishLogin({
            sub: 'unverified-1',
            email: 'boss@example.test',
            email_verified,
          });
          expect(response.headers.get('location')).toBe('/board?signin=denied');
          expect(cookieValues(response)).not.toHaveProperty('fb_session');
        }
      }
    );
  });

  it('ends every session of an account that has lost its access', async () => {
    const account = { sub: 'left-the-team', roles: ['member'] };
    const laptop = await signIn(account);
    const phone = await signIn(account);
    const colleague = await signIn({ sub: 'still-here', roles: ['member'] });

    // The provider no longer sends a role. The refusal would mean little if
    // the sessions from before it could still read and write.
    const refused = await finishLogin(
      { sub: account.sub },
      { cookie: laptop.cookie }
    );
    expect(refused.headers.get('location')).toBe('/board?signin=denied');
    for (const session of [laptop, phone]) {
      expect(
        (await call('/api/tasks', { cookie: session.cookie })).status
      ).toBe(401);
    }
    expect(
      (await call('/api/tasks', { cookie: colleague.cookie })).status
    ).toBe(200);
  });

  it('keeps the open session when a different account is refused', async () => {
    const owner = await signIn({ sub: 'owner-1', roles: ['member'] });
    const refused = await finishLogin(
      { sub: 'visitor-1' },
      { cookie: owner.cookie }
    );
    expect(refused.headers.get('location')).toBe('/board?signin=denied');
    expect((await call('/api/tasks', { cookie: owner.cookie })).status).toBe(
      200
    );
  });

  it('logs one reason for a refusal and nothing about the account', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    try {
      await withEnv({ OIDC_MEMBER_EMAILS: 'staff@example.test' }, async () => {
        for (const [claims, reason] of [
          [
            { email: 'stranger@example.test', email_verified: true },
            'no_role_claim_or_listed_email',
          ],
          [{ roles: ['/secret-group'] }, 'role_claim_not_mapped'],
          [{ email: 'staff@example.test' }, 'email_not_verified'],
        ] as Array<[Record<string, unknown>, string]>) {
          warn.mockClear();
          await finishLogin({ sub: 'private-subject', ...claims });
          expect(warn.mock.calls).toEqual([
            [`auth.login_denied reason=${reason}`],
          ]);
        }
      });
    } finally {
      warn.mockRestore();
    }
  });

  it('warns once at boot that empty email lists may lock everyone out', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    try {
      const app = await NestFactory.create(AppModule, {
        logger: false,
        abortOnError: false,
      });
      await app.init();
      await app.close();
      const warnings = warn.mock.calls
        .map(([message]) => String(message))
        .filter(message => message.startsWith('auth.config_warning '));
      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('nobody can sign in');
    } finally {
      warn.mockRestore();
    }
  });

  it('asks the provider for an account only when told to', async () => {
    const plain = await beginLogin('/board');
    expect(plain.location.searchParams.has('prompt')).toBe(false);

    const choose = await call(
      '/api/auth/login?returnTo=%2Fboard&prompt=select_account'
    );
    expect(choose.status).toBe(302);
    expect(
      new URL(choose.headers.get('location') ?? '').searchParams.get('prompt')
    ).toBe('select_account');

    // Keycloak lists its prompts, and `select_account` is not among them.
    const keycloak = await startMockIdp({
      prompt_values_supported: ['none', 'login', 'consent'],
    });
    try {
      const other = await withEnv({ OIDC_ISSUER: keycloak.issuer }, () =>
        call('/api/auth/login?prompt=select_account')
      );
      const target = new URL(other.headers.get('location') ?? '');
      expect(target.origin).toBe(keycloak.issuer);
      expect(target.searchParams.get('prompt')).toBe('login');
    } finally {
      await keycloak.close();
    }

    for (const query of [
      'prompt=none',
      'prompt=login',
      'prompt=select_account%20none',
      'prompt=select_account&prompt=none',
      'prompt=',
    ]) {
      const response = await call(`/api/auth/login?${query}`);
      expect([query, response.status]).toEqual([query, 400]);
    }
  });

  it('sends a cancelled sign-in back to the SPA instead of a JSON error page', async () => {
    const login = await beginLogin('/archive');
    const response = await call(
      `/api/auth/callback?error=access_denied&state=${encodeURIComponent(login.state)}`,
      { cookie: `fb_auth_tx=${login.tx}` }
    );
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/archive?signin=cancelled');
    expect(response.headers.getSetCookie().join(';')).toContain('fb_auth_tx=');
    // A provider-side error is reported as a failure, not as a cancellation.
    const failed = await beginLogin('/archive');
    const failedResponse = await call(
      `/api/auth/callback?error=server_error&state=${encodeURIComponent(failed.state)}`,
      { cookie: `fb_auth_tx=${failed.tx}` }
    );
    expect(failedResponse.status).toBe(302);
    expect(failedResponse.headers.get('location')).toBe(
      '/archive?signin=failed'
    );
  });

  it('never turns a dot-segment returnTo into an off-site redirect', async () => {
    // `/.//evil.example` passes the "starts with one slash" check but a browser
    // normalises it to `//evil.example`, i.e. another host.
    for (const target of ['/.//evil.example', '/..//evil.example']) {
      const response = await call(
        `/api/auth/login?returnTo=${encodeURIComponent(target)}`
      );
      expect(response.status).toBe(400);
    }
    // Non-Latin input is percent-encoded instead of poisoning the Location
    // header (which used to answer 500 after the provider round trip).
    const login = await beginLogin('/board?q=漢字');
    expect(login.response.status).toBe(302);
    const cancelled = await call(
      `/api/auth/callback?error=access_denied&state=${encodeURIComponent(login.state)}`,
      { cookie: `fb_auth_tx=${login.tx}` }
    );
    expect(cancelled.status).toBe(302);
    const location = cancelled.headers.get('location') ?? '';
    expect(location.startsWith('/board?q=')).toBe(true);
    expect(location.startsWith('//')).toBe(false);
    expect([...location].every(char => char.charCodeAt(0) < 128)).toBe(true);
  });

  it('refreshes the JWKS once when the provider rotates its signing key', async () => {
    // The first sign-in caches the JWKS; rotation then presents an unknown kid.
    const before = await signIn({ sub: 'rotation-1', roles: ['member'] });
    expect(before.sessionId).toBeTruthy();
    idp.rotateKey();
    const after = await signIn({ sub: 'rotation-2', roles: ['member'] });
    expect(after.sessionId).toBeTruthy();
  });

  it('keeps the existing session when a repeat sign-in fails', async () => {
    const first = await signIn({ sub: 'again-1', roles: ['member'] });
    const login = await beginLogin();
    const code = idp.issue({
      codeChallenge: login.codeChallenge,
      nonce: login.nonce,
      claims: { sub: 'again-1', roles: ['member'] },
    });
    idp.setTokenOutage(true);
    try {
      const response = await call(
        `/api/auth/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(login.state)}`,
        { cookie: `fb_auth_tx=${login.tx}; fb_session=${first.sessionId}` }
      );
      expect(response.status).toBe(503);
    } finally {
      idp.setTokenOutage(false);
    }
    const stillSignedIn = await call('/api/states', {
      method: 'POST',
      cookie: first.cookie,
      csrf: first.csrf,
      body: { name: `Repeat failure ${randomUUID()}`, color: '#123456' },
    });
    expect(stillSignedIn.status).toBe(201);
  });

  it('reports a provider outage during the code exchange as 503, not 401', async () => {
    const login = await beginLogin();
    const code = idp.issue({
      codeChallenge: login.codeChallenge,
      nonce: login.nonce,
      claims: { sub: 'user-outage', roles: ['member'] },
    });
    idp.setTokenOutage(true);
    try {
      const response = await call(
        `/api/auth/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(login.state)}`,
        { cookie: `fb_auth_tx=${login.tx}` }
      );
      expect(response.status).toBe(503);
      const body = (await response.json()) as { message?: string };
      expect(body.message).toBe('Sign-in is not available');
    } finally {
      idp.setTokenOutage(false);
    }
  });

  it('requires the session-bound CSRF token on mutating requests', async () => {
    const session = await signIn({ sub: 'writer-1', roles: ['member'] });
    const missing = await call('/api/states', {
      method: 'POST',
      cookie: session.cookie,
      body: { name: 'No CSRF', color: '#111111' },
    });
    expect(missing.status).toBe(403);
    expect(await missing.json()).toMatchObject({
      statusCode: 403,
      message: 'Forbidden',
    });
    const wrong = await call('/api/states', {
      method: 'POST',
      cookie: session.cookie,
      csrf: 'not-the-token',
      body: { name: 'Wrong CSRF', color: '#111111' },
    });
    expect(wrong.status).toBe(403);
    const accepted = await call('/api/states', {
      method: 'POST',
      cookie: session.cookie,
      csrf: session.csrf,
      body: { name: `CSRF ok ${randomUUID()}`, color: '#111111' },
    });
    expect(accepted.status).toBe(201);
    const created = (await accepted.json()) as { id: string };
    const patchNoCsrf = await call(`/api/states/${created.id}`, {
      method: 'PATCH',
      cookie: session.cookie,
      body: { name: 'Renamed' },
    });
    expect(patchNoCsrf.status).toBe(403);
    const patch = await call(`/api/states/${created.id}`, {
      method: 'PATCH',
      cookie: session.cookie,
      csrf: session.csrf,
      body: { name: 'Renamed' },
    });
    expect(patch.status).toBe(200);
  });

  it('lets every other account read, but not write, with OIDC_UNMAPPED_ACCESS=viewer', async () => {
    await withEnv({ OIDC_UNMAPPED_ACCESS: 'viewer' }, async () => {
      const viewer = await signIn({ sub: 'reader-1' });
      expect(await rolesOf(viewer.cookie)).toEqual(['viewer']);
      for (const path of ['/api/states', '/api/tasks']) {
        expect((await call(path, { cookie: viewer.cookie })).status).toBe(200);
      }
      const viewerWrite = await call('/api/states', {
        method: 'POST',
        cookie: viewer.cookie,
        csrf: viewer.csrf,
        body: { name: 'Viewer write', color: '#111111' },
      });
      expect(viewerWrite.status).toBe(403);
      const viewerTask = await call('/api/tasks', {
        method: 'POST',
        cookie: viewer.cookie,
        csrf: viewer.csrf,
        body: { title: 'nope' },
      });
      expect(viewerTask.status).toBe(403);
      expect(await viewerTask.json()).toMatchObject({
        statusCode: 403,
        message: 'Forbidden',
      });

      const member = await signIn({ sub: 'writer-2', roles: ['member'] });
      expect(await rolesOf(member.cookie)).toEqual(['viewer', 'member']);
      expect(
        (
          await call('/api/states', {
            method: 'POST',
            cookie: member.cookie,
            csrf: member.csrf,
            body: { name: `Member write ${randomUUID()}`, color: '#111111' },
          })
        ).status
      ).toBe(201);
    });
  });

  it('revokes the session on logout, clears both cookies, and rejects the old cookie', async () => {
    const session = await signIn({ sub: 'logout-1', roles: ['member'] });
    const noCsrf = await call('/api/auth/logout', {
      method: 'POST',
      cookie: session.cookie,
    });
    expect(noCsrf.status).toBe(403);
    expect((await call('/api/auth/logout', { method: 'POST' })).status).toBe(
      401
    );

    const logout = await call('/api/auth/logout', {
      method: 'POST',
      cookie: session.cookie,
      csrf: session.csrf,
    });
    expect(logout.status).toBe(204);
    const cleared = logout.headers.getSetCookie();
    expect(cleared.find(value => value.startsWith('fb_session='))).toContain(
      'Max-Age=0'
    );
    expect(cleared.find(value => value.startsWith('fb_csrf='))).toContain(
      'Max-Age=0'
    );

    expect((await call('/api/states', { cookie: session.cookie })).status).toBe(
      401
    );
    const replay = await call('/api/auth/session', { cookie: session.cookie });
    expect(await replay.json()).toEqual({
      authenticated: false,
      mode: 'enforced',
      principal: null,
    });
    const replayLogout = await call('/api/auth/logout', {
      method: 'POST',
      cookie: session.cookie,
      csrf: session.csrf,
    });
    expect(replayLogout.status).toBe(401);
  });

  it('marks cookies Secure when the trusted proxy hop reports HTTPS', async () => {
    const previous = process.env.TRUST_PROXY;
    process.env.TRUST_PROXY = '1';
    const httpsApp = await NestFactory.create(AppModule, {
      logger: false,
      abortOnError: false,
    });
    configureApp(httpsApp);
    await httpsApp.listen(0, '127.0.0.1');
    try {
      const url = await httpsApp.getUrl();
      const response = await call(
        '/api/auth/login?returnTo=%2Fboard',
        { headers: { 'x-forwarded-proto': 'https' } },
        url
      );
      expect(response.status).toBe(302);
      const cookie = response.headers.getSetCookie().join('\n');
      expect(cookie).toContain('fb_auth_tx=');
      expect(cookie).toContain('Secure');
      const plain = await call('/api/auth/login?returnTo=%2Fboard', {}, url);
      expect(plain.status).toBe(302);
      expect(plain.headers.getSetCookie().join('\n')).not.toContain('Secure');

      // The session cookie minted at the callback is the one that matters:
      // it is long-lived, so it must carry Secure over HTTPS and must not
      // carry it on a plain-HTTP trusted-LAN deployment.
      const secureLogin = await beginLogin('/board', url);
      const secureCode = idp.issue({
        codeChallenge: secureLogin.codeChallenge,
        nonce: secureLogin.nonce,
        claims: { sub: 'secure-1', roles: ['member'] },
      });
      const secureCallback = await call(
        `/api/auth/callback?code=${encodeURIComponent(secureCode)}&state=${encodeURIComponent(secureLogin.state)}`,
        {
          cookie: `fb_auth_tx=${secureLogin.tx}`,
          headers: { 'x-forwarded-proto': 'https' },
        },
        url
      );
      expect(secureCallback.status).toBe(302);
      const secureSession = secureCallback.headers
        .getSetCookie()
        .find(header => header.startsWith('fb_session='));
      expect(secureSession).toBeDefined();
      expect(secureSession).toContain('Secure');
      expect(secureSession).toContain('HttpOnly');

      const plainLogin = await beginLogin('/board', url);
      const plainCode = idp.issue({
        codeChallenge: plainLogin.codeChallenge,
        nonce: plainLogin.nonce,
        claims: { sub: 'secure-2', roles: ['member'] },
      });
      const plainCallback = await call(
        `/api/auth/callback?code=${encodeURIComponent(plainCode)}&state=${encodeURIComponent(plainLogin.state)}`,
        { cookie: `fb_auth_tx=${plainLogin.tx}` },
        url
      );
      expect(plainCallback.status).toBe(302);
      const plainSession = plainCallback.headers
        .getSetCookie()
        .find(header => header.startsWith('fb_session='));
      expect(plainSession).toBeDefined();
      expect(plainSession).not.toContain('Secure');
    } finally {
      await httpsApp.close();
      if (previous === undefined) delete process.env.TRUST_PROXY;
      else process.env.TRUST_PROXY = previous;
    }
  });

  it('logs actorId for authenticated traffic and never leaks cookies or tokens', async () => {
    // The shared harness boots AppModule without `configureApp`, so the
    // access-log middleware is absent there. This test boots the production
    // wiring (`configureApp`: request-id middleware, trust proxy, helmet) to
    // observe the real http_request record the deployment emits.
    const logApp = await NestFactory.create(AppModule, {
      logger: false,
      abortOnError: false,
    });
    configureApp(logApp);
    await logApp.listen(0, '127.0.0.1');
    const logUrl = await logApp.getUrl();
    const lines: string[] = [];
    setStructuredLogSink(line => lines.push(line));
    try {
      const session = await signIn(
        {
          sub: 'audit-1',
          email: 'audit@example.test',
          roles: ['member'],
        },
        '/board',
        logUrl
      );
      const response = await call(
        '/api/states',
        { cookie: session.cookie },
        logUrl
      );
      expect(response.status).toBe(200);
      const entry = await waitForLog(
        lines,
        line =>
          line.includes('"path":"/api/states"') && line.includes('"status":200')
      );
      expect(JSON.parse(entry)).toMatchObject({
        message: 'http_request',
        actorId: 'audit-1',
      });
      const joined = lines.join('\n');
      expect(joined).not.toContain(session.sessionId);
      expect(joined).not.toContain(session.csrf);
      expect(joined).not.toContain(session.code);
      expect(joined.toLowerCase()).not.toContain('bearer');
      expect(joined.toLowerCase()).not.toContain('authorization');
      expect(joined.toLowerCase()).not.toContain('fb_session');
    } finally {
      setStructuredLogSink();
      await logApp.close();
    }
    expect(
      redactHeaders({
        Authorization: 'Bearer top-secret',
        Cookie: 'fb_session=abc',
        'X-CSRF-Token': 'csrf',
        'X-Request-Id': 'trace-1',
      })
    ).toEqual({
      authorization: '[REDACTED]',
      cookie: '[REDACTED]',
      'x-csrf-token': '[REDACTED]',
      'x-request-id': 'trace-1',
    });
  });
});

async function waitForLog(
  lines: string[],
  predicate: (line: string) => boolean
): Promise<string> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const match = lines.find(predicate);
    if (match) return match;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error(
    `Expected log line not observed. Lines:\n${lines.join('\n')}`
  );
}

describe('BL-49 auth primitives (unit)', () => {
  it('derives the PKCE challenge with S256 from a 43-character verifier', () => {
    const pair = createPkcePair();
    expect(pair.method).toBe('S256');
    expect(pair.verifier).toMatch(/^[\w-]{43}$/);
    expect(pair.challenge).toBe(
      createHash('sha256').update(pair.verifier, 'ascii').digest('base64url')
    );
  });

  it('accepts only same-origin returnTo paths', () => {
    expect(validateReturnTo(undefined)).toBe('/board');
    expect(validateReturnTo('')).toBe('/board');
    expect(validateReturnTo('/archive')).toBe('/archive');
    for (const invalid of [
      '//evil.example',
      'https://evil.example',
      '/\\evil.example',
      'board',
      `/board${'a'.repeat(600)}`,
      '/board\nX-Injected: 1',
      // Dot-segments that only become protocol-relative after a browser
      // normalises them (open redirect found in review).
      '/.//evil.example',
      '/..//evil.example',
      '/board/..//evil.example',
    ]) {
      expect(() => validateReturnTo(invalid)).toThrow(/Invalid returnTo/);
    }
    // Normalisation is what makes those safe; ordinary paths round-trip.
    expect(validateReturnTo('/board?q=漢字')).toBe(
      '/board?q=%E6%BC%A2%E5%AD%97'
    );
    expect(validateReturnTo('/board/./x')).toBe('/board/x');
  });

  it('maps claims to roles and gives an unmapped identity what the setting says', () => {
    const configFor = (unmappedAccess: UnmappedAccess) => ({
      roleClaim: 'roles',
      adminRoles: ['admin'],
      memberRoles: ['member'],
      adminEmails: ['boss@example.test'],
      memberEmails: ['staff@example.test'],
      unmappedAccess,
    });
    for (const unmappedAccess of ['deny', 'viewer'] as const) {
      const config = configFor(unmappedAccess);
      expect(mapRoles({ claims: { roles: 'admin' }, config })).toEqual([
        'viewer',
        'member',
        'admin',
      ]);
      expect(
        mapRoles({ claims: { roles: ['viewer', 'member'] }, config })
      ).toEqual(['viewer', 'member']);
      expect(
        mapRoles({
          claims: { email: 'STAFF@example.test', email_verified: true },
          config,
        })
      ).toEqual(['viewer', 'member']);
      expect(
        mapRoles({
          claims: { email: 'boss@example.test', email_verified: true },
          config,
        })
      ).toEqual(['viewer', 'member', 'admin']);
      for (const claims of [
        {},
        { roles: ['viewer'] },
        // An unverified address grants nothing, however it is spelled.
        { email: 'boss@example.test' },
        { email: 'boss@example.test', email_verified: 'true' },
      ]) {
        expect(mapRoles({ claims, config })).toEqual(
          unmappedAccess === 'viewer' ? ['viewer'] : null
        );
      }
    }
  });

  it('rejects unsigned and symmetric ID token algorithms', () => {
    const keys: JwkKey[] = [];
    for (const alg of ['none', 'HS256', 'HS512']) {
      const token = [
        Buffer.from(JSON.stringify({ alg })).toString('base64url'),
        Buffer.from(JSON.stringify({ sub: 'x' })).toString('base64url'),
        'c2ln',
      ].join('.');
      expect(() => verifyIdTokenSignature(token, keys)).toThrow(
        /Unsupported ID token algorithm/
      );
    }
  });

  it('stores only digests, redeems transactions once, and expires sessions', () => {
    const store = new InMemorySessionStore();
    const sessionId = store.createSession({
      actorId: 'actor-1',
      actorType: 'human',
      roles: ['viewer'],
      scopes: [],
      workspaceId: 'default',
      ttlSeconds: 60,
    });
    expect(store.getSession(sessionId)?.actorId).toBe('actor-1');
    expect(store.deleteSession(sessionId)).toBe(true);
    expect(store.getSession(sessionId)).toBeUndefined();

    const browserToken = store.startAuthorization({
      state: 'state-1',
      nonce: 'nonce-1',
      codeVerifier: 'verifier-1',
      redirectUri: 'http://127.0.0.1/api/auth/callback',
      returnTo: '/board',
    });
    expect(
      store.consumeAuthorization('state-1', 'wrong-browser-token')
    ).toBeUndefined();
    const second = store.startAuthorization({
      state: 'state-2',
      nonce: 'nonce-2',
      codeVerifier: 'verifier-2',
      redirectUri: 'http://127.0.0.1/api/auth/callback',
      returnTo: '/board',
    });
    expect(store.consumeAuthorization('state-2', second)?.nonce).toBe(
      'nonce-2'
    );
    expect(store.consumeAuthorization('state-2', second)).toBeUndefined();
    expect(browserToken).toMatch(/^[\w-]{43}$/);
  });

  it('evaluates the Secure cookie posture from the request scheme or override', () => {
    expect(isSecureRequest({ secure: false })).toBe(false);
    expect(isSecureRequest({ secure: true })).toBe(true);
    expect(isSecureRequest({ secure: false }, true)).toBe(true);
  });

  it('expires a session after its TTL', () => {
    const store = new InMemorySessionStore();
    const start = Date.now();
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const sessionId = store.createSession({
        actorId: 'ttl-1',
        actorType: 'human',
        roles: ['member'],
        scopes: [],
        workspaceId: 'default',
        ttlSeconds: 60,
      });
      nowSpy.mockReturnValue(start + 59_000);
      expect(store.getSession(sessionId)?.actorId).toBe('ttl-1');
      nowSpy.mockReturnValue(start + 61_000);
      expect(store.getSession(sessionId)).toBeUndefined();
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('expires a pending login transaction and keeps only digests', () => {
    const store = new InMemorySessionStore();
    const start = Date.now();
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const browserToken = store.startAuthorization({
        state: 'state-in-time',
        nonce: 'nonce-in-time',
        codeVerifier: 'verifier-in-time',
        redirectUri: 'http://127.0.0.1/api/auth/callback',
        returnTo: '/board',
      });
      const staleBrowser = store.startAuthorization({
        state: 'state-stale',
        nonce: 'nonce-stale',
        codeVerifier: 'verifier-stale',
        redirectUri: 'http://127.0.0.1/api/auth/callback',
        returnTo: '/board',
      });
      // Ten-minute window: redeemable inside it, dead after it.
      nowSpy.mockReturnValue(start + 9 * 60 * 1000);
      expect(
        store.consumeAuthorization('state-in-time', browserToken)?.nonce
      ).toBe('nonce-in-time');
      nowSpy.mockReturnValue(start + 11 * 60 * 1000);
      expect(
        store.consumeAuthorization('state-stale', staleBrowser)
      ).toBeUndefined();

      // Neither session ids, state values nor the browser token are stored in
      // the clear: every map key is a SHA-256 hex digest.
      const sessionId = store.createSession({
        actorId: 'digest-1',
        actorType: 'human',
        roles: ['member'],
        scopes: [],
        workspaceId: 'default',
        ttlSeconds: 60,
      });
      const internals = store as unknown as {
        sessions: Map<string, unknown>;
        pending: Map<string, unknown>;
      };
      const sessionKeys = [...internals.sessions.keys()];
      expect(sessionKeys).not.toContain(sessionId);
      expect(sessionKeys.every(key => /^[0-9a-f]{64}$/.test(key))).toBe(true);
      const pendingKeys = [...internals.pending.keys()];
      expect(pendingKeys.every(key => /^[0-9a-f]{64}$/.test(key))).toBe(true);
      expect(pendingKeys).not.toContain('state-stale');
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('rejects a discovery document whose issuer differs from the configured one', async () => {
    const client = new OidcClient(
      {
        issuer: 'http://issuer.test',
        clientId: 'flowboard',
        redirectUri: 'http://app.test/api/auth/callback',
        scopes: 'openid',
        roleClaim: 'roles',
        adminRoles: [],
        memberRoles: [],
        adminEmails: [],
        memberEmails: [],
        unmappedAccess: 'deny',
      },
      async () =>
        new Response(
          JSON.stringify({
            issuer: 'http://somewhere-else.test',
            authorization_endpoint: 'http://somewhere-else.test/authorize',
            token_endpoint: 'http://somewhere-else.test/token',
            jwks_uri: 'http://somewhere-else.test/jwks',
          }),
          { status: 200 }
        )
    );
    await expect(client.discovery()).rejects.toThrow(
      /discovery issuer does not match/
    );
  });

  it('asks for the account in a way that the provider understands', async () => {
    for (const [supported, prompt] of [
      // Google publishes no list and documents `select_account`.
      [undefined, 'select_account'],
      ['not-a-list', 'select_account'],
      [['none', 'login', 'select_account'], 'select_account'],
      // Keycloak ignores `select_account` but shows its form for `login`.
      [['none', 'login', 'consent'], 'login'],
      [['none'], undefined],
    ] as Array<[unknown, string | undefined]>) {
      const issuer = 'http://issuer.test';
      const client = new OidcClient(
        {
          issuer,
          clientId: 'flowboard',
          redirectUri: 'http://app.test/api/auth/callback',
          scopes: 'openid',
          roleClaim: 'roles',
          adminRoles: [],
          memberRoles: [],
          adminEmails: [],
          memberEmails: [],
          unmappedAccess: 'deny',
        },
        async () =>
          new Response(
            JSON.stringify({
              issuer,
              authorization_endpoint: `${issuer}/authorize`,
              token_endpoint: `${issuer}/token`,
              jwks_uri: `${issuer}/jwks`,
              prompt_values_supported: supported,
            }),
            { status: 200 }
          )
      );
      expect([
        supported,
        accountChooserPrompt(await client.discovery()),
      ]).toEqual([supported, prompt]);
    }
  });

  it('validates session cookie names and TTL bounds', () => {
    expect(parseSessionConfig({}).ttlSeconds).toBe(8 * 60 * 60);
    expect(parseSessionConfig({ SESSION_TTL_SEC: '120' }).ttlSeconds).toBe(120);
    expect(() => parseSessionConfig({ SESSION_TTL_SEC: '0' })).toThrow(
      /Invalid SESSION_TTL_SEC/
    );
    expect(() => parseSessionConfig({ SESSION_TTL_SEC: 'soon' })).toThrow(
      /Invalid SESSION_TTL_SEC/
    );
    expect(() =>
      parseSessionConfig({ SESSION_COOKIE_NAME: 'bad name; path=/' })
    ).toThrow(/Invalid SESSION_COOKIE_NAME/);
  });

  it('refuses to boot when the session configuration is invalid', () => {
    expect(() => validateAuthConfig({})).not.toThrow();
    expect(() =>
      validateAuthConfig({
        AUTH_MODE: 'disabled_trusted_lan',
        PUBLIC_INTERNET_MODE: 'true',
      })
    ).toThrow(/PUBLIC_INTERNET_MODE=true requires AUTH_MODE=enforced/);
    expect(() =>
      validateAuthConfig({ AUTH_MODE: 'enforced', SESSION_TTL_SEC: 'soon' })
    ).toThrow(/Invalid SESSION_TTL_SEC/);
    expect(() =>
      validateAuthConfig({ SESSION_COOKIE_NAME: 'bad name; path=/' })
    ).toThrow(/Invalid SESSION_COOKIE_NAME/);
    // A public edge must force Secure session cookies.
    expect(() =>
      validateAuthConfig({
        AUTH_MODE: 'enforced',
        PUBLIC_INTERNET_MODE: 'true',
        AUTH_COOKIE_SECURE: 'false',
      })
    ).toThrow(/AUTH_COOKIE_SECURE=true/);
    expect(() =>
      validateAuthConfig({
        AUTH_MODE: 'enforced',
        PUBLIC_INTERNET_MODE: 'true',
        AUTH_COOKIE_SECURE: 'true',
      })
    ).not.toThrow();
  });

  it('refuses to boot on a malformed OIDC URL instead of failing at the first sign-in', () => {
    const valid = {
      AUTH_MODE: 'enforced',
      OIDC_ISSUER: 'https://issuer.example',
      OIDC_CLIENT_ID: 'flowboard',
      OIDC_REDIRECT_URI: 'https://flowboard.example/api/auth/callback',
    };
    expect(() => validateAuthConfig(valid)).not.toThrow();
    for (const [key, value] of [
      ['OIDC_ISSUER', 'not-a-url'],
      ['OIDC_REDIRECT_URI', 'ftp://flowboard.example/callback'],
    ] as Array<[string, string]>) {
      let message = 'did not throw';
      try {
        validateAuthConfig({ ...valid, [key]: value });
      } catch (error) {
        message = error instanceof Error ? error.message : String(error);
      }
      expect([key, message]).toEqual([
        key,
        expect.stringContaining(`Invalid ${key}`),
      ]);
    }
    // The reserved post-logout target is documented as validated at boot, even
    // while sign-in itself is not configured.
    expect(() =>
      validateAuthConfig({ OIDC_POST_LOGOUT_REDIRECT_URI: 'not-a-url' })
    ).toThrow(/Invalid OIDC_POST_LOGOUT_REDIRECT_URI/);
  });

  it('refuses to boot on an unknown OIDC_UNMAPPED_ACCESS, also before sign-in is set up', async () => {
    for (const value of ['everyone', 'Viewer', 'true', 'deny,viewer']) {
      expect(() => validateAuthConfig({ OIDC_UNMAPPED_ACCESS: value })).toThrow(
        /Invalid OIDC_UNMAPPED_ACCESS .*expected deny or viewer/
      );
    }
    for (const value of [undefined, '', 'deny', 'viewer', ' viewer ']) {
      expect(() =>
        validateAuthConfig({ OIDC_UNMAPPED_ACCESS: value })
      ).not.toThrow();
    }
    // The guard is built while Nest starts, so throwing here stops the boot.
    await withEnv({ OIDC_UNMAPPED_ACCESS: 'everyone' }, () => {
      expect(
        () => new AuthGuard(new Reflector(), new InMemorySessionStore())
      ).toThrow(/Invalid OIDC_UNMAPPED_ACCESS/);
    });
  });

  it('finds the settings that could lock everyone out', () => {
    const enforced = {
      AUTH_MODE: 'enforced',
      OIDC_ISSUER: 'https://issuer.example',
      OIDC_CLIENT_ID: 'flowboard',
      OIDC_REDIRECT_URI: 'https://flowboard.example/api/auth/callback',
      OIDC_ROLE_CLAIM: 'groups',
    };
    expect(authConfigWarnings(enforced)).toEqual([
      expect.stringMatching(
        /OIDC_ADMIN_EMAILS.*OIDC_MEMBER_EMAILS.*"groups".*nobody can sign in/
      ),
    ]);
    // Without a provider nobody gets in either, whatever the lists say.
    expect(
      authConfigWarnings({
        AUTH_MODE: 'enforced',
        OIDC_ADMIN_EMAILS: 'boss@example.test',
      })
    ).toEqual([expect.stringMatching(/OIDC_ISSUER.*nobody can sign in/)]);
    for (const quiet of [
      {},
      { ...enforced, AUTH_MODE: 'disabled_trusted_lan' },
      { ...enforced, OIDC_UNMAPPED_ACCESS: 'viewer' },
      { ...enforced, OIDC_ADMIN_EMAILS: 'boss@example.test' },
      { ...enforced, OIDC_MEMBER_EMAILS: 'staff@example.test' },
    ]) {
      expect(authConfigWarnings(quiet)).toEqual([]);
    }
  });
});
