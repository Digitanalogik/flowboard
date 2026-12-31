import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DataSource, Repository } from 'typeorm';
import {
  Assignee,
  Task,
  TaskPriority,
  WorkflowState,
} from '../src/database/entities';
import { CreateTaskDto, UpdateTaskDto } from '../src/tasks/tasks.dto';
import { TasksService } from '../src/tasks/tasks.service';

const state1 = '11111111-1111-4111-8111-111111111111';
const state2 = '22222222-2222-4222-8222-222222222222';
const assignee1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const assignee2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

interface QueryLogEntry {
  sql: string;
  params?: unknown[];
}

function task(
  id: string,
  position: number,
  overrides: Partial<Task> = {}
): Task {
  return {
    id,
    title: id,
    description: '',
    stateId: state1,
    assigneeId: null,
    priority: TaskPriority.MEDIUM,
    dueDate: null,
    position,
    version: 1,
    archivedAt: null,
    createdAt: new Date(1_700_000_000_000 + position * 1000),
    updatedAt: new Date(1_700_000_000_000 + position * 1000),
    ...overrides,
  } as Task;
}

function readColumnValue(found: Task, column: string): unknown {
  if (column === 'title') return found.title;
  if (column === 'description') return found.description;
  if (column === 'state_id') return found.stateId;
  if (column === 'assignee_id') return found.assigneeId;
  if (column === 'priority') return found.priority;
  if (column === 'due_date') return found.dueDate;
  if (column === 'position') return found.position;
  return undefined;
}

function setup(seed: Task[] = []) {
  const rows: Task[] = seed.map(item => ({ ...item }));
  const states: WorkflowState[] = [
    {
      id: state1,
      name: 'ToDo',
      color: '#000000',
      position: 0,
      isCompletionState: false,
      createdAt: new Date(1),
      updatedAt: new Date(1),
    } as WorkflowState,
    {
      id: state2,
      name: 'Done',
      color: '#00ff00',
      position: 1,
      isCompletionState: true,
      createdAt: new Date(2),
      updatedAt: new Date(2),
    } as WorkflowState,
  ];
  const assignees: Assignee[] = [
    {
      id: assignee1,
      name: 'Alice',
      avatarColor: '#000000',
      createdAt: new Date(1),
      updatedAt: new Date(1),
    } as Assignee,
    {
      id: assignee2,
      name: 'Bob',
      avatarColor: '#2563eb',
      createdAt: new Date(2),
      updatedAt: new Date(2),
    } as Assignee,
  ];
  const queryLog: QueryLogEntry[] = [];

  const toTaskRow = (item: Task) => ({
    id: item.id,
    state_id: item.stateId,
    position: item.position,
    archived_at: item.archivedAt,
    version: item.version,
  });

  const findTaskEntity = (id: string): Task | null => {
    const normalized = id.toLowerCase();
    const found = rows.find(item => item.id.toLowerCase() === normalized);
    if (!found) return null;
    return {
      ...found,
      state: states.find(s => s.id === found.stateId),
      assignee: assignees.find(a => a.id === found.assigneeId) ?? null,
    } as Task;
  };

  const manager = {
    findOne: jest.fn(
      async (_entity: unknown, { where }: { where: { id: string } }) =>
        findTaskEntity(where.id)
    ),
    query: jest.fn(async (sql: string, params?: unknown[]) => {
      const normalized = sql.replace(/\s+/g, ' ').trim();
      queryLog.push({ sql: normalized, params });

      if (
        normalized.startsWith('SAVEPOINT') ||
        normalized.startsWith('RELEASE SAVEPOINT') ||
        normalized.startsWith('ROLLBACK TO SAVEPOINT')
      ) {
        return [];
      }

      if (
        normalized.startsWith(
          'SELECT "id" FROM "workflow_states" WHERE "id" = ANY($1::uuid[])'
        )
      ) {
        const ids = ((params?.[0] as string[]) ?? []).map(id =>
          id.toLowerCase()
        );
        return states
          .filter(state => ids.includes(state.id.toLowerCase()))
          .sort((a, b) => a.id.localeCompare(b.id))
          .map(state => ({ id: state.id }));
      }

      if (
        normalized.startsWith(
          'SELECT "id", "position", "created_at" FROM "workflow_states"'
        )
      ) {
        return states
          .slice()
          .sort((a, b) => a.id.localeCompare(b.id))
          .map(state => ({
            id: state.id,
            position: state.position,
            created_at: state.createdAt,
          }));
      }

      if (
        normalized ===
        'SELECT "id" FROM "assignees" WHERE "id" = $1 FOR KEY SHARE'
      ) {
        const assigneeId = String(params?.[0] ?? '').toLowerCase();
        return assignees
          .filter(item => item.id.toLowerCase() === assigneeId)
          .map(item => ({ id: item.id }));
      }

      if (
        normalized.startsWith(
          'SELECT count(*)::integer AS "count", COALESCE(MAX("position") + 1, 0)::integer AS "next_position" FROM "tasks"'
        )
      ) {
        const stateId = String(params?.[0] ?? '').toLowerCase();
        const active = rows.filter(
          item =>
            item.stateId.toLowerCase() === stateId && item.archivedAt === null
        );
        const next =
          active.length === 0
            ? 0
            : Math.max(...active.map(item => item.position)) + 1;
        return [{ count: active.length, next_position: next }];
      }

      if (
        normalized.startsWith(
          'SELECT COALESCE(MAX("position") + 1, 0)::integer AS "next_position" FROM "tasks"'
        )
      ) {
        const stateId = String(params?.[0] ?? '').toLowerCase();
        const active = rows.filter(
          item =>
            item.stateId.toLowerCase() === stateId && item.archivedAt === null
        );
        const next =
          active.length === 0
            ? 0
            : Math.max(...active.map(item => item.position)) + 1;
        return [{ next_position: next }];
      }

      if (normalized.startsWith('INSERT INTO "tasks"')) {
        const [
          title,
          description,
          stateId,
          assigneeId,
          priority,
          dueDate,
          position,
        ] = params as [
          string,
          string,
          string,
          string | null,
          TaskPriority,
          string | null,
          number,
        ];
        const created = task(crypto.randomUUID(), position, {
          title,
          description,
          stateId,
          assigneeId,
          priority,
          dueDate,
          version: 1,
          archivedAt: null,
        });
        rows.push(created);
        return [{ id: created.id }];
      }

      if (normalized === 'SELECT "state_id" FROM "tasks" WHERE "id" = $1') {
        const id = String(params?.[0] ?? '').toLowerCase();
        const found = rows.find(item => item.id.toLowerCase() === id);
        return found ? [{ state_id: found.stateId }] : [];
      }

      if (
        normalized.startsWith(
          'SELECT "id", "state_id", "position", "archived_at", "version" FROM "tasks" WHERE "id" = $1 FOR UPDATE'
        )
      ) {
        const id = String(params?.[0] ?? '').toLowerCase();
        const found = rows.find(item => item.id.toLowerCase() === id);
        return found ? [toTaskRow(found)] : [];
      }

      if (
        normalized.startsWith(
          'SELECT "id", "position" FROM "tasks" WHERE "state_id" = $1 AND "archived_at" IS NULL AND "id" <> $2'
        )
      ) {
        const stateId = String(params?.[0] ?? '').toLowerCase();
        const excludedId = String(params?.[1] ?? '').toLowerCase();
        return rows
          .filter(
            item =>
              item.stateId.toLowerCase() === stateId &&
              item.archivedAt === null &&
              item.id.toLowerCase() !== excludedId
          )
          .sort(
            (a, b) =>
              a.position - b.position ||
              a.createdAt.getTime() - b.createdAt.getTime() ||
              a.id.localeCompare(b.id)
          )
          .map(item => ({ id: item.id, position: item.position }));
      }

      if (
        normalized.startsWith(
          'UPDATE "tasks" AS t SET "position" = v."new_position" FROM unnest'
        )
      ) {
        const [ids, positions] = params as [string[], number[]];
        for (let i = 0; i < ids.length; i++) {
          const found = rows.find(
            item => item.id.toLowerCase() === ids[i].toLowerCase()
          );
          if (found) found.position = positions[i];
        }
        return [];
      }

      if (normalized.startsWith('WITH ranked AS')) {
        const stateId = String(params?.[0] ?? '').toLowerCase();
        const active = rows
          .filter(
            item =>
              item.stateId.toLowerCase() === stateId && item.archivedAt === null
          )
          .sort(
            (a, b) =>
              a.position - b.position ||
              a.createdAt.getTime() - b.createdAt.getTime() ||
              a.id.localeCompare(b.id)
          );
        active.forEach((item, index) => {
          item.position = index;
        });
        return [];
      }

      if (normalized.startsWith('UPDATE "tasks" SET')) {
        const idMatch = /WHERE "id" = \$(\d+)/.exec(normalized);
        const idIndex = idMatch
          ? Number(idMatch[1]) - 1
          : (params?.length ?? 1) - 1;
        const id = String(params?.[idIndex] ?? '').toLowerCase();
        const found = rows.find(item => item.id.toLowerCase() === id);
        if (!found) return [];

        const versionMatch = /AND "version" = \$(\d+)/.exec(normalized);
        if (versionMatch) {
          const expectedVersion = Number(params?.[Number(versionMatch[1]) - 1]);
          if (found.version !== expectedVersion) return [];
        }

        const distinctMatch = /AND \((.+)\)$/.exec(normalized);
        if (distinctMatch) {
          const checks = distinctMatch[1]
            .split(' OR ')
            .map(part => part.trim());
          const anyChanged = checks.some(clause => {
            const match = /^"(\w+)" IS DISTINCT FROM \$(\d+)$/.exec(clause);
            if (!match) return true;
            const currentVal = readColumnValue(found, match[1]);
            const nextVal = params?.[Number(match[2]) - 1];
            return currentVal !== nextVal;
          });
          if (!anyChanged) return [];
        }

        const setBody = normalized
          .replace(/^UPDATE "tasks" SET /, '')
          .replace(
            / WHERE "id" = \$\d+(?: AND "version" = \$\d+)?(?: AND \(.+\))?$/,
            ''
          );
        const assignments = setBody.split(',').map(part => part.trim());
        for (const assignment of assignments) {
          const paramMatch = /^"(\w+)" = \$(\d+)$/.exec(assignment);
          if (paramMatch) {
            const column = paramMatch[1];
            const value = params?.[Number(paramMatch[2]) - 1];
            if (column === 'title') found.title = value as string;
            else if (column === 'description')
              found.description = value as string;
            else if (column === 'state_id') found.stateId = value as string;
            else if (column === 'assignee_id')
              found.assigneeId = value as string | null;
            else if (column === 'priority')
              found.priority = value as TaskPriority;
            else if (column === 'due_date')
              found.dueDate = value as string | null;
            else if (column === 'position') found.position = value as number;
          } else if (assignment === '"archived_at" = now()') {
            found.archivedAt = new Date();
          } else if (assignment === '"archived_at" = NULL') {
            found.archivedAt = null;
          } else if (assignment === '"version" = "version" + 1') {
            found.version += 1;
          } else if (assignment === '"updated_at" = now()') {
            found.updatedAt = new Date(found.updatedAt.getTime() + 10_000);
          }
        }
        return [];
      }

      if (normalized === 'DELETE FROM "tasks" WHERE "id" = $1') {
        const id = String(params?.[0] ?? '').toLowerCase();
        const index = rows.findIndex(item => item.id.toLowerCase() === id);
        if (index >= 0) rows.splice(index, 1);
        return [];
      }

      throw new Error(`Unexpected SQL in test harness: ${normalized}`);
    }),
  };

  const dataSource = {
    transaction: (callback: (value: typeof manager) => unknown) =>
      callback(manager),
  } as unknown as DataSource;

  const rootRepository = {
    findOne: jest.fn(async ({ where }: { where: { id: string } }) =>
      findTaskEntity(where.id)
    ),
  } as unknown as Repository<Task>;

  return {
    service: new TasksService(rootRepository, dataSource),
    rows,
    states,
    assignees,
    queryLog,
    rootRepository,
    manager,
  };
}

describe('TasksService core behavior', () => {
  it('creates a valid unassigned task at the end of its state with FOR NO KEY UPDATE lock and version 1', async () => {
    const { service, rows, queryLog } = setup([task('existing', 0)]);
    const created = await service.create({
      title: 'New work',
      stateId: state1,
      assigneeId: null,
      priority: TaskPriority.HIGH,
    } as CreateTaskDto);
    expect(created.title).toBe('New work');
    expect(created.assigneeId).toBeNull();
    expect(created.position).toBe(1);
    expect(created.version).toBe(1);
    expect(rows).toHaveLength(2);
    expect(
      queryLog.some(
        entry =>
          entry.sql.includes('ORDER BY "id" ASC FOR NO KEY UPDATE') &&
          JSON.stringify(entry.params) === JSON.stringify([[state1]])
      )
    ).toBe(true);
  });

  it('accepts valid uppercase UUIDs for create, update, and move', async () => {
    const { service } = setup([task('existing', 0)]);
    const created = await service.create({
      title: 'Uppercase UUID work',
      stateId: state1.toUpperCase(),
      assigneeId: assignee1.toUpperCase(),
      priority: TaskPriority.HIGH,
    } as CreateTaskDto);
    expect(created.stateId).toBe(state1);
    expect(created.assigneeId).toBe(assignee1);

    // Same-state uppercase PATCH must not falsely detect a state change or bump version
    const unchanged = await service.update(created.id.toUpperCase(), {
      stateId: state1.toUpperCase(),
      assigneeId: assignee1.toUpperCase(),
    });
    expect(unchanged.version).toBe(1);

    const moved = await service.move(created.id.toUpperCase(), {
      stateId: state2.toUpperCase(),
      targetIndex: 0,
    });
    expect(moved.stateId).toBe(state2);
    expect(moved.version).toBe(2);
  });

  it('rejects explicit null for stateId while preserving nullable assigneeId and dueDate', async () => {
    const invalidDto = plainToInstance(UpdateTaskDto, { stateId: null });
    const invalidErrors = await validate(invalidDto);
    expect(invalidErrors.some(error => error.property === 'stateId')).toBe(
      true
    );

    const nullableDto = plainToInstance(UpdateTaskDto, {
      assigneeId: null,
      dueDate: null,
    });
    expect(await validate(nullableDto)).toHaveLength(0);

    const { service } = setup([task('one', 0)]);
    await expect(
      service.update('one', { stateId: null } as unknown as UpdateTaskDto)
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('does not increment version or updatedAt when PATCH values are unchanged', async () => {
    const { service, rows } = setup([
      task('one', 0, {
        title: 'Unchanged title',
        description: 'Same body',
        assigneeId: null,
        dueDate: null,
      }),
    ]);
    const beforeUpdatedAt = rows[0].updatedAt;

    const updated = await service.update('one', {
      title: 'Unchanged title',
      description: 'Same body',
      stateId: state1,
      assigneeId: null,
      priority: TaskPriority.MEDIUM,
      dueDate: null,
    });

    expect(updated.version).toBe(1);
    expect(rows[0].updatedAt).toBe(beforeUpdatedAt);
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

  it('updates only targeted fields, persists FK changes, and increments version', async () => {
    const { service, rows, queryLog } = setup([
      task('one', 0, { description: 'Keep me', assigneeId: null }),
      task('two', 1, { stateId: state1 }),
    ]);
    const neighborBefore = {
      updatedAt: rows[1].updatedAt,
      version: rows[1].version,
    };

    const updated = await service.update('one', {
      assigneeId: assignee1,
      stateId: state2,
    });
    expect(updated.assigneeId).toBe(assignee1);
    expect(updated.stateId).toBe(state2);
    expect(updated.description).toBe('Keep me');
    expect(updated.version).toBe(2);
    expect(updated.position).toBe(0);

    // Neighbor in source column renumbered without bumping updated_at or version
    expect(rows[1].position).toBe(0);
    expect(rows[1].updatedAt).toBe(neighborBefore.updatedAt);
    expect(rows[1].version).toBe(neighborBefore.version);

    const updateQuery = queryLog.find(entry =>
      entry.sql.startsWith('UPDATE "tasks" SET "state_id"')
    );
    expect(updateQuery?.sql).not.toContain('"title"');
    expect(updateQuery?.sql).not.toContain('"description"');
    expect(updateQuery?.sql).toContain('IS DISTINCT FROM');
  });

  it('persists unassigned -> P -> Q -> null assignee transitions with targeted SQL and fresh relations', async () => {
    const { service, queryLog } = setup([
      task('one', 0, {
        title: 'Keep title',
        description: 'Keep description',
        assigneeId: null,
      }),
    ]);

    const assignedP = await service.update('one', { assigneeId: assignee1 });
    expect(assignedP.assigneeId).toBe(assignee1);
    expect(assignedP.assignee?.id).toBe(assignee1);
    expect(assignedP.version).toBe(2);

    const assignedQ = await service.update('one', { assigneeId: assignee2 });
    expect(assignedQ.assigneeId).toBe(assignee2);
    expect(assignedQ.assignee?.id).toBe(assignee2);
    expect(assignedQ.version).toBe(3);

    const unassigned = await service.update('one', { assigneeId: null });
    expect(unassigned.assigneeId).toBeNull();
    expect(unassigned.assignee).toBeNull();
    expect(unassigned.title).toBe('Keep title');
    expect(unassigned.description).toBe('Keep description');
    expect(unassigned.version).toBe(4);

    const updateQueries = queryLog.filter(entry =>
      entry.sql.startsWith('UPDATE "tasks" SET')
    );
    expect(updateQueries).toHaveLength(3);
    for (const entry of updateQueries) {
      expect(entry.sql).toContain('"assignee_id" = $1');
      expect(entry.sql).not.toContain('"title"');
      expect(entry.sql).not.toContain('"description"');
      expect(entry.sql).not.toContain('"state_id"');
    }
  });

  it('preserves disjoint partial PATCH fields ({ title } and { description }) without clobbering', async () => {
    const { service, queryLog } = setup([
      task('one', 0, {
        title: 'Initial title',
        description: 'Initial description',
      }),
    ]);

    const afterTitle = await service.update('one', { title: 'Updated title' });
    const afterDescription = await service.update('one', {
      description: 'Concurrent description',
    });

    expect(afterTitle.title).toBe('Updated title');
    expect(afterDescription.title).toBe('Updated title');
    expect(afterDescription.description).toBe('Concurrent description');
    expect(afterDescription.version).toBe(3);

    const updateQueries = queryLog.filter(entry =>
      entry.sql.startsWith('UPDATE "tasks" SET')
    );
    expect(updateQueries).toHaveLength(2);
    expect(updateQueries[0].sql).toContain('"title" = $1');
    expect(updateQueries[0].sql).not.toContain('"description"');
    expect(updateQueries[1].sql).toContain('"description" = $1');
    expect(updateQueries[1].sql).not.toContain('"title"');
  });

  it('rejects unknown assigneeId and missing task IDs during PATCH', async () => {
    const { service } = setup([task('one', 0)]);

    await expect(
      service.update('one', {
        assigneeId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      })
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      service.update('dddddddd-dddd-4ddd-8ddd-dddddddddddd', {
        title: 'Ghost',
      })
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('reads updated, archived, and restored tasks inside the transaction rather than post-commit', async () => {
    const { service, rootRepository, manager } = setup([task('one', 0)]);

    const updated = await service.update('one', { title: 'Locked read' });
    expect(updated.title).toBe('Locked read');

    const emptyPatch = await service.update('one', {});
    expect(emptyPatch.title).toBe('Locked read');

    const archived = await service.archive('one');
    expect(archived.archivedAt).toBeInstanceOf(Date);

    const restored = await service.restore('one');
    expect(restored.archivedAt).toBeNull();

    expect(manager.findOne).toHaveBeenCalledTimes(4);
    expect(rootRepository.findOne).not.toHaveBeenCalled();
  });

  it('locks states in ascending UUID order even when moving from higher to lower UUID', async () => {
    const { service, rows, queryLog } = setup([
      task('in-state2', 0, { stateId: state2 }),
      task('in-state1', 0, { stateId: state1 }),
    ]);
    const neighborUpdatedAt = rows[1].updatedAt;
    const neighborVersion = rows[1].version;

    const moved = await service.move('in-state2', {
      stateId: state1,
      targetIndex: 0,
    });

    const lockQuery = queryLog.find(entry =>
      entry.sql.includes('FOR NO KEY UPDATE')
    );
    expect(lockQuery?.params).toEqual([[state1, state2]]);
    expect(moved.stateId).toBe(state1);
    expect(moved.position).toBe(0);
    expect(moved.version).toBe(2);

    // Shifted neighbor retains original updatedAt and version
    expect(rows[1].position).toBe(1);
    expect(rows[1].updatedAt).toBe(neighborUpdatedAt);
    expect(rows[1].version).toBe(neighborVersion);
  });

  it('moves tasks within the same column without incrementing version or neighbor timestamps', async () => {
    const { service, rows } = setup([
      task('one', 0),
      task('two', 1),
      task('three', 2),
    ]);
    const oneBefore = rows[0].updatedAt;
    const threeBefore = rows[2].updatedAt;

    const moved = await service.move('two', {
      stateId: state1,
      targetIndex: 0,
    });

    expect(moved.position).toBe(0);
    expect(moved.version).toBe(1);
    expect(rows[0].position).toBe(1);
    expect(rows[0].version).toBe(1);
    expect(rows[0].updatedAt).toBe(oneBefore);
    expect(rows[2].position).toBe(2);
    expect(rows[2].updatedAt).toBe(threeBefore);
  });

  it('moves tasks transactionally across columns and produces deterministic positions', async () => {
    const { service, rows } = setup([
      task('one', 0),
      task('two', 1),
      task('three', 2),
    ]);
    const threeUpdatedAt = rows[2].updatedAt;
    await service.move('two', { stateId: state2, targetIndex: 0 });
    expect(
      rows
        .filter(item => item.stateId === state1)
        .sort((a, b) => a.position - b.position)
        .map(item => [item.id, item.position])
    ).toEqual([
      ['one', 0],
      ['three', 1],
    ]);
    expect(rows.find(item => item.id === 'three')?.updatedAt).toBe(
      threeUpdatedAt
    );
    expect(rows.find(item => item.id === 'three')?.version).toBe(1);
    expect(rows.find(item => item.id === 'two')).toMatchObject({
      stateId: state2,
      position: 0,
      version: 2,
    });
  });

  it('archives and restores without losing the task and bumps version on state transitions', async () => {
    const { service, rows } = setup([task('one', 0), task('two', 1)]);
    const twoUpdatedAt = rows[1].updatedAt;

    const archived = await service.archive('one');
    expect(archived.archivedAt).toBeInstanceOf(Date);
    expect(archived.version).toBe(2);
    expect(rows.find(item => item.id === 'two')?.position).toBe(0);
    expect(rows.find(item => item.id === 'two')?.updatedAt).toBe(twoUpdatedAt);
    expect(rows.find(item => item.id === 'two')?.version).toBe(1);

    // Idempotent archive does not bump version again
    const archivedAgain = await service.archive('one');
    expect(archivedAgain.version).toBe(2);

    const restored = await service.restore('one');
    expect(restored).toMatchObject({
      archivedAt: null,
      position: 1,
      version: 3,
    });
  });

  it('permanently deletes and later returns not found', async () => {
    const { service, rows } = setup([task('one', 0), task('two', 1)]);
    const twoUpdatedAt = rows[1].updatedAt;
    await service.remove('one');
    expect(rows).toHaveLength(1);
    expect(rows[0].position).toBe(0);
    expect(rows[0].updatedAt).toBe(twoUpdatedAt);
    expect(rows[0].version).toBe(1);
    await expect(service.findOne('one')).rejects.toBeInstanceOf(
      NotFoundException
    );
  });

  it('validates expectedVersion in UpdateTaskDto', async () => {
    const valid = await validate(
      plainToInstance(UpdateTaskDto, { title: 'Ok', expectedVersion: 2 })
    );
    expect(valid).toHaveLength(0);

    const omitted = await validate(
      plainToInstance(UpdateTaskDto, { title: 'Ok' })
    );
    expect(omitted).toHaveLength(0);

    for (const bad of [0, -1, 1.5, null, '2']) {
      const errors = await validate(
        plainToInstance(UpdateTaskDto, { expectedVersion: bad })
      );
      expect(errors.map(e => e.property)).toContain('expectedVersion');
    }
  });

  it('enforces expectedVersion optimistic locking and returns latest currentTask on 409 conflict', async () => {
    const { service, rows, queryLog } = setup([
      task('one', 0, { title: 'Server title', version: 2 }),
      task('two', 1, { title: 'Neighbor', version: 1 }),
    ]);

    // Stale expectedVersion returns 409 with latest currentTask and leaves DB untouched
    let caught: unknown;
    try {
      await service.update('one', {
        title: 'Stale draft',
        stateId: state2,
        expectedVersion: 1,
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ConflictException);
    const body = (caught as ConflictException).getResponse() as {
      statusCode: number;
      currentTask?: { id: string; title: string; version: number };
    };
    expect(body.statusCode).toBe(409);
    expect(body.currentTask).toMatchObject({
      id: 'one',
      title: 'Server title',
      version: 2,
    });
    expect(rows.find(item => item.id === 'one')).toMatchObject({
      title: 'Server title',
      stateId: state1,
      position: 0,
      version: 2,
    });
    expect(
      queryLog.filter(entry => entry.sql.startsWith('UPDATE "tasks"'))
    ).toHaveLength(0);

    // Dragging a neighbor card does not bump task 'one' version, so matching expectedVersion succeeds
    await service.move('two', { stateId: state1, targetIndex: 0 });
    expect(rows.find(item => item.id === 'one')?.version).toBe(2);

    const updated = await service.update('one', {
      description: 'Merged description',
      expectedVersion: 2,
    });
    expect(updated).toMatchObject({
      title: 'Server title',
      description: 'Merged description',
      version: 3,
    });
    const updateQuery = queryLog.find(entry =>
      entry.sql.startsWith('UPDATE "tasks" SET "description"')
    );
    expect(updateQuery?.sql).toContain('AND "version" = $3');
  });
});
