import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  Brackets,
  DataSource,
  EntityManager,
  IsNull,
  Repository,
} from 'typeorm';
import { Assignee, Task, WorkflowState } from '../database/entities';
import {
  CreateTaskDto,
  MoveTaskDto,
  TaskQueryDto,
  UpdateTaskDto,
} from './tasks.dto';

@Injectable()
export class TasksService {
  constructor(
    @InjectRepository(Task) private readonly tasks: Repository<Task>,
    private readonly dataSource: DataSource
  ) {}

  async findAll(query: TaskQueryDto): Promise<Task[]> {
    const qb = this.tasks
      .createQueryBuilder('task')
      .leftJoinAndSelect('task.state', 'state')
      .leftJoinAndSelect('task.assignee', 'assignee')
      .where(
        query.archived
          ? 'task.archived_at IS NOT NULL'
          : 'task.archived_at IS NULL'
      );
    if (query.stateId)
      qb.andWhere('task.state_id = :stateId', { stateId: query.stateId });
    if (query.assigneeId === 'unassigned')
      qb.andWhere('task.assignee_id IS NULL');
    else if (query.assigneeId) {
      if (
        !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
          query.assigneeId
        )
      ) {
        throw new BadRequestException(
          'assigneeId must be a UUID or unassigned'
        );
      }
      qb.andWhere('task.assignee_id = :assigneeId', {
        assigneeId: query.assigneeId,
      });
    }
    if (query.priority)
      qb.andWhere('task.priority = :priority', { priority: query.priority });
    if (query.search?.trim()) {
      qb.andWhere(
        new Brackets(inner =>
          inner
            .where('task.title ILIKE :search', {
              search: `%${query.search!.trim()}%`,
            })
            .orWhere('task.description ILIKE :search', {
              search: `%${query.search!.trim()}%`,
            })
        )
      );
    }
    return qb
      .orderBy(
        query.archived ? 'task.archived_at' : 'state.position',
        query.archived ? 'DESC' : 'ASC'
      )
      .addOrderBy('task.position', 'ASC')
      .addOrderBy('task.created_at', 'ASC')
      .getMany();
  }

  async findOne(id: string): Promise<Task> {
    const task = await this.tasks.findOne({ where: { id } });
    if (!task) throw new NotFoundException('Task not found');
    return task;
  }

  async create(dto: CreateTaskDto): Promise<Task> {
    return this.dataSource
      .transaction(async manager => {
        await this.validateRelations(manager, dto.stateId, dto.assigneeId);
        const repository = manager.getRepository(Task);
        const position = await repository.countBy({
          stateId: dto.stateId,
          archivedAt: IsNull(),
        });
        const task = repository.create({
          ...dto,
          description: dto.description ?? '',
          assigneeId: dto.assigneeId ?? null,
          dueDate: dto.dueDate ?? null,
          position,
          archivedAt: null,
        });
        return repository.save(task);
      })
      .then(task => this.findOne(task.id));
  }

  async update(id: string, dto: UpdateTaskDto): Promise<Task> {
    await this.dataSource.transaction(async manager => {
      const repository = manager.getRepository(Task);
      const task = await repository.findOneBy({ id });
      if (!task) throw new NotFoundException('Task not found');
      const targetStateId = dto.stateId ?? task.stateId;
      await this.validateRelations(manager, targetStateId, dto.assigneeId);

      const oldStateId = task.stateId;
      const stateChanged = !task.archivedAt && targetStateId !== oldStateId;
      if (stateChanged) {
        task.position = await repository.countBy({
          stateId: targetStateId,
          archivedAt: IsNull(),
        });
      }
      for (const key of [
        'title',
        'description',
        'stateId',
        'assigneeId',
        'priority',
        'dueDate',
      ] as const) {
        if (dto[key] !== undefined)
          (task as unknown as Record<string, unknown>)[key] = dto[key];
      }
      await repository.save(task);
      if (stateChanged) await this.renumber(manager, oldStateId);
    });
    return this.findOne(id);
  }

  async move(id: string, dto: MoveTaskDto): Promise<Task> {
    await this.dataSource.transaction(async manager => {
      const repository = manager.getRepository(Task);
      const task = await repository.findOneBy({ id });
      if (!task) throw new NotFoundException('Task not found');
      if (task.archivedAt)
        throw new BadRequestException('Archived tasks cannot be moved');
      if (
        !(await manager
          .getRepository(WorkflowState)
          .existsBy({ id: dto.stateId }))
      ) {
        throw new BadRequestException(
          'Destination workflow state does not exist'
        );
      }
      const sourceStateId = task.stateId;
      const destinationTasks = await repository.find({
        where: { stateId: dto.stateId, archivedAt: IsNull() },
        order: { position: 'ASC', createdAt: 'ASC' },
      });
      const withoutMoved = destinationTasks.filter(
        candidate => candidate.id !== id
      );
      if (dto.targetIndex > withoutMoved.length)
        throw new BadRequestException(
          'targetIndex is outside the destination column'
        );
      task.stateId = dto.stateId;
      withoutMoved.splice(dto.targetIndex, 0, task);
      for (const [position, candidate] of withoutMoved.entries()) {
        await repository.update(candidate.id, {
          stateId: dto.stateId,
          position,
        });
      }
      if (sourceStateId !== dto.stateId)
        await this.renumber(manager, sourceStateId);
    });
    return this.findOne(id);
  }

  async archive(id: string): Promise<Task> {
    await this.dataSource.transaction(async manager => {
      const repository = manager.getRepository(Task);
      const task = await repository.findOneBy({ id });
      if (!task) throw new NotFoundException('Task not found');
      if (!task.archivedAt) {
        const stateId = task.stateId;
        task.archivedAt = new Date();
        await repository.save(task);
        await this.renumber(manager, stateId);
      }
    });
    return this.findOne(id);
  }

  async restore(id: string): Promise<Task> {
    await this.dataSource.transaction(async manager => {
      const repository = manager.getRepository(Task);
      const task = await repository.findOneBy({ id });
      if (!task) throw new NotFoundException('Task not found');
      if (!task.archivedAt) return;
      let stateId = task.stateId;
      if (
        !(await manager.getRepository(WorkflowState).existsBy({ id: stateId }))
      ) {
        const fallback = await manager
          .getRepository(WorkflowState)
          .findOne({ order: { position: 'ASC' } });
        if (!fallback)
          throw new BadRequestException(
            'No workflow state is available for restore'
          );
        stateId = fallback.id;
      }
      task.stateId = stateId;
      task.position = await repository.countBy({
        stateId,
        archivedAt: IsNull(),
      });
      task.archivedAt = null;
      await repository.save(task);
    });
    return this.findOne(id);
  }

  async remove(id: string): Promise<void> {
    await this.dataSource.transaction(async manager => {
      const repository = manager.getRepository(Task);
      const task = await repository.findOneBy({ id });
      if (!task) throw new NotFoundException('Task not found');
      await repository.delete(id);
      if (!task.archivedAt) await this.renumber(manager, task.stateId);
    });
  }

  private async validateRelations(
    manager: EntityManager,
    stateId: string,
    assigneeId?: string | null
  ): Promise<void> {
    if (
      !(await manager.getRepository(WorkflowState).existsBy({ id: stateId }))
    ) {
      throw new BadRequestException('Workflow state does not exist');
    }
    if (
      assigneeId &&
      !(await manager.getRepository(Assignee).existsBy({ id: assigneeId }))
    ) {
      throw new BadRequestException('Assignee does not exist');
    }
  }

  private async renumber(
    manager: EntityManager,
    stateId: string
  ): Promise<void> {
    const repository = manager.getRepository(Task);
    const tasks = await repository.find({
      where: { stateId, archivedAt: IsNull() },
      order: { position: 'ASC', createdAt: 'ASC' },
    });
    for (const [position, task] of tasks.entries()) {
      if (task.position !== position)
        await repository.update(task.id, { position });
    }
  }
}
