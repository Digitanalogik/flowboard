import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { resolveIntegrationConfig } from './support/config';
import type { IntegrationDatabaseConfig } from './support/config';
import {
  createAdminDataSource,
  createIntegrationDataSource,
  DisposableDatabase,
} from './support/database';
import { createIntegrationApp, requestJson } from './support/nest-app';

interface WorkflowStateBody {
  id: string;
  name: string;
  color: string;
  position: number;
  isCompletionState: boolean;
  createdAt: string;
  updatedAt: string;
}

interface AssigneeBody {
  id: string;
  name: string;
  avatarColor: string;
  createdAt: string;
  updatedAt: string;
}

interface TaskBody {
  id: string;
  title: string;
  description: string;
  stateId: string;
  state: WorkflowStateBody;
  assigneeId: string | null;
  assignee: AssigneeBody | null;
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  dueDate: string | null;
  position: number;
  version: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface RawTaskRow {
  id: string;
  title: string;
  description: string;
  state_id: string;
  assignee_id: string | null;
  priority: string;
  due_date: string | null;
  position: number;
  version: number;
  archived_at: Date | null;
  updated_at: Date;
}

interface RawStateRow {
  id: string;
  name: string;
  color: string;
  position: number;
  updated_at: Date;
}

interface RawAssigneeRow {
  id: string;
  name: string;
  avatar_color: string;
  updated_at: Date;
}

async function waitForBlockedWaiter(
  dataSource: DataSource,
  blockerPid: number,
  minWaiters = 1,
  timeoutMs = 5_000
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    // Follow transitive pg_blocking_pids chains: when two sessions queue on
    // the same row lock, the second waiter blocks on the first waiter's tuple
    // lock rather than directly on blockerPid.
    const [row] = (await dataSource.query(
      `WITH RECURSIVE blocked(pid) AS (
         SELECT pid
         FROM pg_stat_activity
         WHERE datname = current_database()
           AND $1 = ANY(pg_blocking_pids(pid))
         UNION
         SELECT a.pid
         FROM pg_stat_activity a
         JOIN blocked b ON b.pid = ANY(pg_blocking_pids(a.pid))
         WHERE a.datname = current_database()
       )
       SELECT count(*)::int AS waiters FROM blocked`,
      [blockerPid]
    )) as Array<{ waiters: number }>;
    if (row.waiters >= minWaiters) {
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error(
    `Timed out waiting for ${minWaiters} concurrent query(ies) to block on backend PID ${blockerPid}`
  );
}

async function assertActiveTaskContiguity(
  dataSource: DataSource
): Promise<void> {
  const violations = (await dataSource.query(
    `SELECT state_id, count(*) AS tasks, count(DISTINCT position) AS slots,
            min(position) AS min_pos, max(position) AS max_pos
     FROM tasks
     WHERE archived_at IS NULL
     GROUP BY state_id
     HAVING min(position) <> 0
         OR max(position) <> count(*) - 1
         OR count(DISTINCT position) <> count(*)`
  )) as Array<Record<string, unknown>>;
  expect(violations).toEqual([]);
}

describe('Targeted partial PATCH & relation persistence (BL-29 / AUD-24, AUD-31)', () => {
  const config: IntegrationDatabaseConfig = resolveIntegrationConfig();
  const adminDataSource = createAdminDataSource(config);
  const integrationDataSource = createIntegrationDataSource(config);
  const disposable = new DisposableDatabase(adminDataSource, config.database);
  let app: INestApplication | undefined;
  let stateA: WorkflowStateBody;
  let stateB: WorkflowStateBody;

  beforeAll(async () => {
    await adminDataSource.initialize();
    await disposable.provision();
    await integrationDataSource.initialize();
    await integrationDataSource.runMigrations();
    app = await createIntegrationApp();

    const statesResponse = await requestJson<WorkflowStateBody[]>(
      app,
      'GET',
      '/api/states'
    );
    expect(statesResponse.status).toBe(200);
    expect(statesResponse.body.length).toBeGreaterThanOrEqual(2);
    [stateA, stateB] = statesResponse.body;
  });

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      try {
        if (integrationDataSource.isInitialized) {
          await integrationDataSource.destroy();
        }
      } finally {
        if (adminDataSource.isInitialized) {
          try {
            await disposable.dispose();
          } finally {
            await adminDataSource.destroy();
          }
        }
      }
    }
  });

  async function readRawTask(id: string): Promise<RawTaskRow> {
    const rows = (await integrationDataSource.query(
      `SELECT id, title, description, state_id, assignee_id, priority,
              to_char(due_date, 'YYYY-MM-DD') AS due_date,
              position, version, archived_at, updated_at
       FROM tasks
       WHERE id = $1`,
      [id]
    )) as RawTaskRow[];
    expect(rows).toHaveLength(1);
    return rows[0];
  }

  it('persists unassigned -> P -> Q -> null assignee transitions in HTTP, GET, and raw SQL', async () => {
    if (!app) throw new Error('Integration app not initialized');

    const assigneeP = await requestJson<AssigneeBody>(
      app,
      'POST',
      '/api/assignees',
      { name: 'Assignee P', avatarColor: '#2563eb' }
    );
    const assigneeQ = await requestJson<AssigneeBody>(
      app,
      'POST',
      '/api/assignees',
      { name: 'Assignee Q', avatarColor: '#16a34a' }
    );
    expect(assigneeP.status).toBe(201);
    expect(assigneeQ.status).toBe(201);

    const created = await requestJson<TaskBody>(app, 'POST', '/api/tasks', {
      title: 'Assignment persistence task',
      description: 'Must stay intact',
      stateId: stateA.id,
      assigneeId: null,
      priority: 'HIGH',
      dueDate: '2026-08-15',
    });
    expect(created.status).toBe(201);
    expect(created.body.assigneeId).toBeNull();
    expect(created.body.assignee).toBeNull();

    // Unassigned -> P
    const patchP = await requestJson<TaskBody>(
      app,
      'PATCH',
      `/api/tasks/${created.body.id}`,
      { assigneeId: assigneeP.body.id }
    );
    expect(patchP.status).toBe(200);
    expect(patchP.body.assigneeId).toBe(assigneeP.body.id);
    expect(patchP.body.assignee?.id).toBe(assigneeP.body.id);
    expect(patchP.body.version).toBe(2);

    const getP = await requestJson<TaskBody>(
      app,
      'GET',
      `/api/tasks/${created.body.id}`
    );
    expect(getP.status).toBe(200);
    expect(getP.body.assigneeId).toBe(assigneeP.body.id);
    expect(getP.body.assignee?.id).toBe(assigneeP.body.id);
    expect((await readRawTask(created.body.id)).assignee_id).toBe(
      assigneeP.body.id
    );

    // P -> Q
    const patchQ = await requestJson<TaskBody>(
      app,
      'PATCH',
      `/api/tasks/${created.body.id}`,
      { assigneeId: assigneeQ.body.id }
    );
    expect(patchQ.status).toBe(200);
    expect(patchQ.body.assigneeId).toBe(assigneeQ.body.id);
    expect(patchQ.body.assignee?.id).toBe(assigneeQ.body.id);
    expect(patchQ.body.version).toBe(3);

    const getQ = await requestJson<TaskBody>(
      app,
      'GET',
      `/api/tasks/${created.body.id}`
    );
    expect(getQ.status).toBe(200);
    expect(getQ.body.assigneeId).toBe(assigneeQ.body.id);
    expect(getQ.body.assignee?.id).toBe(assigneeQ.body.id);
    expect((await readRawTask(created.body.id)).assignee_id).toBe(
      assigneeQ.body.id
    );

    // Q -> null (Unassigned)
    const patchNull = await requestJson<TaskBody>(
      app,
      'PATCH',
      `/api/tasks/${created.body.id}`,
      { assigneeId: null }
    );
    expect(patchNull.status).toBe(200);
    expect(patchNull.body.assigneeId).toBeNull();
    expect(patchNull.body.assignee).toBeNull();
    expect(patchNull.body.version).toBe(4);

    const getNull = await requestJson<TaskBody>(
      app,
      'GET',
      `/api/tasks/${created.body.id}`
    );
    expect(getNull.status).toBe(200);
    expect(getNull.body.assigneeId).toBeNull();
    expect(getNull.body.assignee).toBeNull();

    const rawAfter = await readRawTask(created.body.id);
    expect(rawAfter.assignee_id).toBeNull();
    expect(rawAfter.title).toBe('Assignment persistence task');
    expect(rawAfter.description).toBe('Must stay intact');
    expect(rawAfter.state_id).toBe(stateA.id);
    expect(rawAfter.due_date).toBe('2026-08-15');
    expect(rawAfter.version).toBe(4);

    await assertActiveTaskContiguity(integrationDataSource);
  });

  it('persists state A -> B transitions via PATCH and renumbers source without bumping neighbor version/updated_at', async () => {
    if (!app) throw new Error('Integration app not initialized');

    const first = await requestJson<TaskBody>(app, 'POST', '/api/tasks', {
      title: 'Move me via PATCH',
      stateId: stateA.id,
      priority: 'MEDIUM',
    });
    const neighbor = await requestJson<TaskBody>(app, 'POST', '/api/tasks', {
      title: 'Stay in state A',
      stateId: stateA.id,
      priority: 'LOW',
    });
    const existingInB = await requestJson<TaskBody>(app, 'POST', '/api/tasks', {
      title: 'Already in state B',
      stateId: stateB.id,
      priority: 'MEDIUM',
    });
    expect(first.status).toBe(201);
    expect(neighbor.status).toBe(201);
    expect(existingInB.status).toBe(201);

    const neighborBefore = await readRawTask(neighbor.body.id);

    const moved = await requestJson<TaskBody>(
      app,
      'PATCH',
      `/api/tasks/${first.body.id}`,
      { stateId: stateB.id }
    );
    expect(moved.status).toBe(200);
    expect(moved.body.stateId).toBe(stateB.id);
    expect(moved.body.state.id).toBe(stateB.id);
    expect(moved.body.position).toBe(existingInB.body.position + 1);
    expect(moved.body.version).toBe(2);

    const fetched = await requestJson<TaskBody>(
      app,
      'GET',
      `/api/tasks/${first.body.id}`
    );
    expect(fetched.status).toBe(200);
    expect(fetched.body.stateId).toBe(stateB.id);
    expect(fetched.body.state.id).toBe(stateB.id);

    const rawMoved = await readRawTask(first.body.id);
    expect(rawMoved.state_id).toBe(stateB.id);
    expect(rawMoved.position).toBe(existingInB.body.position + 1);
    expect(rawMoved.version).toBe(2);

    const neighborAfter = await readRawTask(neighbor.body.id);
    expect(neighborAfter.position).toBe(neighborBefore.position - 1);
    expect(neighborAfter.version).toBe(neighborBefore.version);
    expect(neighborAfter.updated_at.getTime()).toBe(
      neighborBefore.updated_at.getTime()
    );

    await assertActiveTaskContiguity(integrationDataSource);
  });

  it('preserves both { title } and { description } under overlapping READ COMMITTED partial PATCH transactions', async () => {
    const runningApp = app;
    if (!runningApp) throw new Error('Integration app not initialized');

    const created = await requestJson<TaskBody>(
      runningApp,
      'POST',
      '/api/tasks',
      {
        title: 'Original title',
        description: 'Original description',
        stateId: stateA.id,
        priority: 'MEDIUM',
        dueDate: '2026-09-01',
      }
    );
    expect(created.status).toBe(201);
    const taskId = created.body.id;

    let patchPromise: Promise<{ status: number; body: TaskBody }> | undefined;

    // Hold a row lock on the task while an HTTP PATCH { title } enters its
    // transaction and blocks on the row lock, then commit a disjoint
    // description update before releasing the lock. Targeted SQL UPDATE must
    // preserve both writes rather than clobbering description.
    await integrationDataSource.transaction(async manager => {
      const [{ pid }] = (await manager.query(
        'SELECT pg_backend_pid() AS pid'
      )) as Array<{ pid: number }>;
      await manager.query('SELECT id FROM tasks WHERE id = $1 FOR UPDATE', [
        taskId,
      ]);

      patchPromise = requestJson<TaskBody>(
        runningApp,
        'PATCH',
        `/api/tasks/${taskId}`,
        {
          title: 'Updated title',
        }
      );
      await waitForBlockedWaiter(integrationDataSource, pid);

      await manager.query(
        `UPDATE tasks
         SET description = $1,
             version = version + 1,
             updated_at = now()
         WHERE id = $2`,
        ['Concurrent description', taskId]
      );
    });

    if (!patchPromise) throw new Error('PATCH request was not started');
    const patchResult = await patchPromise;
    expect(patchResult.status).toBe(200);
    expect(patchResult.body.title).toBe('Updated title');
    expect(patchResult.body.description).toBe('Concurrent description');
    expect(patchResult.body.version).toBe(3);

    // Concurrent HTTP PATCH storm on four disjoint fields
    const [r1, r2, r3, r4] = await Promise.all([
      requestJson<TaskBody>(runningApp, 'PATCH', `/api/tasks/${taskId}`, {
        title: 'Concurrent title v2',
      }),
      requestJson<TaskBody>(runningApp, 'PATCH', `/api/tasks/${taskId}`, {
        description: 'Concurrent description v2',
      }),
      requestJson<TaskBody>(runningApp, 'PATCH', `/api/tasks/${taskId}`, {
        priority: 'CRITICAL',
      }),
      requestJson<TaskBody>(runningApp, 'PATCH', `/api/tasks/${taskId}`, {
        dueDate: null,
      }),
    ]);
    expect([r1.status, r2.status, r3.status, r4.status]).toEqual([
      200, 200, 200, 200,
    ]);

    const finalTask = await requestJson<TaskBody>(
      runningApp,
      'GET',
      `/api/tasks/${taskId}`
    );
    expect(finalTask.status).toBe(200);
    expect(finalTask.body.title).toBe('Concurrent title v2');
    expect(finalTask.body.description).toBe('Concurrent description v2');
    expect(finalTask.body.priority).toBe('CRITICAL');
    expect(finalTask.body.dueDate).toBeNull();
    expect(finalTask.body.version).toBe(7);

    const rawFinal = await readRawTask(taskId);
    expect(rawFinal.title).toBe('Concurrent title v2');
    expect(rawFinal.description).toBe('Concurrent description v2');
    expect(rawFinal.priority).toBe('CRITICAL');
    expect(rawFinal.due_date).toBeNull();
    expect(rawFinal.version).toBe(7);
  });

  it('preserves disjoint partial PATCH updates on workflow states and assignees without clobbering', async () => {
    const runningApp = app;
    if (!runningApp) throw new Error('Integration app not initialized');

    const createdState = await requestJson<WorkflowStateBody>(
      runningApp,
      'POST',
      '/api/states',
      { name: 'Review', color: '#3b82f6' }
    );
    expect(createdState.status).toBe(201);
    const stateId = createdState.body.id;

    let statePatchPromise:
      Promise<{ status: number; body: WorkflowStateBody }> | undefined;

    await integrationDataSource.transaction(async manager => {
      const [{ pid }] = (await manager.query(
        'SELECT pg_backend_pid() AS pid'
      )) as Array<{ pid: number }>;
      await manager.query(
        'SELECT id FROM workflow_states WHERE id = $1 FOR UPDATE',
        [stateId]
      );

      statePatchPromise = requestJson<WorkflowStateBody>(
        runningApp,
        'PATCH',
        `/api/states/${stateId}`,
        { name: 'Code Review' }
      );
      await waitForBlockedWaiter(integrationDataSource, pid);

      await manager.query(
        `UPDATE workflow_states
         SET color = $1,
             updated_at = now()
         WHERE id = $2`,
        ['#10b981', stateId]
      );
    });

    if (!statePatchPromise) {
      throw new Error('State PATCH request was not started');
    }
    const statePatched = await statePatchPromise;
    expect(statePatched.status).toBe(200);
    expect(statePatched.body.name).toBe('Code Review');
    expect(statePatched.body.color).toBe('#10b981');

    const [rawStateBeforeNoOp] = (await integrationDataSource.query(
      'SELECT id, name, color, position, updated_at FROM workflow_states WHERE id = $1',
      [stateId]
    )) as RawStateRow[];
    const stateNoOp = await requestJson<WorkflowStateBody>(
      runningApp,
      'PATCH',
      `/api/states/${stateId}`,
      { name: 'Code Review' }
    );
    expect(stateNoOp.status).toBe(200);
    const [rawStateAfterNoOp] = (await integrationDataSource.query(
      'SELECT id, name, color, position, updated_at FROM workflow_states WHERE id = $1',
      [stateId]
    )) as RawStateRow[];
    expect(rawStateAfterNoOp.updated_at.getTime()).toBe(
      rawStateBeforeNoOp.updated_at.getTime()
    );

    // Assignee partial PATCH overlap
    const createdAssignee = await requestJson<AssigneeBody>(
      runningApp,
      'POST',
      '/api/assignees',
      { name: 'Ada', avatarColor: '#6366f1' }
    );
    expect(createdAssignee.status).toBe(201);
    const assigneeId = createdAssignee.body.id;

    let assigneePatchPromise:
      Promise<{ status: number; body: AssigneeBody }> | undefined;

    await integrationDataSource.transaction(async manager => {
      const [{ pid }] = (await manager.query(
        'SELECT pg_backend_pid() AS pid'
      )) as Array<{ pid: number }>;
      await manager.query('SELECT id FROM assignees WHERE id = $1 FOR UPDATE', [
        assigneeId,
      ]);

      assigneePatchPromise = requestJson<AssigneeBody>(
        runningApp,
        'PATCH',
        `/api/assignees/${assigneeId}`,
        { name: 'Ada Lovelace' }
      );
      await waitForBlockedWaiter(integrationDataSource, pid);

      await manager.query(
        `UPDATE assignees
         SET avatar_color = $1,
             updated_at = now()
         WHERE id = $2`,
        ['#ec4899', assigneeId]
      );
    });

    if (!assigneePatchPromise) {
      throw new Error('Assignee PATCH request was not started');
    }
    const assigneePatched = await assigneePatchPromise;
    expect(assigneePatched.status).toBe(200);
    expect(assigneePatched.body.name).toBe('Ada Lovelace');
    expect(assigneePatched.body.avatarColor).toBe('#ec4899');

    const [rawAssigneeBeforeNoOp] = (await integrationDataSource.query(
      'SELECT id, name, avatar_color, updated_at FROM assignees WHERE id = $1',
      [assigneeId]
    )) as RawAssigneeRow[];
    const assigneeNoOp = await requestJson<AssigneeBody>(
      runningApp,
      'PATCH',
      `/api/assignees/${assigneeId}`,
      { name: 'Ada Lovelace' }
    );
    expect(assigneeNoOp.status).toBe(200);
    const [rawAssigneeAfterNoOp] = (await integrationDataSource.query(
      'SELECT id, name, avatar_color, updated_at FROM assignees WHERE id = $1',
      [assigneeId]
    )) as RawAssigneeRow[];
    expect(rawAssigneeAfterNoOp.updated_at.getTime()).toBe(
      rawAssigneeBeforeNoOp.updated_at.getTime()
    );
  });

  it('archives and restores with targeted SQL without clobbering concurrent content edits', async () => {
    const runningApp = app;
    if (!runningApp) throw new Error('Integration app not initialized');

    const created = await requestJson<TaskBody>(
      runningApp,
      'POST',
      '/api/tasks',
      {
        title: 'Before archive',
        description: 'Initial body',
        stateId: stateA.id,
        priority: 'MEDIUM',
      }
    );
    expect(created.status).toBe(201);
    const taskId = created.body.id;

    let archivePromise: Promise<{ status: number; body: TaskBody }> | undefined;
    await integrationDataSource.transaction(async manager => {
      const [{ pid }] = (await manager.query(
        'SELECT pg_backend_pid() AS pid'
      )) as Array<{ pid: number }>;
      await manager.query('SELECT id FROM tasks WHERE id = $1 FOR UPDATE', [
        taskId,
      ]);

      archivePromise = requestJson<TaskBody>(
        runningApp,
        'POST',
        `/api/tasks/${taskId}/archive`
      );
      await waitForBlockedWaiter(integrationDataSource, pid);

      await manager.query(
        `UPDATE tasks
         SET title = $1,
             version = version + 1,
             updated_at = now()
         WHERE id = $2`,
        ['Edited before archive', taskId]
      );
    });

    if (!archivePromise) throw new Error('Archive request was not started');
    const archived = await archivePromise;
    expect(archived.status).toBe(201);
    expect(archived.body.archivedAt).not.toBeNull();
    expect(archived.body.title).toBe('Edited before archive');
    await assertActiveTaskContiguity(integrationDataSource);

    let restorePromise: Promise<{ status: number; body: TaskBody }> | undefined;
    await integrationDataSource.transaction(async manager => {
      const [{ pid }] = (await manager.query(
        'SELECT pg_backend_pid() AS pid'
      )) as Array<{ pid: number }>;
      await manager.query('SELECT id FROM tasks WHERE id = $1 FOR UPDATE', [
        taskId,
      ]);

      restorePromise = requestJson<TaskBody>(
        runningApp,
        'POST',
        `/api/tasks/${taskId}/restore`
      );
      await waitForBlockedWaiter(integrationDataSource, pid);

      await manager.query(
        `UPDATE tasks
         SET description = $1,
             version = version + 1,
             updated_at = now()
         WHERE id = $2`,
        ['Edited while archived', taskId]
      );
    });

    if (!restorePromise) throw new Error('Restore request was not started');
    const restored = await restorePromise;
    expect(restored.status).toBe(201);
    expect(restored.body.archivedAt).toBeNull();
    expect(restored.body.title).toBe('Edited before archive');
    expect(restored.body.description).toBe('Edited while archived');

    const rawRestored = await readRawTask(taskId);
    expect(rawRestored.archived_at).toBeNull();
    expect(rawRestored.title).toBe('Edited before archive');
    expect(rawRestored.description).toBe('Edited while archived');
    await assertActiveTaskContiguity(integrationDataSource);
  });

  it('keeps version and updated_at untouched on no-op task PATCH and rejects invalid relations with 400', async () => {
    if (!app) throw new Error('Integration app not initialized');

    const created = await requestJson<TaskBody>(app, 'POST', '/api/tasks', {
      title: 'Stable task',
      description: 'Same description',
      stateId: stateA.id,
      priority: 'LOW',
      dueDate: '2026-10-10',
    });
    expect(created.status).toBe(201);
    const taskId = created.body.id;

    const beforeNoOp = await readRawTask(taskId);
    const noOp = await requestJson<TaskBody>(
      app,
      'PATCH',
      `/api/tasks/${taskId}`,
      {
        title: 'Stable task',
        description: 'Same description',
        stateId: stateA.id,
        assigneeId: null,
        priority: 'LOW',
        dueDate: '2026-10-10',
      }
    );
    expect(noOp.status).toBe(200);
    expect(noOp.body.version).toBe(beforeNoOp.version);

    const afterNoOp = await readRawTask(taskId);
    expect(afterNoOp.version).toBe(beforeNoOp.version);
    expect(afterNoOp.updated_at.getTime()).toBe(
      beforeNoOp.updated_at.getTime()
    );

    const badAssignee = await requestJson(
      app,
      'PATCH',
      `/api/tasks/${taskId}`,
      {
        assigneeId: '99999999-9999-4999-8999-999999999999',
      }
    );
    expect(badAssignee.status).toBe(400);

    const badState = await requestJson(app, 'PATCH', `/api/tasks/${taskId}`, {
      stateId: '88888888-8888-4888-8888-888888888888',
    });
    expect(badState.status).toBe(400);

    const afterErrors = await readRawTask(taskId);
    expect(afterErrors.version).toBe(beforeNoOp.version);
    expect(afterErrors.state_id).toBe(stateA.id);
    expect(afterErrors.assignee_id).toBeNull();
  });

  it('returns 200 (never 404) when a concurrent DELETE queues behind assignee, state, or task PATCH', async () => {
    const runningApp = app;
    if (!runningApp) throw new Error('Integration app not initialized');

    // 1. Assignee PATCH (rename) + queued concurrent DELETE
    const assignee = await requestJson<AssigneeBody>(
      runningApp,
      'POST',
      '/api/assignees',
      { name: 'Race Target', avatarColor: '#6366f1' }
    );
    expect(assignee.status).toBe(201);

    let assigneePatch:
      Promise<{ status: number; body: AssigneeBody }> | undefined;
    let assigneeDelete: Promise<{ status: number; body: unknown }> | undefined;

    await integrationDataSource.transaction(async manager => {
      const [{ pid }] = (await manager.query(
        'SELECT pg_backend_pid() AS pid'
      )) as Array<{ pid: number }>;
      await manager.query('SELECT id FROM assignees WHERE id = $1 FOR UPDATE', [
        assignee.body.id,
      ]);

      assigneePatch = requestJson<AssigneeBody>(
        runningApp,
        'PATCH',
        `/api/assignees/${assignee.body.id}`,
        { name: 'Renamed Before Delete' }
      );
      await waitForBlockedWaiter(integrationDataSource, pid, 1);

      assigneeDelete = requestJson(
        runningApp,
        'DELETE',
        `/api/assignees/${assignee.body.id}`
      );
      await waitForBlockedWaiter(integrationDataSource, pid, 2);
    });

    if (!assigneePatch || !assigneeDelete) {
      throw new Error('Assignee concurrent requests were not started');
    }
    const [assigneePatchRes, assigneeDeleteRes] = await Promise.all([
      assigneePatch,
      assigneeDelete,
    ]);
    expect(assigneePatchRes.status).toBe(200);
    expect(assigneePatchRes.body.name).toBe('Renamed Before Delete');
    expect(assigneeDeleteRes.status).toBe(204);

    // 2. Empty assignee PATCH ({}) + queued concurrent DELETE
    const emptyTarget = await requestJson<AssigneeBody>(
      runningApp,
      'POST',
      '/api/assignees',
      { name: 'Empty Patch Target', avatarColor: '#0ea5e9' }
    );
    expect(emptyTarget.status).toBe(201);

    let emptyAssigneePatch:
      Promise<{ status: number; body: AssigneeBody }> | undefined;
    let emptyAssigneeDelete:
      Promise<{ status: number; body: unknown }> | undefined;

    await integrationDataSource.transaction(async manager => {
      const [{ pid }] = (await manager.query(
        'SELECT pg_backend_pid() AS pid'
      )) as Array<{ pid: number }>;
      await manager.query('SELECT id FROM assignees WHERE id = $1 FOR UPDATE', [
        emptyTarget.body.id,
      ]);

      emptyAssigneePatch = requestJson<AssigneeBody>(
        runningApp,
        'PATCH',
        `/api/assignees/${emptyTarget.body.id}`,
        {}
      );
      await waitForBlockedWaiter(integrationDataSource, pid, 1);

      emptyAssigneeDelete = requestJson(
        runningApp,
        'DELETE',
        `/api/assignees/${emptyTarget.body.id}`
      );
      await waitForBlockedWaiter(integrationDataSource, pid, 2);
    });

    if (!emptyAssigneePatch || !emptyAssigneeDelete) {
      throw new Error('Empty assignee concurrent requests were not started');
    }
    const [emptyPatchRes, emptyDeleteRes] = await Promise.all([
      emptyAssigneePatch,
      emptyAssigneeDelete,
    ]);
    expect(emptyPatchRes.status).toBe(200);
    expect(emptyPatchRes.body.name).toBe('Empty Patch Target');
    expect(emptyDeleteRes.status).toBe(204);

    // 3. State PATCH + queued concurrent DELETE
    const ephemeralState = await requestJson<WorkflowStateBody>(
      runningApp,
      'POST',
      '/api/states',
      { name: 'Ephemeral Column', color: '#f97316' }
    );
    expect(ephemeralState.status).toBe(201);

    let statePatch:
      Promise<{ status: number; body: WorkflowStateBody }> | undefined;
    let stateDelete: Promise<{ status: number; body: unknown }> | undefined;

    await integrationDataSource.transaction(async manager => {
      const [{ pid }] = (await manager.query(
        'SELECT pg_backend_pid() AS pid'
      )) as Array<{ pid: number }>;
      await manager.query(
        'SELECT id FROM workflow_states WHERE id = $1 FOR UPDATE',
        [ephemeralState.body.id]
      );

      statePatch = requestJson<WorkflowStateBody>(
        runningApp,
        'PATCH',
        `/api/states/${ephemeralState.body.id}`,
        { name: 'Renamed Ephemeral Column' }
      );
      await waitForBlockedWaiter(integrationDataSource, pid, 1);

      stateDelete = requestJson(
        runningApp,
        'DELETE',
        `/api/states/${ephemeralState.body.id}`,
        {}
      );
      await waitForBlockedWaiter(integrationDataSource, pid, 2);
    });

    if (!statePatch || !stateDelete) {
      throw new Error('State concurrent requests were not started');
    }
    const [statePatchRes, stateDeleteRes] = await Promise.all([
      statePatch,
      stateDelete,
    ]);
    expect(statePatchRes.status).toBe(200);
    expect(statePatchRes.body.name).toBe('Renamed Ephemeral Column');
    expect(stateDeleteRes.status).toBe(204);

    // 4. Task PATCH + queued concurrent DELETE
    const ephemeralTask = await requestJson<TaskBody>(
      runningApp,
      'POST',
      '/api/tasks',
      {
        title: 'Ephemeral Task',
        stateId: stateA.id,
        priority: 'LOW',
      }
    );
    expect(ephemeralTask.status).toBe(201);

    let taskPatch: Promise<{ status: number; body: TaskBody }> | undefined;
    let taskDelete: Promise<{ status: number; body: unknown }> | undefined;

    await integrationDataSource.transaction(async manager => {
      const [{ pid }] = (await manager.query(
        'SELECT pg_backend_pid() AS pid'
      )) as Array<{ pid: number }>;
      await manager.query(
        'SELECT id FROM workflow_states WHERE id = $1 FOR UPDATE',
        [stateA.id]
      );

      taskPatch = requestJson<TaskBody>(
        runningApp,
        'PATCH',
        `/api/tasks/${ephemeralTask.body.id}`,
        { title: 'Renamed Before Task Delete' }
      );
      await waitForBlockedWaiter(integrationDataSource, pid, 1);

      taskDelete = requestJson(
        runningApp,
        'DELETE',
        `/api/tasks/${ephemeralTask.body.id}`
      );
      await waitForBlockedWaiter(integrationDataSource, pid, 2);
    });

    if (!taskPatch || !taskDelete) {
      throw new Error('Task concurrent requests were not started');
    }
    const [taskPatchRes, taskDeleteRes] = await Promise.all([
      taskPatch,
      taskDelete,
    ]);
    expect(taskPatchRes.status).toBe(200);
    expect(taskPatchRes.body.title).toBe('Renamed Before Task Delete');
    expect(taskDeleteRes.status).toBe(204);

    await assertActiveTaskContiguity(integrationDataSource);
  });

  it('enforces expectedVersion on PATCH, returns latest currentTask on 409, and ignores neighbor drags (BL-36)', async () => {
    if (!app) throw new Error('Integration app not initialized');

    const created = await requestJson<TaskBody>(app, 'POST', '/api/tasks', {
      title: 'Optimistic Task',
      description: 'Initial description',
      stateId: stateA.id,
      priority: 'MEDIUM',
    });
    const neighbor = await requestJson<TaskBody>(app, 'POST', '/api/tasks', {
      title: 'Neighbor Task',
      stateId: stateA.id,
      priority: 'LOW',
    });
    expect(created.status).toBe(201);
    expect(neighbor.status).toBe(201);
    expect(created.body.version).toBe(1);

    // Invalid expectedVersion values are rejected with 400
    for (const invalid of [0, -2, null, '1']) {
      const badRes = await requestJson(
        app,
        'PATCH',
        `/api/tasks/${created.body.id}`,
        { title: 'Bad version', expectedVersion: invalid }
      );
      expect(badRes.status).toBe(400);
    }

    // Dragging a neighbor card in the same column does not bump created task version
    const neighborMove = await requestJson<TaskBody>(
      app,
      'PATCH',
      `/api/tasks/${neighbor.body.id}/move`,
      { stateId: stateA.id, targetIndex: 0 }
    );
    expect(neighborMove.status).toBe(200);

    // Session A edits title with expectedVersion: 1 -> succeeds (version becomes 2)
    const sessionA = await requestJson<TaskBody>(
      app,
      'PATCH',
      `/api/tasks/${created.body.id}`,
      { title: 'Session A Title', expectedVersion: 1 }
    );
    expect(sessionA.status).toBe(200);
    expect(sessionA.body.title).toBe('Session A Title');
    expect(sessionA.body.version).toBe(2);

    // Session B tries to save description + stateId with stale expectedVersion: 1 -> 409 with latest currentTask
    const sessionBConflict = await requestJson<{
      statusCode: number;
      message: string;
      currentTask?: TaskBody;
    }>(app, 'PATCH', `/api/tasks/${created.body.id}`, {
      description: 'Session B Description',
      stateId: stateB.id,
      expectedVersion: 1,
    });
    expect(sessionBConflict.status).toBe(409);
    expect(sessionBConflict.body.currentTask).toBeDefined();
    expect(sessionBConflict.body.currentTask?.id).toBe(created.body.id);
    expect(sessionBConflict.body.currentTask?.title).toBe('Session A Title');
    expect(sessionBConflict.body.currentTask?.description).toBe(
      'Initial description'
    );
    expect(sessionBConflict.body.currentTask?.stateId).toBe(stateA.id);
    expect(sessionBConflict.body.currentTask?.version).toBe(2);

    // Confirm DB state was not clobbered or moved to stateB
    const rawAfterConflict = await readRawTask(created.body.id);
    expect(rawAfterConflict.title).toBe('Session A Title');
    expect(rawAfterConflict.description).toBe('Initial description');
    expect(rawAfterConflict.state_id).toBe(stateA.id);
    expect(rawAfterConflict.version).toBe(2);

    // Session B rebases on version 2 and sends only its dirty field -> succeeds and preserves Session A's title
    const sessionBRetry = await requestJson<TaskBody>(
      app,
      'PATCH',
      `/api/tasks/${created.body.id}`,
      { description: 'Session B Description', expectedVersion: 2 }
    );
    expect(sessionBRetry.status).toBe(200);
    expect(sessionBRetry.body.title).toBe('Session A Title');
    expect(sessionBRetry.body.description).toBe('Session B Description');
    expect(sessionBRetry.body.version).toBe(3);

    await assertActiveTaskContiguity(integrationDataSource);
  });
});
