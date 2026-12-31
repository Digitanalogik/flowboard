import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { requestJson } from './support/nest-app';
import {
  seedState,
  seedTask,
  startResourceHarness,
  uniqueName,
} from './support/harness';
import type {
  ApiErrorBody,
  ResourceHarness,
  StateBody,
  TaskBody,
} from './support/harness';
import { MAX_WORKFLOW_STATES } from '../../src/states/states.dto';
import { MAX_ACTIVE_TASKS_PER_COLUMN } from '../../src/tasks/tasks.service';

describe('BL-22 symmetric cardinality bounds (AUD-37)', () => {
  let harness: ResourceHarness;
  let app: INestApplication;

  beforeAll(async () => {
    harness = await startResourceHarness();
    app = harness.app;
  });

  afterAll(async () => {
    await harness?.close();
  });

  async function listStates(): Promise<StateBody[]> {
    const response = await requestJson<StateBody[]>(app, 'GET', '/api/states');
    expect(response.status).toBe(200);
    return response.body;
  }

  async function countActive(stateId: string): Promise<number> {
    const rows = await harness.query<{ count: number }>(
      `SELECT count(*)::integer AS "count"
       FROM "tasks"
       WHERE "state_id" = $1 AND "archived_at" IS NULL`,
      [stateId]
    );
    return Number(rows[0]?.count ?? 0);
  }

  /**
   * Appends `count` active tasks to a column in one statement. `create` is the
   * HTTP path under test, so only the fill-up volume goes through SQL.
   */
  async function seedActiveTasks(
    stateId: string,
    count: number
  ): Promise<void> {
    if (count <= 0) return;
    await harness.query(
      `WITH base AS (
         SELECT COALESCE(MAX("position") + 1, 0)::integer AS "start"
         FROM "tasks"
         WHERE "state_id" = $1 AND "archived_at" IS NULL
       )
       INSERT INTO "tasks" ("title", "description", "state_id", "priority", "position", "version")
       SELECT 'Bulk task ' || (base."start" + g), '', $1, 'MEDIUM', base."start" + g, 1
       FROM generate_series(0, $2::integer - 1) AS g, base`,
      [stateId, count]
    );
  }

  it('POST /api/states stops at the workspace column ceiling with 409', async () => {
    const existing = await listStates();
    for (let index = existing.length; index < MAX_WORKFLOW_STATES; index++) {
      await seedState(app, {
        name: uniqueName(`Column ${index}`),
        color: '#123456',
      });
    }
    expect(await listStates()).toHaveLength(MAX_WORKFLOW_STATES);

    const rejected = await requestJson<ApiErrorBody>(
      app,
      'POST',
      '/api/states',
      { name: uniqueName('One column too many'), color: '#123456' }
    );
    expect(rejected.status).toBe(409);
    expect(String(rejected.body.message)).toContain(
      String(MAX_WORKFLOW_STATES)
    );
    expect(await listStates()).toHaveLength(MAX_WORKFLOW_STATES);
  }, 60_000);

  it('a board created at the column ceiling stays reorderable', async () => {
    const states = await listStates();
    expect(states).toHaveLength(MAX_WORKFLOW_STATES);
    const reversed = [...states].reverse().map(state => state.id);

    const response = await requestJson<StateBody[]>(
      app,
      'PATCH',
      '/api/states/reorder',
      { stateIds: reversed }
    );
    expect(response.status).toBe(200);
    expect(response.body.map(state => state.id)).toEqual(reversed);
    expect(response.body.map(state => state.position)).toEqual(
      reversed.map((_, index) => index)
    );
  });

  it('PATCH /api/states/reorder rejects more ids than the column ceiling with 400', async () => {
    const ids = Array.from({ length: MAX_WORKFLOW_STATES + 1 }, () =>
      randomUUID()
    );
    const response = await requestJson<ApiErrorBody>(
      app,
      'PATCH',
      '/api/states/reorder',
      { stateIds: ids }
    );
    expect(response.status).toBe(400);
  });

  it('POST /api/tasks stops at the per-column active-task ceiling with 409', async () => {
    const [column] = await listStates();
    await seedActiveTasks(column.id, MAX_ACTIVE_TASKS_PER_COLUMN - 1);
    expect(await countActive(column.id)).toBe(MAX_ACTIVE_TASKS_PER_COLUMN - 1);

    const accepted = await requestJson<TaskBody>(app, 'POST', '/api/tasks', {
      title: uniqueName('Task at the ceiling'),
      stateId: column.id,
      priority: 'MEDIUM',
    });
    expect(accepted.status).toBe(201);
    expect(await countActive(column.id)).toBe(MAX_ACTIVE_TASKS_PER_COLUMN);

    const rejected = await requestJson<ApiErrorBody>(
      app,
      'POST',
      '/api/tasks',
      {
        title: uniqueName('Task over the ceiling'),
        stateId: column.id,
        priority: 'MEDIUM',
      }
    );
    expect(rejected.status).toBe(409);
    expect(String(rejected.body.message)).toContain(
      String(MAX_ACTIVE_TASKS_PER_COLUMN)
    );
    expect(await countActive(column.id)).toBe(MAX_ACTIVE_TASKS_PER_COLUMN);
  }, 60_000);

  it('PATCH, move and state deletion cannot push a full column over the ceiling', async () => {
    const [full, source] = await listStates();
    expect(await countActive(full.id)).toBe(MAX_ACTIVE_TASKS_PER_COLUMN);

    const movable = await seedTask(app, {
      title: uniqueName('Relocate me'),
      stateId: source.id,
      priority: 'MEDIUM',
    });

    const patched = await requestJson<ApiErrorBody>(
      app,
      'PATCH',
      `/api/tasks/${movable.id}`,
      { stateId: full.id }
    );
    expect(patched.status).toBe(409);

    const moved = await requestJson<ApiErrorBody>(
      app,
      'PATCH',
      `/api/tasks/${movable.id}/move`,
      { stateId: full.id, targetIndex: 0 }
    );
    expect(moved.status).toBe(409);

    // The rejected writes left the task in its own column untouched.
    const unchanged = await requestJson<TaskBody>(
      app,
      'GET',
      `/api/tasks/${movable.id}`
    );
    expect(unchanged.status).toBe(200);
    expect(unchanged.body.stateId).toBe(source.id);

    // Migrating the whole source column into the full destination is refused.
    const deleted = await requestJson<ApiErrorBody>(
      app,
      'DELETE',
      `/api/states/${source.id}?moveTasksToStateId=${full.id}`
    );
    expect(deleted.status).toBe(409);
    expect(await listStates()).toHaveLength(MAX_WORKFLOW_STATES);
    expect(await countActive(full.id)).toBe(MAX_ACTIVE_TASKS_PER_COLUMN);
    expect(await countActive(source.id)).toBe(1);
  });

  it('restoring an archived task into a full column answers 409', async () => {
    const [full, source] = await listStates();
    const archivedTask = await seedTask(app, {
      title: uniqueName('Restore into full'),
      stateId: source.id,
      priority: 'MEDIUM',
    });
    const archived = await requestJson<TaskBody>(
      app,
      'POST',
      `/api/tasks/${archivedTask.id}/archive`
    );
    expect(archived.status).toBe(200);

    // A restored task returns to its own column, so fill that one.
    await seedActiveTasks(
      source.id,
      MAX_ACTIVE_TASKS_PER_COLUMN - (await countActive(source.id))
    );
    expect(await countActive(source.id)).toBe(MAX_ACTIVE_TASKS_PER_COLUMN);

    const restored = await requestJson<ApiErrorBody>(
      app,
      'POST',
      `/api/tasks/${archivedTask.id}/restore`
    );
    expect(restored.status).toBe(409);
    expect(await countActive(source.id)).toBe(MAX_ACTIVE_TASKS_PER_COLUMN);
    expect(await countActive(full.id)).toBe(MAX_ACTIVE_TASKS_PER_COLUMN);
  }, 60_000);
});
