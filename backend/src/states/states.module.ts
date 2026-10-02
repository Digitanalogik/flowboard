import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { WorkflowState } from '../database/entities';
import { StatesController } from './states.controller';
import { StatesService } from './states.service';

@Module({
  imports: [TypeOrmModule.forFeature([WorkflowState])],
  controllers: [StatesController],
  providers: [StatesService],
})
export class StatesModule {}
