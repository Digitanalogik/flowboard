import { ConflictException, NotFoundException } from '@nestjs/common';
import { DataSource, QueryFailedError, Repository } from 'typeorm';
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

  it('updates workflow state fields with targeted FOR UPDATE SQL and skips no-op writes', async () => {
    const row = {
      id: source.id,
      name: source.name,
      color: source.color,
      position: source.position,
      isCompletionState: false,
      createdAt: new Date(1),
      updatedAt: new Date(1),
    } as WorkflowState;
    const calls: Array<{ sql: string; params?: unknown[] }> = [];
    const manager = {
      findOneBy: jest.fn(async (_entity: unknown, { id }: { id: string }) =>
        id === row.id ? { ...row } : null
      ),
      query: jest.fn(async (sql: string, params?: unknown[]) => {
        const normalized = sql.replace(/\s+/g, ' ').trim();
        calls.push({ sql: normalized, params });
        if (
          normalized ===
          'SELECT "id" FROM "workflow_states" WHERE "id" = $1 FOR UPDATE'
        ) {
          return params?.[0] === row.id ? [{ id: row.id }] : [];
        }
        if (normalized.startsWith('UPDATE "workflow_states" SET')) {
          if (normalized.includes('"name" = $1') && params?.[0] !== row.name) {
            row.name = params?.[0] as string;
            row.updatedAt = new Date(row.updatedAt.getTime() + 1000);
          } else if (
            normalized.includes('"color" = $1') &&
            params?.[0] !== row.color
          ) {
            row.color = params?.[0] as string;
            row.updatedAt = new Date(row.updatedAt.getTime() + 1000);
          }
          return [];
        }
        return [];
      }),
    };
    const rootFindOneBy = jest.fn();
    const stateRepository = {
      findOneBy: rootFindOneBy,
    } as unknown as Repository<WorkflowState>;
    const dataSource = {
      transaction: (callback: (value: typeof manager) => unknown) =>
        callback(manager),
    } as unknown as DataSource;
    const service = new StatesService(stateRepository, dataSource);

    const renamed = await service.update(source.id.toUpperCase(), {
      name: 'In Review',
    });
    expect(renamed.name).toBe('In Review');
    expect(renamed.color).toBe(source.color);

    const recolored = await service.update(source.id, { color: '#ef4444' });
    expect(recolored.name).toBe('In Review');
    expect(recolored.color).toBe('#ef4444');

    const updatedAtBeforeNoOp = row.updatedAt;
    const emptyPatch = await service.update(source.id, {});
    expect(emptyPatch.updatedAt).toEqual(updatedAtBeforeNoOp);
    expect(manager.findOneBy).toHaveBeenCalledTimes(3);
    expect(rootFindOneBy).not.toHaveBeenCalled();

    const updateCalls = calls.filter(call =>
      call.sql.startsWith('UPDATE "workflow_states" SET')
    );
    expect(updateCalls).toHaveLength(2);
    expect(updateCalls[0].sql).toContain('"name" = $1');
    expect(updateCalls[0].sql).not.toContain('"color"');
    expect(updateCalls[0].sql).toContain('IS DISTINCT FROM');
    expect(updateCalls[1].sql).toContain('"color" = $1');
    expect(updateCalls[1].sql).not.toContain('"name"');
    expect(updateCalls[1].sql).toContain('IS DISTINCT FROM');

    await expect(
      service.update('33333333-3333-4333-8333-333333333333', { name: 'Ghost' })
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('translates duplicate state name conflicts during targeted update to ConflictException', async () => {
    const manager = {
      query: jest.fn(async (sql: string) => {
        if (sql.includes('FOR UPDATE')) return [{ id: source.id }];
        throw new QueryFailedError('UPDATE "workflow_states"', [], {
          code: '23505',
          constraint: 'uq_workflow_states_lower_name',
        } as unknown as Error);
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

    await expect(
      service.update(source.id, { name: 'Done' })
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('updates assignee fields with targeted FOR UPDATE SQL without calling repository.save()', async () => {
    const assigneeId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const row = {
      id: assigneeId,
      name: 'Alice',
      avatarColor: '#6366f1',
      createdAt: new Date(1),
      updatedAt: new Date(1),
    } as Assignee;
    const calls: Array<{ sql: string; params?: unknown[] }> = [];
    const manager = {
      findOneBy: jest.fn(async (_entity: unknown, { id }: { id: string }) =>
        id === row.id ? { ...row } : null
      ),
      query: jest.fn(async (sql: string, params?: unknown[]) => {
        const normalized = sql.replace(/\s+/g, ' ').trim();
        calls.push({ sql: normalized, params });
        if (
          normalized ===
          'SELECT "id" FROM "assignees" WHERE "id" = $1 FOR UPDATE'
        ) {
          return params?.[0] === row.id ? [{ id: row.id }] : [];
        }
        if (normalized.startsWith('UPDATE "assignees" SET')) {
          if (normalized.includes('"name" = $1') && params?.[0] !== row.name) {
            row.name = params?.[0] as string;
            row.updatedAt = new Date(row.updatedAt.getTime() + 1000);
          } else if (
            normalized.includes('"avatar_color" = $1') &&
            params?.[0] !== row.avatarColor
          ) {
            row.avatarColor = params?.[0] as string;
            row.updatedAt = new Date(row.updatedAt.getTime() + 1000);
          }
          return [];
        }
        return [];
      }),
    };
    const saveSpy = jest.fn();
    const rootFindOneBy = jest.fn();
    const assigneeRepository = {
      save: saveSpy,
      findOneBy: rootFindOneBy,
    } as unknown as Repository<Assignee>;
    const dataSource = {
      transaction: (callback: (value: typeof manager) => unknown) =>
        callback(manager),
    } as unknown as DataSource;
    const service = new AssigneesService(assigneeRepository, dataSource);

    const renamed = await service.update(assigneeId.toUpperCase(), {
      name: 'Alice Updated',
    });
    expect(renamed.name).toBe('Alice Updated');
    expect(renamed.avatarColor).toBe('#6366f1');

    const recolored = await service.update(assigneeId, {
      name: undefined,
      avatarColor: '#10b981',
    });
    expect(recolored.name).toBe('Alice Updated');
    expect(recolored.avatarColor).toBe('#10b981');

    const updatedAtBeforeEmpty = row.updatedAt;
    const emptyPatch = await service.update(assigneeId, {});
    expect(emptyPatch.updatedAt).toEqual(updatedAtBeforeEmpty);

    expect(saveSpy).not.toHaveBeenCalled();
    expect(manager.findOneBy).toHaveBeenCalledTimes(3);
    expect(rootFindOneBy).not.toHaveBeenCalled();

    const updateCalls = calls.filter(call =>
      call.sql.startsWith('UPDATE "assignees" SET')
    );
    expect(updateCalls).toHaveLength(2);
    expect(updateCalls[0].sql).toContain('"name" = $1');
    expect(updateCalls[0].sql).not.toContain('"avatar_color"');
    expect(updateCalls[0].sql).toContain('IS DISTINCT FROM');
    expect(updateCalls[1].sql).toContain('"avatar_color" = $1');
    expect(updateCalls[1].sql).not.toContain('"name"');
    expect(updateCalls[1].sql).toContain('IS DISTINCT FROM');

    await expect(
      service.update('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', { name: 'Ghost' })
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('returns the committed assignee even if a concurrent DELETE removes it immediately after commit', async () => {
    const assigneeId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    let row: Assignee | null = {
      id: assigneeId,
      name: 'Alice',
      avatarColor: '#6366f1',
      createdAt: new Date(1),
      updatedAt: new Date(1),
    } as Assignee;

    const manager = {
      findOneBy: jest.fn(async () => (row ? { ...row } : null)),
      query: jest.fn(async (sql: string, params?: unknown[]) => {
        const normalized = sql.replace(/\s+/g, ' ').trim();
        if (normalized.includes('FOR UPDATE')) {
          return row ? [{ id: row.id }] : [];
        }
        if (normalized.startsWith('UPDATE "assignees" SET') && row) {
          row.name = params?.[0] as string;
        }
        return [];
      }),
    };
    const dataSource = {
      transaction: async <T>(
        callback: (value: typeof manager) => Promise<T>
      ) => {
        const result = await callback(manager);
        // Simulate a concurrent DELETE committing immediately after the PATCH
        // transaction releases its row lock.
        row = null;
        return result;
      },
    } as unknown as DataSource;
    const assigneeRepository = {
      findOneBy: jest.fn(async () => row),
    } as unknown as Repository<Assignee>;
    const service = new AssigneesService(assigneeRepository, dataSource);

    const updated = await service.update(assigneeId, { name: 'Alice Renamed' });
    expect(updated.name).toBe('Alice Renamed');
    expect(assigneeRepository.findOneBy).not.toHaveBeenCalled();
  });
});
