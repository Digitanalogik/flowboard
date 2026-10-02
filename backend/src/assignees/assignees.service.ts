import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { Assignee, Task } from '../database/entities';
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
    await this.dataSource.transaction(async manager => {
      const repository = manager.getRepository(Assignee);
      if (!(await repository.existsBy({ id })))
        throw new NotFoundException('Assignee not found');
      await manager
        .getRepository(Task)
        .update({ assigneeId: id }, { assigneeId: null });
      await repository.delete(id);
    });
  }
}
