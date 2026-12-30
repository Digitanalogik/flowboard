import { Logger, ServiceUnavailableException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { HealthController } from '../src/health/health.controller';

/** The exact sanitized BL-13 body: no driver messages, hosts, or details. */
const SANITIZED_UNAVAILABLE = {
  status: 'unavailable',
  database: 'disconnected',
};

function dataSourceWith(query: jest.Mock): DataSource {
  return { query } as unknown as DataSource;
}

describe('HealthController (BL-13 endpoint hardening)', () => {
  it('liveness reports uptime without touching the database', () => {
    const query = jest.fn();
    const controller = new HealthController(dataSourceWith(query));

    const body = controller.live();

    expect(body.status).toBe('ok');
    expect(Number.isInteger(body.uptimeSeconds)).toBe(true);
    expect(body.uptimeSeconds).toBeGreaterThanOrEqual(0);
    expect(query).not.toHaveBeenCalled();
  });

  it('readiness reports ready after a successful probe', async () => {
    const controller = new HealthController(
      dataSourceWith(jest.fn().mockResolvedValue([{ '?column?': 1 }]))
    );

    await expect(controller.ready()).resolves.toEqual({
      status: 'ready',
      database: 'connected',
    });
  });

  it('health reports ok, connected, and an ISO timestamp after a successful probe', async () => {
    const controller = new HealthController(
      dataSourceWith(jest.fn().mockResolvedValue([{ '?column?': 1 }]))
    );

    const body = await controller.check();

    expect(body.status).toBe('ok');
    expect(body.database).toBe('connected');
    expect(Number.isNaN(Date.parse(body.timestamp))).toBe(false);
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
        dataSourceWith(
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
});

afterEach(() => {
  jest.restoreAllMocks();
});
