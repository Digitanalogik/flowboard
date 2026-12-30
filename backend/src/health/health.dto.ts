import { ApiProperty } from '@nestjs/swagger';

export class LivenessDto {
  @ApiProperty({ enum: ['ok'] })
  status: 'ok';

  @ApiProperty({ type: 'integer', minimum: 0 })
  uptimeSeconds: number;
}

export class ReadinessDto {
  @ApiProperty({ enum: ['ready'] })
  status: 'ready';

  @ApiProperty({ enum: ['connected'] })
  database: 'connected';
}

export class HealthDto {
  @ApiProperty({ enum: ['ok'] })
  status: 'ok';

  @ApiProperty({ enum: ['connected'] })
  database: 'connected';

  @ApiProperty({ format: 'date-time' })
  timestamp: string;
}

/**
 * BL-13 / AUD-13: sanitized body for `503` health responses while the
 * database is unavailable. Never includes driver messages, hosts, or
 * connection details.
 */
export class DatabaseUnavailableDto {
  @ApiProperty({ enum: ['unavailable'] })
  status: 'unavailable';

  @ApiProperty({ enum: ['disconnected'] })
  database: 'disconnected';
}
