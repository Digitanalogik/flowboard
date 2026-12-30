import { BadRequestException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DataSource, Repository } from 'typeorm';
import {
  Assignee,
  Task,
  TaskPriority,
  WorkflowState,
} from '../src/database/entities';
import { CreateTaskDto } from '../src/tasks/tasks.dto';
import { TasksService } from '../src/tasks/tasks.service';

const state1 = '11111111-1111-4111-8111-111111111111';
const state2 = '22222222-2222-4222-8222-222222222222';
const assignee1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

class MemoryRepository<T extends { id: string }> {
  constructor(public rows: T[] = []) {}
  create(input: Partial<T>): T {
    return { id: crypto.randomUUID(), ...input } as T;
  }
  async save(input: T): Promise<T> {
    const index = this.rows.findIndex(row => row.id === input.id);
    if (index >= 0) this.rows[index] = input;
    else this.rows.push(input);
    return input;
  }
  async existsBy(where: Partial<T>): Promise<boolean> {
    return this.rows.some(row => this.matches(row, where));
  }
  async countBy(where: Partial<T>): Promise<number> {
    return this.rows.filter(row => this.matches(row, where)).length;
  }
  async findOneBy(where: Partial<T>): Promise<T | null> {
    return this.rows.find(row => this.matches(row, where)) ?? null;
  }
  async findOne(options: {
    where?: Partial<T>;
    order?: Partial<Record<keyof T, 'ASC' | 'DESC'>>;
  }): Promise<T | null> {
    const { where } = options;
    const found = where
      ? this.rows.filter(row => this.matches(row, where))
      : [...this.rows];
    this.sort(found, options.order);
    return found[0] ?? null;
  }
  async find(
    options: {
      where?: Partial<T>;
      order?: Partial<Record<keyof T, 'ASC' | 'DESC'>>;
    } = {}
  ): Promise<T[]> {
    const { where } = options;
    const found = where
      ? this.rows.filter(row => this.matches(row, where))
      : [...this.rows];
    this.sort(found, options.order);
    return found;
  }
  async update(
    criteria: string | Partial<T>,
    patch: Partial<T>
  ): Promise<void> {
    this.rows = this.rows.map(row =>
      (
        typeof criteria === 'string'
          ? row.id === criteria
          : this.matches(row, criteria)
      )
        ? { ...row, ...patch }
        : row
    );
  }
  async delete(id: string): Promise<void> {
    this.rows = this.rows.filter(row => row.id !== id);
  }
  private matches(row: T, where: Partial<T>): boolean {
    return Object.entries(where).every(([key, expected]) => {
      if (expected && typeof expected === 'object' && '_type' in expected)
        return (expected as { _type: string })._type === 'isNull'
          ? row[key as keyof T] == null
          : true;
      return row[key as keyof T] === expected;
    });
  }
  private sort(rows: T[], order?: Partial<Record<keyof T, 'ASC' | 'DESC'>>) {
    if (!order) return;
    const entries = Object.entries(order) as [keyof T, 'ASC' | 'DESC'][];
    rows.sort((a, b) => {
      for (const [key, direction] of entries) {
        const result = String(a[key] ?? '').localeCompare(
          String(b[key] ?? ''),
          undefined,
          { numeric: true }
        );
        if (result) return direction === 'ASC' ? result : -result;
      }
      return 0;
    });
  }
}

function task(id: string, position: number): Task {
  return {
    id,
    title: id,
    description: '',
    stateId: state1,
    assigneeId: null,
    priority: TaskPriority.MEDIUM,
    dueDate: null,
    position,
    archivedAt: null,
    createdAt: new Date(position),
    updatedAt: new Date(position),
  } as Task;
}

function setup(seed: Task[] = []) {
  const tasks = new MemoryRepository<Task>(seed);
  const states = new MemoryRepository<WorkflowState>([
    {
      id: state1,
      name: 'ToDo',
      color: '#000000',
      position: 0,
      isCompletionState: false,
    } as WorkflowState,
    {
      id: state2,
      name: 'Done',
      color: '#00ff00',
      position: 1,
      isCompletionState: true,
    } as WorkflowState,
  ]);
  const assignees = new MemoryRepository<Assignee>([
    { id: assignee1, name: 'Alice', avatarColor: '#000000' } as Assignee,
  ]);
  const manager = {
    getRepository: (entity: unknown) =>
      entity === Task ? tasks : entity === WorkflowState ? states : assignees,
  };
  const dataSource = {
    transaction: (callback: (value: typeof manager) => unknown) =>
      callback(manager),
  } as unknown as DataSource;
  const rootRepository = tasks as unknown as Repository<Task>;
  return {
    service: new TasksService(rootRepository, dataSource),
    tasks,
    states,
    assignees,
  };
}

describe('TasksService core behavior', () => {
  it('creates a valid unassigned task at the end of its state', async () => {
    const { service, tasks } = setup([task('existing', 0)]);
    const created = await service.create({
      title: 'New work',
      stateId: state1,
      assigneeId: null,
      priority: TaskPriority.HIGH,
    } as CreateTaskDto);
    expect(created.title).toBe('New work');
    expect(created.assigneeId).toBeNull();
    expect(created.position).toBe(1);
    expect(tasks.rows).toHaveLength(2);
  });

  it('rejects blank titles through the public DTO contract', async () => {
    const dto = plainToInstance(CreateTaskDto, {
      title: '   ',
      stateId: state1,
      priority: TaskPriority.MEDIUM,
    });
    const errors = await validate(dto);
    expect(errors.some(error => error.property === 'title')).toBe(true);
  });

  it('rejects an unknown destination state', async () => {
    const { service } = setup([task('one', 0)]);
    await expect(
      service.move('one', {
        stateId: '33333333-3333-4333-8333-333333333333',
        targetIndex: 0,
      })
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('moves tasks transactionally and produces deterministic positions', async () => {
    const { service, tasks } = setup([
      task('one', 0),
      task('two', 1),
      task('three', 2),
    ]);
    await service.move('two', { stateId: state2, targetIndex: 0 });
    expect(
      tasks.rows
        .filter(item => item.stateId === state1)
        .sort((a, b) => a.position - b.position)
        .map(item => [item.id, item.position])
    ).toEqual([
      ['one', 0],
      ['three', 1],
    ]);
    expect(tasks.rows.find(item => item.id === 'two')).toMatchObject({
      stateId: state2,
      position: 0,
    });
  });

  it('archives and restores without losing the task', async () => {
    const { service, tasks } = setup([task('one', 0), task('two', 1)]);
    await service.archive('one');
    expect(
      tasks.rows.find(item => item.id === 'one')?.archivedAt
    ).toBeInstanceOf(Date);
    expect(tasks.rows.find(item => item.id === 'two')?.position).toBe(0);
    await service.restore('one');
    expect(tasks.rows.find(item => item.id === 'one')).toMatchObject({
      archivedAt: null,
      position: 1,
    });
  });

  it('permanently deletes and later returns not found', async () => {
    const { service, tasks } = setup([task('one', 0)]);
    await service.remove('one');
    expect(tasks.rows).toHaveLength(0);
    await expect(service.findOne('one')).rejects.toBeInstanceOf(
      NotFoundException
    );
  });
});
