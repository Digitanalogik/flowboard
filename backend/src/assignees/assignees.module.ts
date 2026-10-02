import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Assignee } from '../database/entities';
import { AssigneesController } from './assignees.controller';
import { AssigneesService } from './assignees.service';

@Module({
  imports: [TypeOrmModule.forFeature([Assignee])],
  controllers: [AssigneesController],
  providers: [AssigneesService],
})
export class AssigneesModule {}
