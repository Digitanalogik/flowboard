import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { integrationAppUrl, requestJson } from './support/nest-app';
import { startResourceHarness } from './support/harness';
import type { ResourceHarness } from './support/harness';
import {
  parseAuthMode,
  parseSessionConfig,
  validateAuthConfig,
} from '../../src/auth/auth-config';
import { InMemorySessionStore } from '../../src/auth/session-store';

function restoreEnv(
  key: 'NODE_ENV' | 'ENABLE_SWAGGER',
  value: string | undefined
): void {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

function authenticatedCookie(app: INestApplication): string {
  const sessionId = app.get(InMemorySessionStore).createSession({
    actorId: 'integration-user',
    actorType: 'human',
    roles: ['viewer', 'member'],
    scopes: [],
    workspaceId: 'default',
    ttlSeconds: 3600,
  });
  const { cookieName } = parseSessionConfig();
  return `${cookieName}=${encodeURIComponent(sessionId)}`;
}

function requestWithCookie(
  app: INestApplication,
  path: string,
  cookie?: string
): Promise<Response> {
  return fetch(`${integrationAppUrl(app)}${path}`, {
    headers: cookie === undefined ? undefined : { cookie },
  });
}

// The integration suite runs with `--runInBand` (files sequential), so
// mutating `process.env.AUTH_MODE` per describe is safe iff each describe
// restores it in `afterAll`. The guard reads the mode at DI instantiation,
// so the env must be set before the harness boots the app.
describe('BL-48 default-deny guard (AUTH_MODE=enforced)', () => {
  let harness: ResourceHarness;
  let app: INestApplication;

  beforeAll(async () => {
    process.env.AUTH_MODE = 'enforced';
    harness = await startResourceHarness();
    app = harness.app;
  });

  afterAll(async () => {
    await harness?.close();
    delete process.env.AUTH_MODE;
  });

  it('returns 401 for anonymous CRUD across tasks, states, and assignees', async () => {
    // Guards run before pipes, so body shape is irrelevant: the matrix uses
    // empty bodies and arbitrary UUIDs on purpose.
    const cases: Array<{ method: string; path: string; body?: unknown }> = [
      { method: 'GET', path: '/api/tasks' },
      { method: 'GET', path: '/api/states' },
      { method: 'GET', path: '/api/assignees' },
      { method: 'POST', path: '/api/tasks', body: {} },
      { method: 'PATCH', path: `/api/states/${randomUUID()}`, body: {} },
      { method: 'DELETE', path: `/api/assignees/${randomUUID()}` },
    ];
    for (const testCase of cases) {
      const response = await requestJson<void>(
        app,
        testCase.method,
        testCase.path,
        testCase.body
      );
      expect(response.status).toBe(401);
    }
  });

  it('keeps the liveness and readiness probes public in enforced mode', async () => {
    for (const path of ['/api/health/live', '/api/health/ready']) {
      const response = await requestJson<void>(app, 'GET', path);
      expect(response.status).toBe(200);
    }
  });
});

describe('BL-48 trusted-LAN escape hatch (AUTH_MODE=disabled_trusted_lan)', () => {
  let harness: ResourceHarness;
  let app: INestApplication;

  beforeAll(async () => {
    process.env.AUTH_MODE = 'disabled_trusted_lan';
    harness = await startResourceHarness();
    app = harness.app;
  });

  afterAll(async () => {
    await harness?.close();
    delete process.env.AUTH_MODE;
  });

  it('preserves trusted-LAN behavior without credentials (D1)', async () => {
    const response = await requestJson<void>(app, 'GET', '/api/states');
    expect(response.status).toBe(200);
  });
});

describe('BL-53 authenticated API docs (AUTH_MODE=enforced, ENABLE_SWAGGER=true)', () => {
  let harness: ResourceHarness;
  let app: INestApplication;
  let savedNodeEnv: string | undefined;
  let savedEnableSwagger: string | undefined;

  beforeAll(async () => {
    savedNodeEnv = process.env.NODE_ENV;
    savedEnableSwagger = process.env.ENABLE_SWAGGER;
    process.env.AUTH_MODE = 'enforced';
    process.env.NODE_ENV = 'production';
    process.env.ENABLE_SWAGGER = 'true';
    harness = await startResourceHarness();
    app = harness.app;
  });

  afterAll(async () => {
    await harness?.close();
    delete process.env.AUTH_MODE;
    restoreEnv('NODE_ENV', savedNodeEnv);
    restoreEnv('ENABLE_SWAGGER', savedEnableSwagger);
  });

  it('returns 401 to anonymous clients on /api/docs, docs assets and /api/docs-json', async () => {
    for (const path of [
      '/api/docs',
      '/api/docs/',
      '/api/docs/swagger-ui-init.js',
      '/api/docs-json',
    ]) {
      const response = await requestWithCookie(app, path);
      expect({ path, status: response.status }).toEqual({ path, status: 401 });
    }
    const unknown = await requestWithCookie(
      app,
      '/api/docs',
      'fb_session=not-a-real-session'
    );
    expect(unknown.status).toBe(401);
  });

  it('keeps /api/health/live and /api/health/ready public at 200', async () => {
    for (const path of ['/api/health/live', '/api/health/ready']) {
      const response = await requestWithCookie(app, path);
      expect({ path, status: response.status }).toEqual({ path, status: 200 });
    }
  });

  it('serves /api/docs and /api/docs-json to an authenticated session', async () => {
    const cookie = authenticatedCookie(app);
    const ui = await requestWithCookie(app, '/api/docs', cookie);
    expect(ui.status).toBe(200);

    const documentResponse = await requestWithCookie(
      app,
      '/api/docs-json',
      cookie
    );
    expect(documentResponse.status).toBe(200);
    const document = (await documentResponse.json()) as { openapi: string };
    expect(document.openapi).toMatch(/^3\.1\./);
  });
});

describe('BL-53 docs stay hidden in production without ENABLE_SWAGGER', () => {
  let harness: ResourceHarness;
  let app: INestApplication;
  let savedNodeEnv: string | undefined;
  let savedEnableSwagger: string | undefined;

  beforeAll(async () => {
    savedNodeEnv = process.env.NODE_ENV;
    savedEnableSwagger = process.env.ENABLE_SWAGGER;
    process.env.AUTH_MODE = 'enforced';
    process.env.NODE_ENV = 'production';
    delete process.env.ENABLE_SWAGGER;
    harness = await startResourceHarness();
    app = harness.app;
  });

  afterAll(async () => {
    await harness?.close();
    delete process.env.AUTH_MODE;
    restoreEnv('NODE_ENV', savedNodeEnv);
    restoreEnv('ENABLE_SWAGGER', savedEnableSwagger);
  });

  it('returns 404 for /api/docs and /api/docs-json with or without a session', async () => {
    const cookie = authenticatedCookie(app);
    for (const path of ['/api/docs', '/api/docs-json']) {
      const anonymous = await requestWithCookie(app, path);
      expect({ path, status: anonymous.status }).toEqual({
        path,
        status: 404,
      });
      const authenticated = await requestWithCookie(app, path, cookie);
      expect({ path, status: authenticated.status }).toEqual({
        path,
        status: 404,
      });
    }
  });
});

describe('BL-48 auth config validation (unit)', () => {
  it('refuses disabled auth on a public edge', () => {
    expect(() =>
      validateAuthConfig({
        AUTH_MODE: 'disabled_trusted_lan',
        PUBLIC_INTERNET_MODE: 'true',
      })
    ).toThrow(/PUBLIC_INTERNET_MODE=true requires AUTH_MODE=enforced/);
  });

  it('accepts enforced auth on a public edge with Secure session cookies', () => {
    expect(() =>
      validateAuthConfig({
        AUTH_MODE: 'enforced',
        PUBLIC_INTERNET_MODE: 'true',
        AUTH_COOKIE_SECURE: 'true',
      })
    ).not.toThrow();
    // BL-49 review: a public edge without Secure cookies refuses the boot.
    expect(() =>
      validateAuthConfig({
        AUTH_MODE: 'enforced',
        PUBLIC_INTERNET_MODE: 'true',
      })
    ).toThrow(/AUTH_COOKIE_SECURE=true/);
  });

  it('defaults to disabled_trusted_lan when AUTH_MODE is unset (D1)', () => {
    expect(() => validateAuthConfig({})).not.toThrow();
    expect(parseAuthMode(undefined)).toBe('disabled_trusted_lan');
    expect(parseAuthMode('')).toBe('disabled_trusted_lan');
  });

  it('rejects an unknown AUTH_MODE', () => {
    expect(() => parseAuthMode('bogus')).toThrow(/Invalid AUTH_MODE "bogus"/);
  });
});
