import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { AssigneesModule } from './assignees/assignees.module';
import { AuthModule } from './auth/auth.module';
import { AuthGuard } from './auth/auth.guard';
import { BoardModule } from './board/board.module';
import {
  DatabaseExceptionFilter,
  DatabaseUnavailableExceptionFilter,
} from './common';
import { IpThrottlerGuard, throttleOptions } from './common/throttler.guard';
import { DatabaseModule } from './database/database.module';
import {
  createHealthProbePool,
  HEALTH_PROBE_POOL,
  HealthController,
} from './health/health.controller';
import { StatesModule } from './states/states.module';
import { TasksModule } from './tasks/tasks.module';

@Module({
  imports: [
    ThrottlerModule.forRootAsync({ useFactory: throttleOptions }),
    AuthModule,
    DatabaseModule,
    StatesModule,
    AssigneesModule,
    TasksModule,
    BoardModule,
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: IpThrottlerGuard },
    // BL-48: default-deny auth runs after the IP throttler so anonymous 401
    // floods are still counted per client IP (D2).
    { provide: APP_GUARD, useClass: AuthGuard },
    // BL-80: Nest reverses this list before it matches, so the filter written
    // first is the fallback and `DatabaseExceptionFilter` is tried first. The
    // catch-all handles the raw `pg`/`pg-pool` errors TypeORM never wraps in a
    // `QueryFailedError`, and leaves every other error to the default shape.
    {
      provide: APP_FILTER,
      useClass: DatabaseUnavailableExceptionFilter,
    },
    {
      provide: APP_FILTER,
      useClass: DatabaseExceptionFilter,
    },
    // BL-80: the readiness probe gets its own connection, away from the
    // application's pool queue.
    { provide: HEALTH_PROBE_POOL, useFactory: createHealthProbePool },
  ],
})
export class AppModule {}
