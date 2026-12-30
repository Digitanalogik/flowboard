import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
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
