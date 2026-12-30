import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { normalizeUuid } from '../common';
import { Assignee } from '../database/entities';
import { CreateAssigneeDto, UpdateAssigneeDto } from './assignees.dto';

@Injectable()
export class AssigneesService {
  constructor(
    @InjectRepository(Assignee)
    private readonly assignees: Repository<Assignee>,
    private readonly dataSource: DataSource
  ) {}

  findAll(): Promise<Assignee[]> {
    return this.assignees.find({ order: { name: 'ASC' } });
  }

  create(dto: CreateAssigneeDto): Promise<Assignee> {
    return this.assignees.save(this.assignees.create(dto));
  }

  async update(id: string, dto: UpdateAssigneeDto): Promise<Assignee> {
    const person = await this.assignees.findOneBy({ id });
    if (!person) throw new NotFoundException('Assignee not found');
    Object.assign(person, dto);
    return this.assignees.save(person);
  }

  async remove(id: string): Promise<void> {
    const assigneeId = normalizeUuid(id);
    await this.dataSource.transaction(async manager => {
      const locked = (await manager.query(
        `SELECT "id" FROM "assignees" WHERE "id" = $1 FOR UPDATE`,
        [assigneeId]
      )) as Array<{ id: string }>;
      if (locked.length === 0) {
        throw new NotFoundException('Assignee not found');
      }

      await manager.query(
        `UPDATE "tasks"
         SET "assignee_id" = NULL,
             "version" = "version" + 1,
             "updated_at" = now()
         WHERE "assignee_id" = $1`,
        [assigneeId]
      );
      await manager.query(`DELETE FROM "assignees" WHERE "id" = $1`, [
        assigneeId,
      ]);
    });
  }
}
