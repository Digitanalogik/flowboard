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

describe('Health endpoints during database outage and recovery (BL-13)', () => {
  let harness: ResourceHarness;
  let app: INestApplication;

  beforeAll(async () => {
    harness = await startResourceHarness();
    app = harness.app;
  });

  afterAll(async () => {
    await harness?.close();
  });

  it('sanitizes 503 on /api/health and /api/health/ready during a DB outage, keeps liveness at 200, and recovers to 200', async () => {
    // Simulate PostgreSQL becoming unavailable by destroying the application
    // connection pool; the next probe fails with a driver-level error.
    const dataSource = app.get(DataSource);
    await dataSource.destroy();

    const readyOutage = await requestJson<HealthBody>(
      app,
      'GET',
      '/api/health/ready'
    );
    expect(readyOutage.status).toBe(503);
    expect(readyOutage.body).toEqual({
      status: 'unavailable',
      database: 'disconnected',
    });

    const healthOutage = await requestJson<HealthBody>(
      app,
      'GET',
      '/api/health'
    );
    expect(healthOutage.status).toBe(503);
    expect(healthOutage.body).toEqual({
      status: 'unavailable',
      database: 'disconnected',
    });

    const liveOutage = await requestJson<HealthBody>(
      app,
      'GET',
      '/api/health/live'
    );
    expect(liveOutage.status).toBe(200);
    expect(liveOutage.body.status).toBe('ok');

    // Database recovery: reconnect the same DataSource and confirm both
    // DB-dependent endpoints return to 200 without restarting the app.
    await dataSource.initialize();

    const readyRecovered = await requestJson<HealthBody>(
      app,
      'GET',
      '/api/health/ready'
    );
    expect(readyRecovered.status).toBe(200);
    expect(readyRecovered.body).toEqual({
      status: 'ready',
      database: 'connected',
    });

    const healthRecovered = await requestJson<HealthBody>(
      app,
      'GET',
      '/api/health'
    );
    expect(healthRecovered.status).toBe(200);
    expect(healthRecovered.body.status).toBe('ok');
    expect(healthRecovered.body.database).toBe('connected');
    expect(Number.isNaN(Date.parse(healthRecovered.body.timestamp ?? ''))).toBe(
      false
    );
  });
});
