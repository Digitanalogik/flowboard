import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, IsNull, Not, Repository } from 'typeorm';
import { Task, WorkflowState } from '../database/entities';
import { rethrowDatabaseConflict } from '../common';
import {
  CreateStateDto,
  DeleteStateDto,
  ReorderStatesDto,
  UpdateStateDto,
} from './states.dto';

@Injectable()
export class StatesService {
  constructor(
    @InjectRepository(WorkflowState)
    private readonly states: Repository<WorkflowState>,
    private readonly dataSource: DataSource
  ) {}

  findAll(): Promise<WorkflowState[]> {
    return this.states.find({ order: { position: 'ASC' } });
  }

  async create(dto: CreateStateDto): Promise<WorkflowState> {
    const position = await this.states.count();
    try {
      return await this.states.save(
        this.states.create({ ...dto, position, isCompletionState: false })
      );
    } catch (error) {
      rethrowDatabaseConflict(
        error,
        'A workflow state with this name already exists'
      );
    }
  }

  async update(id: string, dto: UpdateStateDto): Promise<WorkflowState> {
    const state = await this.states.findOneBy({ id });
    if (!state) throw new NotFoundException('Workflow state not found');
    Object.assign(state, dto);
    try {
      return await this.states.save(state);
    } catch (error) {
      rethrowDatabaseConflict(
        error,
        'A workflow state with this name already exists'
      );
    }
  }

  async reorder(dto: ReorderStatesDto): Promise<WorkflowState[]> {
    return this.dataSource.transaction(async manager => {
      const repository = manager.getRepository(WorkflowState);
      const current = await repository.find({ order: { position: 'ASC' } });
      if (
        new Set(dto.stateIds).size !== dto.stateIds.length ||
        dto.stateIds.length !== current.length ||
        current.some(state => !dto.stateIds.includes(state.id))
      ) {
        throw new BadRequestException(
          'stateIds must contain every workflow state exactly once'
        );
      }
      for (const [position, id] of dto.stateIds.entries()) {
        await repository.update(id, { position });
      }
      return repository.find({ order: { position: 'ASC' } });
    });
  }

  async remove(id: string, dto: DeleteStateDto): Promise<void> {
    await this.dataSource.transaction(async manager => {
      const stateRepository = manager.getRepository(WorkflowState);
      const taskRepository = manager.getRepository(Task);
      const states = await stateRepository.find({ order: { position: 'ASC' } });
      const source = states.find(state => state.id === id);
      if (!source) throw new NotFoundException('Workflow state not found');
      if (states.length === 1)
        throw new ConflictException(
          'The final workflow state cannot be deleted'
        );

      const activeCount = await taskRepository.countBy({
        stateId: id,
        archivedAt: IsNull(),
      });
      let destination: WorkflowState | undefined;
      if (dto.moveTasksToStateId) {
        if (dto.moveTasksToStateId === id)
          throw new BadRequestException(
            'Destination state must differ from source'
          );
        destination = states.find(state => state.id === dto.moveTasksToStateId);
        if (!destination)
          throw new BadRequestException(
            'Destination workflow state does not exist'
          );
      }
      if (activeCount > 0 && !destination) {
        throw new ConflictException(
          'This state contains active tasks; a destination state is required'
        );
      }

      // Archived tasks are migrated too. If no destination was selected for an
      // otherwise empty column, the first remaining column is deterministic.
      destination ??= states.find(state => state.id !== id);
      if (!destination)
        throw new ConflictException(
          'The final workflow state cannot be deleted'
        );
      const destinationCount = await taskRepository.countBy({
        stateId: destination.id,
        archivedAt: IsNull(),
      });
      const sourceTasks = await taskRepository.find({
        where: { stateId: id, archivedAt: IsNull() },
        order: { position: 'ASC', createdAt: 'ASC' },
      });
      for (const [offset, task] of sourceTasks.entries()) {
        await taskRepository.update(task.id, {
          stateId: destination.id,
          position: destinationCount + offset,
        });
      }
      await taskRepository.update(
        { stateId: id, archivedAt: Not(IsNull()) },
        { stateId: destination.id }
      );
      await stateRepository.delete(id);

      const remaining = await stateRepository.find({
        order: { position: 'ASC' },
      });
      for (const [position, state] of remaining.entries()) {
        await stateRepository.update(state.id, { position });
      }
    });
  }
}
