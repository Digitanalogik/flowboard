import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { AssigneesModule } from './assignees/assignees.module';
import { AuthModule } from './auth/auth.module';
import { AuthGuard } from './auth/auth.guard';
import { DatabaseExceptionFilter } from './common';
import { IpThrottlerGuard, throttleOptions } from './common/throttler.guard';
import { DatabaseModule } from './database/database.module';
import { HealthController } from './health/health.controller';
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
  ],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: IpThrottlerGuard },
    // BL-48: default-deny auth runs after the IP throttler so anonymous 401
    // floods are still counted per client IP (D2).
    { provide: APP_GUARD, useClass: AuthGuard },
    {
      provide: APP_FILTER,
      useClass: DatabaseExceptionFilter,
    },
  ],
})
export class AppModule {}
