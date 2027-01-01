import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerModule } from '@nestjs/throttler';
import { parseSessionConfig } from '../src/auth/auth-config';
import type { Role } from '../src/auth/request-principal';
import { InMemorySessionStore } from '../src/auth/session-store';
import { throttleOptions } from '../src/common/throttler.guard';
import { configureApp } from '../src/configure-app';

const GATED_ENV_KEYS = [
  'NODE_ENV',
  'ENABLE_SWAGGER',
  'AUTH_MODE',
  'THROTTLE_READ_LIMIT',
  'THROTTLE_READ_TTL_SEC',
] as const;

type GatedEnvKey = (typeof GATED_ENV_KEYS)[number];
type GateEnv = Partial<Record<GatedEnvKey, string>>;

interface BootedGateApp {
  app: INestApplication;
  store: InMemorySessionStore;
}

const bootedApps: INestApplication[] = [];

/**
 * Boots a minimal Nest application through the real `configureApp` with the
 * given environment, so the BL-13 Swagger gating and the BL-53 docs auth gate
 * are verified over HTTP (`/api/docs`, `/api/docs-json`) rather than by
 * inspecting internals.
 */
async function bootWithEnv(env: GateEnv): Promise<BootedGateApp> {
  const saved = GATED_ENV_KEYS.map(key => process.env[key]);
  for (const key of GATED_ENV_KEYS) {
    const value = env[key];
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
  try {
    const moduleRef = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot(throttleOptions())],
      controllers: [],
      providers: [InMemorySessionStore],
    }).compile();
    const store = moduleRef.get(InMemorySessionStore);
    const app = moduleRef.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    bootedApps.push(app);
    return { app, store };
  } finally {
    GATED_ENV_KEYS.forEach((key, index) => {
      const value = saved[index];
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    });
  }
}

async function request(
  app: INestApplication,
  path: string,
  cookie?: string
): Promise<Response> {
  return fetch(`${await app.getUrl()}${path}`, {
    headers: cookie === undefined ? undefined : { cookie },
  });
}

async function statusOf(app: INestApplication, path: string): Promise<number> {
  const response = await request(app, path);
  return response.status;
}

function sessionCookie(
  store: InMemorySessionStore,
  roles: Role[] = ['viewer', 'member']
): string {
  const sessionId = store.createSession({
    actorId: 'test-user',
    actorType: 'human',
    roles,
    scopes: [],
    workspaceId: 'default',
    ttlSeconds: 3600,
  });
  const { cookieName } = parseSessionConfig();
  return `${cookieName}=${encodeURIComponent(sessionId)}`;
}

afterEach(async () => {
  await Promise.all(bootedApps.splice(0).map(app => app.close()));
});

describe('configureApp Swagger gating (BL-13)', () => {
  it('returns 404 for /api/docs and /api/docs-json in default production mode', async () => {
    const { app } = await bootWithEnv({ NODE_ENV: 'production' });

    expect(await statusOf(app, '/api/docs')).toBe(404);
    expect(await statusOf(app, '/api/docs-json')).toBe(404);
  });

  it('keeps documentation off when production sets ENABLE_SWAGGER=false', async () => {
    const { app } = await bootWithEnv({
      NODE_ENV: 'production',
      ENABLE_SWAGGER: 'false',
    });

    expect(await statusOf(app, '/api/docs')).toBe(404);
    expect(await statusOf(app, '/api/docs-json')).toBe(404);
  });

  it('serves /api/docs and /api/docs-json when production sets ENABLE_SWAGGER=true', async () => {
    const { app } = await bootWithEnv({
      NODE_ENV: 'production',
      ENABLE_SWAGGER: 'true',
    });

    const response = await request(app, '/api/docs-json');
    expect(response.status).toBe(200);
    const document = (await response.json()) as { openapi: string };
    expect(document.openapi).toMatch(/^3\.1\./);
    expect(await statusOf(app, '/api/docs')).toBe(200);
  });

  it('keeps documentation enabled outside production', async () => {
    const { app } = await bootWithEnv({ NODE_ENV: 'development' });

    expect(await statusOf(app, '/api/docs-json')).toBe(200);
    expect(await statusOf(app, '/api/docs')).toBe(200);
  });
});

describe('configureApp authenticated API docs (BL-53)', () => {
  const enforcedProduction: GateEnv = {
    AUTH_MODE: 'enforced',
    NODE_ENV: 'production',
    ENABLE_SWAGGER: 'true',
  };

  it('returns 401 for anonymous docs UI, assets and raw documents in enforced mode', async () => {
    const { app } = await bootWithEnv(enforcedProduction);

    for (const path of [
      '/api/docs',
      '/api/docs/',
      '/api/docs/index.html',
      '/api/docs/swagger-ui-init.js',
      '/api/docs-json',
      '/api/docs-json/',
      '/api/docs-yaml',
      '/api/docs-yaml/',
      '/API/DOCS',
      '/API/DOCS-JSON/',
    ]) {
      const response = await request(app, path);
      expect({ path, status: response.status }).toEqual({ path, status: 401 });
    }
    const denied = await request(app, '/api/docs-json');
    expect(await denied.json()).toEqual({
      statusCode: 401,
      message: 'Authentication required',
      error: 'Unauthorized',
    });
  });

  it('serves the Swagger UI, assets and OpenAPI document to an authenticated session', async () => {
    const { app, store } = await bootWithEnv(enforcedProduction);
    const cookie = sessionCookie(store);

    const ui = await request(app, '/api/docs', cookie);
    expect(ui.status).toBe(200);
    expect(ui.headers.get('content-type')).toMatch(/text\/html/);

    const asset = await request(app, '/api/docs/swagger-ui-init.js', cookie);
    expect(asset.status).toBe(200);

    for (const path of [
      '/api/docs-json',
      '/api/docs-json/',
      '/api/docs-yaml',
      '/api/docs-yaml/',
    ]) {
      const document = await request(app, path, cookie);
      expect({ path, status: document.status }).toEqual({
        path,
        status: 200,
      });
    }
    const document = (await (
      await request(app, '/api/docs-json', cookie)
    ).json()) as { openapi: string };
    expect(document.openapi).toMatch(/^3\.1\./);
  });

  it('rejects an unknown session cookie and an empty cookie header', async () => {
    const { app } = await bootWithEnv(enforcedProduction);

    expect(
      (await request(app, '/api/docs', 'fb_session=not-a-real-session')).status
    ).toBe(401);
    expect((await request(app, '/api/docs', '')).status).toBe(401);
  });

  it('gates the docs outside production too while documentation is enabled', async () => {
    const { app, store } = await bootWithEnv({
      AUTH_MODE: 'enforced',
      NODE_ENV: 'development',
    });

    expect((await request(app, '/api/docs')).status).toBe(401);
    expect((await request(app, '/api/docs-json')).status).toBe(401);
    expect(
      (await request(app, '/api/docs-json', sessionCookie(store))).status
    ).toBe(200);
  });

  it('keeps docs anonymous when AUTH_MODE=disabled_trusted_lan', async () => {
    const { app } = await bootWithEnv({
      AUTH_MODE: 'disabled_trusted_lan',
      NODE_ENV: 'production',
      ENABLE_SWAGGER: 'true',
    });

    expect((await request(app, '/api/docs')).status).toBe(200);
    expect((await request(app, '/api/docs-json')).status).toBe(200);
  });

  it('still returns 404 in production without ENABLE_SWAGGER, even with a valid session', async () => {
    const { app, store } = await bootWithEnv({
      AUTH_MODE: 'enforced',
      NODE_ENV: 'production',
    });
    const cookie = sessionCookie(store);

    for (const path of ['/api/docs', '/api/docs-json']) {
      expect((await request(app, path)).status).toBe(404);
      expect((await request(app, path, cookie)).status).toBe(404);
    }
  });

  it('counts documentation requests against the per-client read budget', async () => {
    const { app, store } = await bootWithEnv({
      ...enforcedProduction,
      THROTTLE_READ_LIMIT: '3',
      THROTTLE_READ_TTL_SEC: '60',
    });

    const first = await request(app, '/api/docs-json');
    expect(first.status).toBe(401);
    expect(first.headers.get('x-ratelimit-limit')).toBe('3');
    expect(first.headers.get('x-ratelimit-remaining')).toBe('2');
    expect((await request(app, '/api/docs-json')).status).toBe(401);
    expect((await request(app, '/api/docs-json/')).status).toBe(401);

    const blocked = await request(app, '/api/docs-json');
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await blocked.json()).toEqual({
      statusCode: 429,
      message: 'Too Many Requests',
    });
    // The budget is shared: an authenticated request hits the same counter.
    expect((await request(app, '/api/docs', sessionCookie(store))).status).toBe(
      429
    );
  });

  it('counts anonymous documentation reads in disabled_trusted_lan mode too', async () => {
    const { app } = await bootWithEnv({
      AUTH_MODE: 'disabled_trusted_lan',
      NODE_ENV: 'production',
      ENABLE_SWAGGER: 'true',
      THROTTLE_READ_LIMIT: '2',
      THROTTLE_READ_TTL_SEC: '60',
    });

    expect((await request(app, '/api/docs')).status).toBe(200);
    expect((await request(app, '/api/docs')).status).toBe(200);
    const blocked = await request(app, '/api/docs');
    expect(blocked.status).toBe(429);
    expect(await blocked.json()).toEqual({
      statusCode: 429,
      message: 'Too Many Requests',
    });
  });
});
