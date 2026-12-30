import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { configureApp } from '../src/configure-app';

const GATED_ENV_KEYS = ['NODE_ENV', 'ENABLE_SWAGGER'] as const;

const bootedApps: INestApplication[] = [];

/**
 * Boots a minimal Nest application through the real `configureApp` with the
 * given environment, so the BL-13 Swagger gating is verified over HTTP
 * (`/api/docs`, `/api/docs-json`) rather than by inspecting internals.
 */
async function bootWithEnv(
  env: Partial<Record<(typeof GATED_ENV_KEYS)[number], string>>
): Promise<INestApplication> {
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
      controllers: [],
    }).compile();
    const app = moduleRef.createNestApplication();
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    bootedApps.push(app);
    return app;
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

async function statusOf(app: INestApplication, path: string): Promise<number> {
  const response = await fetch(`${await app.getUrl()}${path}`);
  return response.status;
}

afterEach(async () => {
  await Promise.all(bootedApps.splice(0).map(app => app.close()));
});

describe('configureApp Swagger gating (BL-13)', () => {
  it('returns 404 for /api/docs and /api/docs-json in default production mode', async () => {
    const app = await bootWithEnv({ NODE_ENV: 'production' });

    expect(await statusOf(app, '/api/docs')).toBe(404);
    expect(await statusOf(app, '/api/docs-json')).toBe(404);
  });

  it('keeps documentation off when production sets ENABLE_SWAGGER=false', async () => {
    const app = await bootWithEnv({
      NODE_ENV: 'production',
      ENABLE_SWAGGER: 'false',
    });

    expect(await statusOf(app, '/api/docs')).toBe(404);
    expect(await statusOf(app, '/api/docs-json')).toBe(404);
  });

  it('serves /api/docs and /api/docs-json when production sets ENABLE_SWAGGER=true', async () => {
    const app = await bootWithEnv({
      NODE_ENV: 'production',
      ENABLE_SWAGGER: 'true',
    });

    const response = await fetch(`${await app.getUrl()}/api/docs-json`);
    expect(response.status).toBe(200);
    const document = (await response.json()) as { openapi: string };
    expect(document.openapi).toMatch(/^3\.1\./);
    expect(await statusOf(app, '/api/docs')).toBe(200);
  });

  it('keeps documentation enabled outside production', async () => {
    const app = await bootWithEnv({ NODE_ENV: 'development' });

    expect(await statusOf(app, '/api/docs-json')).toBe(200);
    expect(await statusOf(app, '/api/docs')).toBe(200);
  });
});
