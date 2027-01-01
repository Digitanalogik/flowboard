import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { requestJson } from './support/nest-app';
import { startResourceHarness } from './support/harness';
import type { ResourceHarness } from './support/harness';

interface HealthBody {
  status: string;
  database?: string;
  timestamp?: string;
  uptimeSeconds?: number;
}

describe('Health endpoints (BL-37 HTTP resource matrix)', () => {
  let harness: ResourceHarness;
  let app: INestApplication;

  beforeAll(async () => {
    harness = await startResourceHarness();
    app = harness.app;
  });

  afterAll(async () => {
    await harness?.close();
  });

  it('GET /api/health reports ok with database connectivity and an ISO timestamp', async () => {
    const response = await requestJson<HealthBody>(app, 'GET', '/api/health');
    expect(response.status).toBe(200);
    expect(response.body.status).toBe('ok');
    expect(response.body.database).toBe('connected');
    expect(typeof response.body.timestamp).toBe('string');
    expect(Number.isNaN(Date.parse(response.body.timestamp ?? ''))).toBe(false);
  });

  it('GET /api/health/live reports ok with a non-negative integer uptime', async () => {
    const response = await requestJson<HealthBody>(
      app,
      'GET',
      '/api/health/live'
    );
    expect(response.status).toBe(200);
    expect(response.body.status).toBe('ok');
    expect(Number.isInteger(response.body.uptimeSeconds)).toBe(true);
    expect(response.body.uptimeSeconds ?? -1).toBeGreaterThanOrEqual(0);
  });

  it('GET /api/health/ready reports ready against the disposable database', async () => {
    const response = await requestJson<HealthBody>(
      app,
      'GET',
      '/api/health/ready'
    );
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ready', database: 'connected' });
  });
});

describe('Health endpoints during database outage and recovery (BL-13, BL-80)', () => {
  let harness: ResourceHarness;
  let app: INestApplication;

  beforeAll(async () => {
    harness = await startResourceHarness();
    app = harness.app;
  });

  afterAll(async () => {
    await harness?.close();
  });

  it('answers from its own connection when the application pool is destroyed', async () => {
    // BL-80: readiness no longer shares the application's pool, so taking that
    // pool down says nothing about whether the database is reachable.
    const dataSource = app.get(DataSource);
    await dataSource.destroy();

    const ready = await requestJson<HealthBody>(
      app,
      'GET',
      '/api/health/ready'
    );
    expect(ready.status).toBe(200);
    expect(ready.body).toEqual({ status: 'ready', database: 'connected' });

    const live = await requestJson<HealthBody>(app, 'GET', '/api/health/live');
    expect(live.status).toBe(200);
    expect(live.body.status).toBe('ok');

    await dataSource.initialize();
  });

  it('reconnects on its own after the server ends the probe connection', async () => {
    const before = await requestJson<HealthBody>(
      app,
      'GET',
      '/api/health/ready'
    );
    expect(before.status).toBe(200);

    // Terminate the probe's own backend, as a database restart or an
    // administrator would. The pool drops the dead client; the next probe
    // opens a fresh one and answers 200 without restarting the app.
    await harness.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
        WHERE datname = current_database()
          AND application_name = 'flowboard-health-probe'`
    );

    let ready = await requestJson<HealthBody>(app, 'GET', '/api/health/ready');
    for (let attempt = 0; attempt < 20 && ready.status !== 200; attempt += 1) {
      // A probe that catches the dying connection must still be sanitized.
      expect(ready.status).toBe(503);
      expect(ready.body).toEqual({
        status: 'unavailable',
        database: 'disconnected',
      });
      await new Promise(resolve => setTimeout(resolve, 100));
      ready = await requestJson<HealthBody>(app, 'GET', '/api/health/ready');
    }
    expect(ready.status).toBe(200);
    expect(ready.body).toEqual({ status: 'ready', database: 'connected' });

    const health = await requestJson<HealthBody>(app, 'GET', '/api/health');
    expect(health.status).toBe(200);
    expect(health.body.status).toBe('ok');
    expect(health.body.database).toBe('connected');
    expect(Number.isNaN(Date.parse(health.body.timestamp ?? ''))).toBe(false);
  });
});
