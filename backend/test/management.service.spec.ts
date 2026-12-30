import { ConflictException } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { Assignee, WorkflowState } from '../src/database/entities';
import { AssigneesService } from '../src/assignees/assignees.service';
import { StatesService } from '../src/states/states.service';

const source = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Doing',
  position: 0,
} as WorkflowState;
const target = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Done',
  position: 1,
} as WorkflowState;

describe('management transaction rules', () => {
  it('requires a destination before deleting a state with active tasks', async () => {
    const stateRepository = {
      find: jest.fn().mockResolvedValue([source, target]),
    };
    const taskRepository = { countBy: jest.fn().mockResolvedValue(2) };
    const manager = {
      getRepository: (entity: unknown) =>
        entity === WorkflowState ? stateRepository : taskRepository,
    };
    const dataSource = {
      transaction: (callback: (value: typeof manager) => unknown) =>
        callback(manager),
    } as unknown as DataSource;
    const service = new StatesService(
      stateRepository as unknown as Repository<WorkflowState>,
      dataSource
    );
    await expect(service.remove(source.id, {})).rejects.toBeInstanceOf(
      ConflictException
    );
  });

  it('migrates tasks and removes a state atomically', async () => {
    const stateRepository = {
      find: jest
        .fn()
        .mockResolvedValueOnce([source, target])
        .mockResolvedValueOnce([target]),
      delete: jest.fn().mockResolvedValue(undefined),
      update: jest.fn().mockResolvedValue(undefined),
    };
    const taskRepository = {
      countBy: jest.fn().mockResolvedValueOnce(2).mockResolvedValueOnce(3),
      find: jest.fn().mockResolvedValue([
        { id: 'task-a', stateId: source.id, position: 0 },
        { id: 'task-b', stateId: source.id, position: 1 },
      ]),
      update: jest.fn().mockResolvedValue(undefined),
    };
    const manager = {
      getRepository: (entity: unknown) =>
        entity === WorkflowState ? stateRepository : taskRepository,
    };
    const dataSource = {
      transaction: (callback: (value: typeof manager) => unknown) =>
        callback(manager),
    } as unknown as DataSource;
    const service = new StatesService(
      stateRepository as unknown as Repository<WorkflowState>,
      dataSource
    );
    await service.remove(source.id, { moveTasksToStateId: target.id });
    expect(taskRepository.update).toHaveBeenCalledWith('task-a', {
      stateId: target.id,
      position: 3,
    });
    expect(taskRepository.update).toHaveBeenCalledWith('task-b', {
      stateId: target.id,
      position: 4,
    });
    expect(stateRepository.delete).toHaveBeenCalledWith(source.id);
    expect(stateRepository.update).toHaveBeenCalledWith(target.id, {
      position: 0,
    });
  });

  it('rejects deleting the final workflow state', async () => {
    const stateRepository = { find: jest.fn().mockResolvedValue([source]) };
    const manager = { getRepository: () => stateRepository };
    const dataSource = {
      transaction: (callback: (value: typeof manager) => unknown) =>
        callback(manager),
    } as unknown as DataSource;
    const service = new StatesService(
      stateRepository as unknown as Repository<WorkflowState>,
      dataSource
    );
    await expect(service.remove(source.id, {})).rejects.toBeInstanceOf(
      ConflictException
    );
  });

  it('deleting an assignee nulls assignment without deleting tasks', async () => {
    const personRepository = {
      existsBy: jest.fn().mockResolvedValue(true),
      delete: jest.fn().mockResolvedValue(undefined),
    };
    const taskRepository = {
      update: jest.fn().mockResolvedValue(undefined),
      delete: jest.fn(),
    };
    const manager = {
      getRepository: (entity: unknown) =>
        entity === Assignee ? personRepository : taskRepository,
    };
    const dataSource = {
      transaction: (callback: (value: typeof manager) => unknown) =>
        callback(manager),
    } as unknown as DataSource;
    const service = new AssigneesService(
      personRepository as unknown as Repository<Assignee>,
      dataSource
    );
    await service.remove('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
    expect(taskRepository.update).toHaveBeenCalledWith(
      { assigneeId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
      { assigneeId: null }
    );
    expect(taskRepository.delete).not.toHaveBeenCalled();
  });
});
