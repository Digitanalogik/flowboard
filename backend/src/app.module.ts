import { Module } from '@nestjs/common';
import { AssigneesModule } from './assignees/assignees.module';
import { DatabaseModule } from './database/database.module';
import { HealthController } from './health/health.controller';
import { StatesModule } from './states/states.module';
import { TasksModule } from './tasks/tasks.module';

@Module({
  imports: [DatabaseModule, StatesModule, AssigneesModule, TasksModule],
  controllers: [HealthController],
})
export class AppModule {}
