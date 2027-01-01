import { Logger, ServiceUnavailableException } from '@nestjs/common';
import type { Pool } from 'pg';
import {
  createHealthProbePool,
  HealthController,
} from '../src/health/health.controller';

/** The exact sanitized BL-13 body: no driver messages, hosts, or details. */
const SANITIZED_UNAVAILABLE = {
  status: 'unavailable',
  database: 'disconnected',
};

function probePoolWith(query: jest.Mock, end: jest.Mock = jest.fn()): Pool {
  return { query, end } as unknown as Pool;
}

describe('HealthController (BL-13 endpoint hardening)', () => {
  it('liveness reports uptime without touching the database', () => {
    const query = jest.fn();
    const controller = new HealthController(probePoolWith(query));

    const body = controller.live();

    expect(body.status).toBe('ok');
    expect(Number.isInteger(body.uptimeSeconds)).toBe(true);
    expect(body.uptimeSeconds).toBeGreaterThanOrEqual(0);
    expect(query).not.toHaveBeenCalled();
  });

  it('readiness reports ready after a successful probe', async () => {
    const controller = new HealthController(
      probePoolWith(jest.fn().mockResolvedValue({ rows: [], rowCount: 1 }))
    );

    await expect(controller.ready()).resolves.toEqual({
      status: 'ready',
      database: 'connected',
    });
  });

  it('health reports ok, connected, and an ISO timestamp after a successful probe', async () => {
    const controller = new HealthController(
      probePoolWith(jest.fn().mockResolvedValue({ rows: [], rowCount: 1 }))
    );

    const body = await controller.check();

    expect(body.status).toBe('ok');
    expect(body.database).toBe('connected');
    expect(Number.isNaN(Date.parse(body.timestamp))).toBe(false);
  });

  it('closes its own connection when the application shuts down', async () => {
    const end = jest.fn().mockResolvedValue(undefined);
    const controller = new HealthController(
      probePoolWith(jest.fn().mockResolvedValue({ rows: [] }), end)
    );

    await controller.onModuleDestroy();

    expect(end).toHaveBeenCalledTimes(1);
  });

  it.each(['ready', 'check'] as const)(
    '%s fails with a sanitized 503 and logs the driver error server-side',
    async method => {
      // Spy keeps jest output free of raw driver stacks while asserting the
      // server-side logging requirement (BL-13).
      const logError = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const controller = new HealthController(
        probePoolWith(
          jest
            .fn()
            .mockRejectedValue(
              new Error('connect ECONNREFUSED 10.43.0.10:5432')
            )
        )
      );

      const error = await controller[method]().catch(
        (caught: unknown) => caught
      );

      expect(error).toBeInstanceOf(ServiceUnavailableException);
      const unavailable = error as ServiceUnavailableException;
      expect(unavailable.getStatus()).toBe(503);
      expect(unavailable.getResponse()).toEqual(SANITIZED_UNAVAILABLE);
      expect(JSON.stringify(unavailable.getResponse())).not.toContain(
        'ECONNREFUSED'
      );
      expect(logError).toHaveBeenCalledTimes(1);
      const [message, stack] = logError.mock.calls[0] ?? [];
      expect(String(message)).toContain('Database health probe failed');
      expect(String(message)).toContain('ECONNREFUSED');
      expect(String(stack)).toContain('Error:');
    }
  );

  it('answers its own real connection failure with the sanitized 503 well inside the 3 s probe budget', async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    // Port 1 on loopback refuses immediately: a real `pg` pool, no server.
    const pool = createHealthProbePool({
      DB_HOST: '127.0.0.1',
      DB_PORT: '1',
      DB_USER: 'probe',
      DB_PASSWORD: 'probe',
      DB_NAME: 'probe',
      DB_SSL: 'false',
    });
    const controller = new HealthController(pool);
    try {
      const startedAt = Date.now();
      const error = await controller.ready().catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(ServiceUnavailableException);
      const unavailable = error as ServiceUnavailableException;
      expect(unavailable.getResponse()).toEqual(SANITIZED_UNAVAILABLE);
      expect(JSON.stringify(unavailable.getResponse())).not.toMatch(
        /ECONNREFUSED|127\.0\.0\.1|5432|probe/i
      );
      expect(Date.now() - startedAt).toBeLessThan(3_000);
    } finally {
      await pool.end();
    }
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});
