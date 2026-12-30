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
    const assigneeId = normalizeUuid(id);
    return this.dataSource.transaction(async manager => {
      const existing = (await manager.query(
        `SELECT "id" FROM "assignees" WHERE "id" = $1 FOR UPDATE`,
        [assigneeId]
      )) as Array<{ id: string }>;
      if (existing.length === 0) {
        throw new NotFoundException('Assignee not found');
      }

      const setClauses: string[] = [];
      const distinctClauses: string[] = [];
      const params: unknown[] = [];

      if (dto.name !== undefined) {
        params.push(dto.name);
        const placeholder = `$${params.length}`;
        setClauses.push(`"name" = ${placeholder}`);
        distinctClauses.push(`"name" IS DISTINCT FROM ${placeholder}`);
      }
      if (dto.avatarColor !== undefined) {
        params.push(dto.avatarColor);
        const placeholder = `$${params.length}`;
        setClauses.push(`"avatar_color" = ${placeholder}`);
        distinctClauses.push(`"avatar_color" IS DISTINCT FROM ${placeholder}`);
      }

      if (setClauses.length > 0) {
        setClauses.push('"updated_at" = now()');
        params.push(assigneeId);
        await manager.query(
          `UPDATE "assignees"
           SET ${setClauses.join(', ')}
           WHERE "id" = $${params.length}
             AND (${distinctClauses.join(' OR ')})`,
          params
        );
      }

      const assignee = await manager.findOneBy(Assignee, { id: assigneeId });
      if (!assignee) throw new NotFoundException('Assignee not found');
      return assignee;
    });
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
