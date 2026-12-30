import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { AssigneesModule } from './assignees/assignees.module';
import { DatabaseExceptionFilter } from './common';
import { DatabaseModule } from './database/database.module';
import { HealthController } from './health/health.controller';
import { StatesModule } from './states/states.module';
import { TasksModule } from './tasks/tasks.module';

@Module({
  imports: [DatabaseModule, StatesModule, AssigneesModule, TasksModule],
  controllers: [HealthController],
  providers: [
    {
      provide: APP_FILTER,
      useClass: DatabaseExceptionFilter,
    },
  ],
})
export class AppModule {}
