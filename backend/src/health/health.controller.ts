import {
  Controller,
  Get,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import { Public } from '../auth/request-principal';
import { getRequestContext } from '../common/request-context';
import {
  DatabaseUnavailableDto,
  HealthDto,
  LivenessDto,
  ReadinessDto,
} from './health.dto';

@ApiTags('health')
@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(private readonly dataSource: DataSource) {}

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
   */
  private async probeDatabase(): Promise<void> {
    try {
      await this.dataSource.query('SELECT 1');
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
