import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { configureApp } from '../../src/configure-app';
import { setStructuredLogSink } from '../../src/common/structured-logger';
import { resolveIntegrationConfig } from './support/config';
import { createAdminDataSource, DisposableDatabase } from './support/database';
import { integrationAppUrl } from './support/nest-app';
import { uniqueName } from './support/harness';

describe('BL-42 request budgets', () => {
  const config = resolveIntegrationConfig();
  const admin = createAdminDataSource(config);
  const database = new DisposableDatabase(admin, config.database);
  const originalEnv = process.env;
  const logs: string[] = [];
  let app: INestApplication | undefined;
  let url: string;

  beforeAll(async () => {
    await admin.initialize();
    await database.provision();
  });

  afterAll(async () => {
    try {
      await database.dispose();
    } finally {
      if (admin.isInitialized) await admin.destroy();
    }
  });

  // Exercise the production middleware and trust settings before listen().
  // Each boot has fresh in-memory counters on the same disposable database.
  async function boot(trust = 'false', authLimit?: string) {
    process.env = {
      ...originalEnv,
      TRUST_PROXY: trust,
      THROTTLE_READ_LIMIT: '5',
      THROTTLE_READ_TTL_SEC: '60',
      THROTTLE_WRITE_LIMIT: '2',
      THROTTLE_WRITE_TTL_SEC: '30',
      ...(authLimit === undefined ? {} : { THROTTLE_AUTH_LIMIT: authLimit }),
    };
    setStructuredLogSink(line => logs.push(line));
    app = await NestFactory.create(AppModule, {
      logger: false,
      abortOnError: false,
    });
    await app.get(DataSource).runMigrations();
    configureApp(app);
    await app.listen(0, '127.0.0.1');
    url = integrationAppUrl(app);
  }

  afterEach(async () => {
    process.env = originalEnv;
    setStructuredLogSink();
    logs.length = 0;
    await app?.close();
    app = undefined;
  });

  async function expectLimited(response: Response) {
    expect(response.status).toBe(429);
    const requestId = response.headers.get('x-request-id');
    expect(requestId).toBeTruthy();
    expect(await response.json()).toEqual({
      statusCode: 429,
      message: 'Too Many Requests',
    });
    expect(logs.map(line => JSON.parse(line))).toContainEqual(
      expect.objectContaining({
        requestId,
        status: 429,
        errorCode: 'TOO_MANY_REQUESTS',
      })
    );
    expect(logs.join('')).not.toContain('private-payload');
  }

  it('limits reads across handlers and keeps both probes available while writes hit their own limit', async () => {
    await boot();
    for (let i = 0; i < 5; i++) {
      expect((await fetch(url + '/api/states')).status).toBe(200);
    }
    await expectLimited(await fetch(url + '/api/states'));
    expect((await fetch(url + '/api/states', { method: 'HEAD' })).status).toBe(
      429
    );
    await expectLimited(await fetch(url + '/api/health'));
    const post = (name: string) =>
      fetch(url + '/api/assignees', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name }),
      });
    for (let i = 0; i < 2; i++) {
      expect((await post(uniqueName('rate'))).status).toBe(201);
    }
    const limitedWrite = await post('private-payload');
    await expectLimited(limitedWrite);
    expect(Number(limitedWrite.headers.get('retry-after'))).toBeGreaterThan(25);
    expect(Number(limitedWrite.headers.get('retry-after'))).toBeLessThanOrEqual(
      30
    );
    await expectLimited(await fetch(url + '/api/tasks', { method: 'POST' }));
    for (let i = 0; i < 6; i++) {
      for (const probe of ['live', 'ready']) {
        expect((await fetch(url + '/api/health/' + probe)).status).toBe(200);
      }
    }
    await expectLimited(await fetch(url + '/api/tasks'));
  });

  it('gives the sign-in endpoints their own tighter budget apart from the board', async () => {
    await boot('false', '3');
    const login = () => fetch(url + '/api/auth/login', { redirect: 'manual' });
    for (let i = 0; i < 3; i++) {
      expect((await login()).status).toBe(302);
    }
    await expectLimited(await login());
    // Express routing is case-insensitive: another spelling shares the budget.
    await expectLimited(
      await fetch(url + '/api/AUTH/login', { redirect: 'manual' })
    );
    // The session probe the SPA calls on every page load is not a sign-in
    // attempt and must not lock the office out of signing in.
    expect((await fetch(url + '/api/auth/session')).status).toBe(200);
    // The workspace keeps its own read allowance: the auth tier is separate.
    expect((await fetch(url + '/api/states')).status).toBe(200);
  });

  it.each(['false', '1', '2'])(
    'ignores forged prefixes at trust depth %s',
    async trust => {
      await boot(trust);
      function get(i: number, client: string) {
        const chain = ['192.0.2.' + i, '198.51.100.' + i];
        if (trust !== 'false') chain.push(client);
        if (trust === '2') chain.push('10.0.0.2');
        return fetch(url + '/api/states', {
          headers: { 'X-Forwarded-For': chain.join(', ') },
        });
      }
      for (let i = 1; i <= 5; i++) {
        expect((await get(i, '203.0.113.1')).status).toBe(200);
      }
      await expectLimited(await get(6, '203.0.113.1'));
      if (trust !== 'false') {
        expect((await get(7, '203.0.113.2')).status).toBe(200);
      }
    }
  );
});
