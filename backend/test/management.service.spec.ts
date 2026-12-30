import { ConflictException, NotFoundException } from '@nestjs/common';
import { DataSource, Repository } from 'typeorm';
import { Assignee, WorkflowState } from '../src/database/entities';
import { AssigneesService } from '../src/assignees/assignees.service';
import { StatesService } from '../src/states/states.service';

const source = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Doing',
  color: '#3b82f6',
  position: 0,
  created_at: new Date(1),
};
const target = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Done',
  color: '#22c55e',
  position: 1,
  created_at: new Date(2),
};

describe('management transaction rules', () => {
  it('locks workflow_states FOR UPDATE and requires a destination before deleting a state with active tasks', async () => {
    const executedSql: string[] = [];
    const manager = {
      query: jest.fn(async (sql: string) => {
        const normalized = sql.replace(/\s+/g, ' ').trim();
        executedSql.push(normalized);
        if (normalized.startsWith('SELECT pg_advisory_xact_lock')) return [];
        if (normalized.includes('FROM "workflow_states" ORDER BY "id" ASC'))
          return [source, target];
        if (normalized.includes('SELECT count(*)::integer AS "count"'))
          return [{ count: 2 }];
        return [];
      }),
    };
    const dataSource = {
      transaction: (callback: (value: typeof manager) => unknown) =>
        callback(manager),
    } as unknown as DataSource;
    const service = new StatesService(
      {} as unknown as Repository<WorkflowState>,
      dataSource
    );

    await expect(service.remove(source.id, {})).rejects.toBeInstanceOf(
      ConflictException
    );
    expect(
      executedSql.some(sql =>
        sql.includes('FROM "workflow_states" ORDER BY "id" ASC FOR UPDATE')
      )
    ).toBe(true);
  });

  it('migrates tasks via bulk SQL and removes a state atomically (including uppercase UUIDs)', async () => {
    const calls: Array<{ sql: string; params?: unknown[] }> = [];
    const manager = {
      query: jest.fn(async (sql: string, params?: unknown[]) => {
        const normalized = sql.replace(/\s+/g, ' ').trim();
        calls.push({ sql: normalized, params });
        if (normalized.startsWith('SELECT pg_advisory_xact_lock')) return [];
        if (normalized.includes('FROM "workflow_states" ORDER BY "id" ASC'))
          return [source, target];
        if (normalized.includes('SELECT count(*)::integer AS "count"'))
          return [{ count: 2 }];
        return [];
      }),
    };
    const dataSource = {
      transaction: (callback: (value: typeof manager) => unknown) =>
        callback(manager),
    } as unknown as DataSource;
    const service = new StatesService(
      {} as unknown as Repository<WorkflowState>,
      dataSource
    );

    await service.remove(source.id.toUpperCase(), {
      moveTasksToStateId: target.id.toUpperCase(),
    });

    expect(
      calls.some(
        call =>
          call.sql.includes('WITH dest_offset AS') &&
          call.sql.includes('UPDATE "tasks" AS t') &&
          JSON.stringify(call.params) === JSON.stringify([source.id, target.id])
      )
    ).toBe(true);
    expect(
      calls.some(
        call =>
          call.sql.includes('UPDATE "tasks" SET "state_id" = $2') &&
          call.sql.includes('"archived_at" IS NOT NULL') &&
          JSON.stringify(call.params) === JSON.stringify([source.id, target.id])
      )
    ).toBe(true);
    expect(
      calls.some(
        call =>
          call.sql === 'DELETE FROM "workflow_states" WHERE "id" = $1' &&
          JSON.stringify(call.params) === JSON.stringify([source.id])
      )
    ).toBe(true);
    expect(
      calls.some(
        call =>
          call.sql.includes('UPDATE "workflow_states" AS s') &&
          !call.sql.includes('updated_at')
      )
    ).toBe(true);
  });

  it('reorders workflow states using locked bulk unnest SQL (including uppercase UUIDs)', async () => {
    const calls: Array<{ sql: string; params?: unknown[] }> = [];
    const reordered = [
      { ...target, position: 0 },
      { ...source, position: 1 },
    ] as unknown as WorkflowState[];
    const stateRepository = {
      find: jest.fn().mockResolvedValue(reordered),
    };
    const manager = {
      getRepository: () => stateRepository,
      query: jest.fn(async (sql: string, params?: unknown[]) => {
        const normalized = sql.replace(/\s+/g, ' ').trim();
        calls.push({ sql: normalized, params });
        if (normalized.startsWith('SELECT pg_advisory_xact_lock')) return [];
        if (normalized.includes('FROM "workflow_states" ORDER BY "id" ASC'))
          return [source, target];
        return [];
      }),
    };
    const dataSource = {
      transaction: (callback: (value: typeof manager) => unknown) =>
        callback(manager),
    } as unknown as DataSource;
    const service = new StatesService(
      stateRepository as unknown as Repository<WorkflowState>,
      dataSource
    );

    const result = await service.reorder({
      stateIds: [target.id.toUpperCase(), source.id.toUpperCase()],
    });
    expect(result).toEqual(reordered);
    expect(
      calls.some(
        call =>
          call.sql.includes('FROM unnest($1::uuid[], $2::integer[])') &&
          JSON.stringify(call.params) ===
            JSON.stringify([
              [target.id, source.id],
              [0, 1],
            ])
      )
    ).toBe(true);
  });

  it('rejects deleting the final workflow state', async () => {
    const manager = {
      query: jest.fn(async (sql: string) => {
        if (sql.includes('FROM "workflow_states"')) return [source];
        return [];
      }),
    };
    const dataSource = {
      transaction: (callback: (value: typeof manager) => unknown) =>
        callback(manager),
    } as unknown as DataSource;
    const service = new StatesService(
      {} as unknown as Repository<WorkflowState>,
      dataSource
    );
    await expect(service.remove(source.id, {})).rejects.toBeInstanceOf(
      ConflictException
    );
  });

  it('updates only supplied assignee fields and returns the complete stored record', async () => {
    const person = {
      id: source.id,
      name: 'Alex',
      avatarColor: '#010203',
      createdAt: new Date(1),
      updatedAt: new Date(2),
    };
    const people = {
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      findOneBy: jest.fn().mockResolvedValue(person),
    };
    const manager = { getRepository: () => people };
    const dataSource = {
      transaction: (callback: (value: typeof manager) => unknown) =>
        callback(manager),
    } as unknown as DataSource;
    const service = new AssigneesService(
      {} as Repository<Assignee>,
      dataSource
    );

    await expect(
      service.update(person.id, { name: undefined, avatarColor: '#010203' })
    ).resolves.toEqual(person);
    expect(people.update.mock.calls).toStrictEqual([
      [{ id: person.id }, { avatarColor: '#010203' }],
    ]);
    expect(people.findOneBy).toHaveBeenCalledWith({ id: person.id });
    await expect(service.update(person.id, {})).resolves.toEqual(person);
    expect(people.update).toHaveBeenCalledTimes(1);
    people.findOneBy.mockResolvedValue(null);
    await expect(service.update(person.id, {})).rejects.toBeInstanceOf(
      NotFoundException
    );
  });

  it('deleting an assignee locks FOR UPDATE, nulls assignment, bumps task version, and preserves tasks', async () => {
    const assigneeId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const calls: Array<{ sql: string; params?: unknown[] }> = [];
    const manager = {
      query: jest.fn(async (sql: string, params?: unknown[]) => {
        const normalized = sql.replace(/\s+/g, ' ').trim();
        calls.push({ sql: normalized, params });
        if (
          normalized ===
          'SELECT "id" FROM "assignees" WHERE "id" = $1 FOR UPDATE'
        )
          return [{ id: assigneeId }];
        return [];
      }),
    };
    const dataSource = {
      transaction: (callback: (value: typeof manager) => unknown) =>
        callback(manager),
    } as unknown as DataSource;
    const service = new AssigneesService(
      {} as unknown as Repository<Assignee>,
      dataSource
    );

    await service.remove(assigneeId.toUpperCase());

    expect(calls).toEqual([
      {
        sql: 'SELECT "id" FROM "assignees" WHERE "id" = $1 FOR UPDATE',
        params: [assigneeId],
      },
      {
        sql: 'UPDATE "tasks" SET "assignee_id" = NULL, "version" = "version" + 1, "updated_at" = now() WHERE "assignee_id" = $1',
        params: [assigneeId],
      },
      {
        sql: 'DELETE FROM "assignees" WHERE "id" = $1',
        params: [assigneeId],
      },
    ]);
    expect(calls.some(call => call.sql.startsWith('DELETE FROM "tasks"'))).toBe(
      false
    );
  });

  it('rejects deleting a missing assignee with NotFoundException', async () => {
    const manager = {
      query: jest.fn().mockResolvedValue([]),
    };
    const dataSource = {
      transaction: (callback: (value: typeof manager) => unknown) =>
        callback(manager),
    } as unknown as DataSource;
    const service = new AssigneesService(
      {} as unknown as Repository<Assignee>,
      dataSource
    );

    await expect(
      service.remove('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});
