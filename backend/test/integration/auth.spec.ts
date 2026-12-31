import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { requestJson } from './support/nest-app';
import { startResourceHarness } from './support/harness';
import type { ResourceHarness } from './support/harness';
import { parseAuthMode, validateAuthConfig } from '../../src/auth/auth-config';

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
