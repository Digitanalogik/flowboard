import {
  Controller,
  Get,
  Inject,
  Logger,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Pool } from 'pg';
import { Public } from '../auth/request-principal';
import { databaseErrorLabel } from '../common';
import { getRequestContext } from '../common/request-context';
import { databaseConnectionOptions } from '../database/data-source';
import { TimeoutDroppingClient } from '../database/pg-client';
import {
  DatabaseUnavailableDto,
  HealthDto,
  LivenessDto,
  ReadinessDto,
} from './health.dto';

/** Injection token for the dedicated readiness-probe pool (BL-80). */
export const HEALTH_PROBE_POOL = 'HEALTH_PROBE_POOL';

/** `application_name` of the probe connection, for operators and tests. */
export const HEALTH_PROBE_APPLICATION_NAME = 'flowboard-health-probe';

/**
 * BL-80: the probe answers whether the **database** is reachable, so it must
 * not queue behind the application's pooled connections. Its worst case — one
 * probe waiting for the previous one, opening a connection, then a statement —
 * stays under the 3 s Kubernetes readiness timeout (`connectionTimeoutMillis`
 * 0.8 s + connect 0.8 s + statement 1 s ≈ 2.6 s).
 */
export const HEALTH_PROBE_TIMEOUTS = {
  connectionTimeoutMillis: 800,
  statementTimeoutMs: 1_000,
  /** Client-side backstop for a server that accepted the socket and froze. */
  queryTimeoutMs: 1_100,
  /** Keeps the warm connection between probes a few periods apart. */
  idleTimeoutMillis: 30_000,
} as const;

const probeLogger = new Logger('HealthProbePool');

/**
 * BL-80: one dedicated connection for the readiness probe. `pg.Pool` opens it
 * lazily and replaces it after a crash, so a probe recovers without a restart.
 */
export function createHealthProbePool(
  env: NodeJS.ProcessEnv = process.env
): Pool {
  const pool = new Pool({
    ...databaseConnectionOptions(env),
    max: 1,
    idleTimeoutMillis: HEALTH_PROBE_TIMEOUTS.idleTimeoutMillis,
    connectionTimeoutMillis: HEALTH_PROBE_TIMEOUTS.connectionTimeoutMillis,
    statement_timeout: HEALTH_PROBE_TIMEOUTS.statementTimeoutMs,
    query_timeout: HEALTH_PROBE_TIMEOUTS.queryTimeoutMs,
    application_name: HEALTH_PROBE_APPLICATION_NAME,
    Client: TimeoutDroppingClient,
  });
  // An error on an idle client is emitted on the pool, and Node ends the
  // process when nothing listens for it. Only the sanitized code is logged;
  // the next probe opens a fresh connection by itself.
  pool.on('error', error => {
    probeLogger.error(
      `Health probe connection lost (code=${databaseErrorLabel(error)})`
    );
  });
  return pool;
}

@ApiTags('health')
@Controller('health')
export class HealthController implements OnModuleDestroy {
  private readonly logger = new Logger(HealthController.name);

  constructor(@Inject(HEALTH_PROBE_POOL) private readonly probePool: Pool) {}

  /**
   * BL-80: closes the probe connection with the application, so `app.close()`
   * and `SIGTERM` leave no open handle behind.
   */
  async onModuleDestroy(): Promise<void> {
    await this.probePool.end();
  }

  @Get('live')
  @Public()
  @ApiOkResponse({ type: LivenessDto })
  live(): LivenessDto {
    return { status: 'ok', uptimeSeconds: Math.floor(process.uptime()) };
  }

  @Get('ready')
  @Public()
  @ApiOkResponse({ type: ReadinessDto })
  @ApiServiceUnavailableResponse({ type: DatabaseUnavailableDto })
  async ready(): Promise<ReadinessDto> {
    await this.probeDatabase();
    return { status: 'ready', database: 'connected' };
  }

  @Get()
  @ApiOkResponse({ type: HealthDto })
  @ApiServiceUnavailableResponse({ type: DatabaseUnavailableDto })
  async check(): Promise<HealthDto> {
    await this.probeDatabase();
    return {
      status: 'ok',
      database: 'connected',
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * BL-13 / AUD-13: a database failure must surface as a controlled,
   * sanitized `503` (`{ status: 'unavailable', database: 'disconnected' }`)
   * so Kubernetes readiness probes and operators can distinguish an outage
   * from a crash without parsing raw driver messages. The underlying error
   * is logged server-side only; `/api/health/live` stays DB-independent.
   *
   * BL-80: the probe runs on its own connection (`HEALTH_PROBE_POOL`), so it
   * reports the state of the database and not how long the application's pool
   * queue is.
   */
  private async probeDatabase(): Promise<void> {
    try {
      await this.probePool.query('SELECT 1');
    } catch (error) {
      this.logger.error(
        `Database health probe failed: ${
          error instanceof Error ? error.message : 'unknown error'
        } (requestId=${getRequestContext()?.requestId ?? 'none'})`,
        error instanceof Error ? error.stack : undefined
      );
      throw new ServiceUnavailableException({
        status: 'unavailable',
        database: 'disconnected',
      });
    }
  }
}
