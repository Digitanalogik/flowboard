import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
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

const SEEDED_NAMES = ['ToDo', 'In Progress', 'Testing', 'Done'];

interface RawStateRow {
  id: string;
  name: string;
  color: string;
  position: number;
  is_completion_state: boolean;
  updated_at: Date;
}

describe('States endpoints (BL-37 HTTP resource matrix)', () => {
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

  it('GET /api/states returns the seeded states ordered by position', async () => {
    const states = await listStates();
    expect(states).toHaveLength(4);
    expect(states.map(state => state.name)).toEqual(SEEDED_NAMES);
    expect(states.map(state => state.position)).toEqual([0, 1, 2, 3]);
    expect(states[3].isCompletionState).toBe(true);
    expect(states.slice(0, 3).every(state => !state.isCompletionState)).toBe(
      true
    );
    expect(
      states.every(
        state =>
          typeof state.id === 'string' &&
          typeof state.color === 'string' &&
          typeof state.createdAt === 'string' &&
          typeof state.updatedAt === 'string'
      )
    ).toBe(true);
  });

  it('POST /api/states trims the name and appends at the next position', async () => {
    const before = await listStates();
    const name = uniqueName('Review');
    const response = await requestJson<StateBody>(app, 'POST', '/api/states', {
      name: `  ${name}  `,
      color: '#f97316',
    });
    expect(response.status).toBe(201);
    expect(response.body.name).toBe(name);
    expect(response.body.color).toBe('#f97316');
    expect(response.body.position).toBe(before.length);
    expect(response.body.isCompletionState).toBe(false);
    const after = await listStates();
    expect(after.map(state => state.id)).toContain(response.body.id);
  });

  it('POST /api/states rejects case-insensitive duplicate names with 409', async () => {
    const lower = await requestJson<ApiErrorBody>(app, 'POST', '/api/states', {
      name: 'todo',
      color: '#111111',
    });
    expect(lower.status).toBe(409);
    expect(lower.body.message).toBe(
      'A workflow state with this name already exists'
    );
    const upper = await requestJson<ApiErrorBody>(app, 'POST', '/api/states', {
      name: 'IN PROGRESS',
      color: '#111111',
    });
    expect(upper.status).toBe(409);
    expect(upper.body.message).toBe(
      'A workflow state with this name already exists'
    );
  });

  it('POST /api/states rejects malformed payloads with 400', async () => {
    const cases: Array<{ payload: unknown; contains?: string }> = [
      { payload: { name: uniqueName('NoColor') } },
      { payload: { name: uniqueName('BadColor'), color: '#zzzzzz' } },
      { payload: { name: '   ', color: '#123456' } },
      { payload: { name: 'x'.repeat(101), color: '#123456' } },
      {
        payload: {
          name: uniqueName('Extra'),
          color: '#123456',
          extra: true,
        },
        contains: 'extra',
      },
      {
        payload: {
          name: uniqueName('BadFlag'),
          color: '#123456',
          isCompletionState: 'yes',
        },
      },
    ];
    for (const testCase of cases) {
      const response = await requestJson<ApiErrorBody>(
        app,
        'POST',
        '/api/states',
        testCase.payload
      );
      expect(response.status).toBe(400);
      expect(response.body.statusCode).toBe(400);
      if (testCase.contains) {
        expect(JSON.stringify(response.body.message)).toContain(
          testCase.contains
        );
      }
    }
  });

  it('PATCH /api/states/reorder applies a full permutation and renumbers positions', async () => {
    const before = await listStates();
    const reversed = [...before].reverse().map(state => state.id);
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
    expect((await listStates()).map(state => state.id)).toEqual(reversed);
  });

  it('PATCH /api/states/reorder rejects partial, duplicated, and malformed permutations with 400', async () => {
    const ids = (await listStates()).map(state => state.id);
    const cases: unknown[] = [
      { stateIds: [] },
      { stateIds: [ids[0], ids[0]] },
      { stateIds: ids.slice(1) },
      { stateIds: [...ids, randomUUID()] },
      { stateIds: ['not-a-uuid'] },
      {},
    ];
    for (const payload of cases) {
      const response = await requestJson<ApiErrorBody>(
        app,
        'PATCH',
        '/api/states/reorder',
        payload
      );
      expect(response.status).toBe(400);
    }
  });

  it('PATCH /api/states/:id updates name and color', async () => {
    const state = await seedState(app, {
      name: uniqueName('Patch'),
      color: '#111111',
    });
    const renamed = await requestJson<StateBody>(
      app,
      'PATCH',
      `/api/states/${state.id}`,
      { name: uniqueName('Renamed'), color: '#222222' }
    );
    expect(renamed.status).toBe(200);
    expect(renamed.body.color).toBe('#222222');
    const conflict = await requestJson<ApiErrorBody>(
      app,
      'PATCH',
      `/api/states/${state.id}`,
      { name: 'todo' }
    );
    expect(conflict.status).toBe(409);
    const noop = await requestJson<StateBody>(
      app,
      'PATCH',
      `/api/states/${state.id}`,
      {}
    );
    expect(noop.status).toBe(200);
    expect(noop.body.updatedAt).toBe(renamed.body.updatedAt);
  });

  it('PATCH /api/states/:id validates identifiers and payloads', async () => {
    const missing = await requestJson<ApiErrorBody>(
      app,
      'PATCH',
      `/api/states/${randomUUID()}`,
      { name: 'Ghost' }
    );
    expect(missing.status).toBe(404);
    expect(missing.body.message).toBe('Workflow state not found');
    const malformed = await requestJson<ApiErrorBody>(
      app,
      'PATCH',
      '/api/states/not-a-uuid',
      { name: 'Ghost' }
    );
    expect(malformed.status).toBe(400);
    const state = await seedState(app, {
      name: uniqueName('UnknownField'),
      color: '#111111',
    });
    const unknownField = await requestJson<ApiErrorBody>(
      app,
      'PATCH',
      `/api/states/${state.id}`,
      { name: 'x', nope: 1 }
    );
    expect(unknownField.status).toBe(400);
    expect(JSON.stringify(unknownField.body.message)).toContain('nope');
  });

  it('PATCH /api/states/:id rejects explicit null name and color with 400 and leaves the row unchanged (BL-30 / AUD-25)', async () => {
    const state = await seedState(app, {
      name: uniqueName('NullGuard'),
      color: '#123456',
    });
    const before = await harness.query<RawStateRow>(
      'SELECT id, name, color, position, is_completion_state, updated_at FROM workflow_states WHERE id = $1',
      [state.id]
    );
    expect(before).toHaveLength(1);

    for (const payload of [
      { name: null },
      { color: null },
      { isCompletionState: null },
    ]) {
      const response = await requestJson<ApiErrorBody>(
        app,
        'PATCH',
        `/api/states/${state.id}`,
        payload
      );
      expect(response.status).toBe(400);
      expect(response.body.statusCode).toBe(400);
      const after = await harness.query<RawStateRow>(
        'SELECT id, name, color, position, is_completion_state, updated_at FROM workflow_states WHERE id = $1',
        [state.id]
      );
      expect(after).toEqual(before);
    }
  });

  it('DELETE /api/states/:id removes an empty state and renumbers the remainder', async () => {
    const keep = await seedState(app, {
      name: uniqueName('Keep'),
      color: '#111111',
    });
    const drop = await seedState(app, {
      name: uniqueName('Drop'),
      color: '#222222',
    });
    const response = await requestJson<void>(
      app,
      'DELETE',
      `/api/states/${drop.id}`,
      {}
    );
    expect(response.status).toBe(204);
    const after = await listStates();
    expect(after.map(state => state.id)).not.toContain(drop.id);
    expect(after.map(state => state.id)).toContain(keep.id);
    expect(after.map(state => state.position)).toEqual(
      after.map((_, index) => index)
    );
  });

  it('DELETE /api/states/:id refuses active tasks without a destination with 409', async () => {
    const state = await seedState(app, {
      name: uniqueName('Busy'),
      color: '#111111',
    });
    await seedTask(app, {
      title: uniqueName('Task'),
      stateId: state.id,
      priority: 'HIGH',
    });
    const response = await requestJson<ApiErrorBody>(
      app,
      'DELETE',
      `/api/states/${state.id}`,
      {}
    );
    expect(response.status).toBe(409);
    expect(response.body.message).toBe(
      'This state contains active tasks; a destination state is required'
    );
  });

  it('DELETE /api/states/:id migrates active tasks to the destination', async () => {
    const source = await seedState(app, {
      name: uniqueName('Source'),
      color: '#111111',
    });
    const destination = await seedState(app, {
      name: uniqueName('Destination'),
      color: '#222222',
    });
    const anchor = await seedTask(app, {
      title: uniqueName('Anchor'),
      stateId: destination.id,
      priority: 'MEDIUM',
    });
    const movedA = await seedTask(app, {
      title: uniqueName('MovedA'),
      stateId: source.id,
      priority: 'LOW',
    });
    const movedB = await seedTask(app, {
      title: uniqueName('MovedB'),
      stateId: source.id,
      priority: 'HIGH',
    });
    const response = await requestJson<void>(
      app,
      'DELETE',
      `/api/states/${source.id}`,
      { moveTasksToStateId: destination.id }
    );
    expect(response.status).toBe(204);
    const tasks = await requestJson<TaskBody[]>(app, 'GET', '/api/tasks');
    const byId = new Map(tasks.body.map(task => [task.id, task]));
    expect(byId.get(movedA.id)?.stateId).toBe(destination.id);
    expect(byId.get(movedA.id)?.position).toBe(1);
    expect(byId.get(movedB.id)?.position).toBe(2);
    expect(byId.get(movedA.id)?.version).toBe(2);
    expect(byId.get(anchor.id)?.position).toBe(0);
    expect(byId.get(anchor.id)?.version).toBe(1);
    const states = await listStates();
    expect(states.map(state => state.position)).toEqual(
      states.map((_, index) => index)
    );
  });

  it('DELETE /api/states/:id migrates archived-only tasks without a destination', async () => {
    const source = await seedState(app, {
      name: uniqueName('ArchSrc'),
      color: '#111111',
    });
    const task = await seedTask(app, {
      title: uniqueName('Archived'),
      stateId: source.id,
      priority: 'MEDIUM',
    });
    const archived = await requestJson<TaskBody>(
      app,
      'POST',
      `/api/tasks/${task.id}/archive`
    );
    expect(archived.status).toBe(200);
    const states = await listStates();
    const expectedDestination = states.find(
      state => state.id !== source.id
    )?.id;
    const response = await requestJson<void>(
      app,
      'DELETE',
      `/api/states/${source.id}`,
      {}
    );
    expect(response.status).toBe(204);
    const archivedTasks = await requestJson<TaskBody[]>(
      app,
      'GET',
      '/api/tasks?archived=true'
    );
    expect(archivedTasks.body.find(row => row.id === task.id)?.stateId).toBe(
      expectedDestination
    );
  });

  it('DELETE /api/states/:id migrates mixed active and archived tasks to the destination', async () => {
    const source = await seedState(app, {
      name: uniqueName('MixedSrc'),
      color: '#111111',
    });
    const destination = await seedState(app, {
      name: uniqueName('MixedDest'),
      color: '#222222',
    });
    await seedTask(app, {
      title: uniqueName('Anchor'),
      stateId: destination.id,
      priority: 'MEDIUM',
    });
    const active = await seedTask(app, {
      title: uniqueName('Active'),
      stateId: source.id,
      priority: 'HIGH',
    });
    const archivedTask = await seedTask(app, {
      title: uniqueName('Archived'),
      stateId: source.id,
      priority: 'LOW',
    });
    const archived = await requestJson<TaskBody>(
      app,
      'POST',
      `/api/tasks/${archivedTask.id}/archive`
    );
    expect(archived.status).toBe(200);
    const response = await requestJson<void>(
      app,
      'DELETE',
      `/api/states/${source.id}`,
      { moveTasksToStateId: destination.id }
    );
    expect(response.status).toBe(204);
    const activeList = await requestJson<TaskBody[]>(app, 'GET', '/api/tasks');
    expect(activeList.body.find(row => row.id === active.id)?.stateId).toBe(
      destination.id
    );
    expect(activeList.body.find(row => row.id === active.id)?.position).toBe(1);
    const archivedList = await requestJson<TaskBody[]>(
      app,
      'GET',
      '/api/tasks?archived=true'
    );
    expect(
      archivedList.body.find(row => row.id === archivedTask.id)?.stateId
    ).toBe(destination.id);
    const rows = await harness.query<{ version: number }>(
      'SELECT version FROM tasks WHERE id IN ($1, $2)',
      [active.id, archivedTask.id]
    );
    expect(rows.map(row => row.version)).toEqual([2, 3]);
  });

  it('DELETE /api/states/:id validates the destination and payload', async () => {
    const source = await seedState(app, {
      name: uniqueName('DestValidate'),
      color: '#111111',
    });
    await seedTask(app, {
      title: uniqueName('Task'),
      stateId: source.id,
      priority: 'MEDIUM',
    });
    const same = await requestJson<ApiErrorBody>(
      app,
      'DELETE',
      `/api/states/${source.id}`,
      { moveTasksToStateId: source.id }
    );
    expect(same.status).toBe(400);
    expect(same.body.message).toBe('Destination state must differ from source');
    const ghost = await requestJson<ApiErrorBody>(
      app,
      'DELETE',
      `/api/states/${source.id}`,
      { moveTasksToStateId: randomUUID() }
    );
    expect(ghost.status).toBe(400);
    expect(ghost.body.message).toBe(
      'Destination workflow state does not exist'
    );
    const malformedDest = await requestJson<ApiErrorBody>(
      app,
      'DELETE',
      `/api/states/${source.id}`,
      { moveTasksToStateId: 'nope' }
    );
    expect(malformedDest.status).toBe(400);
    const unknownField = await requestJson<ApiErrorBody>(
      app,
      'DELETE',
      `/api/states/${source.id}`,
      { extra: true }
    );
    expect(unknownField.status).toBe(400);
    expect(JSON.stringify(unknownField.body.message)).toContain('extra');
    const malformedId = await requestJson<ApiErrorBody>(
      app,
      'DELETE',
      '/api/states/not-a-uuid',
      {}
    );
    expect(malformedId.status).toBe(400);
  });

  it('failed deletion rolls back without moving tasks (concurrency lives in BL-07/BL-29)', async () => {
    const source = await seedState(app, {
      name: uniqueName('Atomic'),
      color: '#111111',
    });
    const task = await seedTask(app, {
      title: uniqueName('AtomicTask'),
      stateId: source.id,
      priority: 'MEDIUM',
    });
    const response = await requestJson<ApiErrorBody>(
      app,
      'DELETE',
      `/api/states/${source.id}`,
      { moveTasksToStateId: randomUUID() }
    );
    expect(response.status).toBe(400);
    const rows = await harness.query<{ state_id: string; version: number }>(
      'SELECT state_id, version FROM tasks WHERE id = $1',
      [task.id]
    );
    expect(rows[0].state_id).toBe(source.id);
    expect(rows[0].version).toBe(1);
  });

  it('DELETE /api/states/:id migrates active tasks from the query fallback bodylessly (BL-23)', async () => {
    const source = await seedState(app, {
      name: uniqueName('QuerySource'),
      color: '#111111',
    });
    const destination = await seedState(app, {
      name: uniqueName('QueryDestination'),
      color: '#222222',
    });
    const anchor = await seedTask(app, {
      title: uniqueName('QueryAnchor'),
      stateId: destination.id,
      priority: 'MEDIUM',
    });
    const movedA = await seedTask(app, {
      title: uniqueName('QueryMovedA'),
      stateId: source.id,
      priority: 'LOW',
    });
    const movedB = await seedTask(app, {
      title: uniqueName('QueryMovedB'),
      stateId: source.id,
      priority: 'HIGH',
    });
    const response = await requestJson<void>(
      app,
      'DELETE',
      `/api/states/${source.id}?moveTasksToStateId=${destination.id}`
    );
    expect(response.status).toBe(204);
    const tasks = await requestJson<TaskBody[]>(app, 'GET', '/api/tasks');
    const byId = new Map(tasks.body.map(task => [task.id, task]));
    expect(byId.get(movedA.id)?.stateId).toBe(destination.id);
    expect(byId.get(movedA.id)?.position).toBe(1);
    expect(byId.get(movedB.id)?.position).toBe(2);
    expect(byId.get(movedA.id)?.version).toBe(2);
    expect(byId.get(movedB.id)?.version).toBe(2);
    expect(byId.get(anchor.id)?.position).toBe(0);
    expect(byId.get(anchor.id)?.version).toBe(1);
    const states = await listStates();
    expect(states.map(state => state.id)).not.toContain(source.id);
    expect(states.map(state => state.position)).toEqual(
      states.map((_, index) => index)
    );
  });

  it('DELETE /api/states/:id still deletes an empty state bodyless without a query parameter (BL-23)', async () => {
    const drop = await seedState(app, {
      name: uniqueName('QueryDrop'),
      color: '#111111',
    });
    const response = await requestJson<void>(
      app,
      'DELETE',
      `/api/states/${drop.id}`
    );
    expect(response.status).toBe(204);
    const after = await listStates();
    expect(after.map(state => state.id)).not.toContain(drop.id);
  });

  it('DELETE /api/states/:id keeps the body-only moveTasksToStateId behavior (BL-23)', async () => {
    const source = await seedState(app, {
      name: uniqueName('BodySource'),
      color: '#111111',
    });
    const destination = await seedState(app, {
      name: uniqueName('BodyDestination'),
      color: '#222222',
    });
    const task = await seedTask(app, {
      title: uniqueName('BodyTask'),
      stateId: source.id,
      priority: 'MEDIUM',
    });
    const response = await requestJson<void>(
      app,
      'DELETE',
      `/api/states/${source.id}`,
      { moveTasksToStateId: destination.id }
    );
    expect(response.status).toBe(204);
    const tasks = await requestJson<TaskBody[]>(app, 'GET', '/api/tasks');
    expect(tasks.body.find(row => row.id === task.id)?.stateId).toBe(
      destination.id
    );
    expect(tasks.body.find(row => row.id === task.id)?.version).toBe(2);
  });

  it('DELETE /api/states/:id accepts identical query and body destinations and migrates once (BL-23)', async () => {
    const source = await seedState(app, {
      name: uniqueName('BothSource'),
      color: '#111111',
    });
    const destination = await seedState(app, {
      name: uniqueName('BothDestination'),
      color: '#222222',
    });
    const task = await seedTask(app, {
      title: uniqueName('BothTask'),
      stateId: source.id,
      priority: 'MEDIUM',
    });
    const response = await requestJson<void>(
      app,
      'DELETE',
      `/api/states/${source.id}?moveTasksToStateId=${destination.id}`,
      { moveTasksToStateId: destination.id }
    );
    expect(response.status).toBe(204);
    const rows = await harness.query<{ state_id: string; version: number }>(
      'SELECT state_id, version FROM tasks WHERE id = $1',
      [task.id]
    );
    expect(rows[0].state_id).toBe(destination.id);
    expect(rows[0].version).toBe(2);
  });

  it('DELETE /api/states/:id treats an explicit null body destination as omitted (BL-23 regression)', async () => {
    const source = await seedState(app, {
      name: uniqueName('NullBodySource'),
      color: '#111111',
    });
    const destination = await seedState(app, {
      name: uniqueName('NullBodyDestination'),
      color: '#222222',
    });
    const task = await seedTask(app, {
      title: uniqueName('NullBodyTask'),
      stateId: source.id,
      priority: 'MEDIUM',
    });
    const response = await requestJson<void>(
      app,
      'DELETE',
      `/api/states/${source.id}?moveTasksToStateId=${destination.id}`,
      { moveTasksToStateId: null }
    );
    expect(response.status).toBe(204);
    const rows = await harness.query<{ state_id: string; version: number }>(
      'SELECT state_id, version FROM tasks WHERE id = $1',
      [task.id]
    );
    expect(rows[0].state_id).toBe(destination.id);
    expect(rows[0].version).toBe(2);
  });

  it('DELETE /api/states/:id rejects conflicting query and body destinations with 400 (BL-23)', async () => {
    const source = await seedState(app, {
      name: uniqueName('ConflictSource'),
      color: '#111111',
    });
    const bodyDestination = await seedState(app, {
      name: uniqueName('ConflictBodyDest'),
      color: '#222222',
    });
    const queryDestination = await seedState(app, {
      name: uniqueName('ConflictQueryDest'),
      color: '#333333',
    });
    const task = await seedTask(app, {
      title: uniqueName('ConflictTask'),
      stateId: source.id,
      priority: 'MEDIUM',
    });
    const response = await requestJson<ApiErrorBody>(
      app,
      'DELETE',
      `/api/states/${source.id}?moveTasksToStateId=${queryDestination.id}`,
      { moveTasksToStateId: bodyDestination.id }
    );
    expect(response.status).toBe(400);
    expect(response.body.message).toBe(
      'Conflicting moveTasksToStateId in query and body'
    );
    const tasks = await harness.query<{ state_id: string; version: number }>(
      'SELECT state_id, version FROM tasks WHERE id = $1',
      [task.id]
    );
    expect(tasks[0].state_id).toBe(source.id);
    expect(tasks[0].version).toBe(1);
    const states = await harness.query<{ id: string }>(
      'SELECT id FROM workflow_states WHERE id = $1',
      [source.id]
    );
    expect(states).toHaveLength(1);
  });

  it('DELETE /api/states/:id rejects a malformed query UUID with 400 (BL-23)', async () => {
    const state = await seedState(app, {
      name: uniqueName('MalformedQuery'),
      color: '#111111',
    });
    const task = await seedTask(app, {
      title: uniqueName('MalformedQueryTask'),
      stateId: state.id,
      priority: 'MEDIUM',
    });
    const response = await requestJson<ApiErrorBody>(
      app,
      'DELETE',
      `/api/states/${state.id}?moveTasksToStateId=nope`
    );
    expect(response.status).toBe(400);
    expect(JSON.stringify(response.body.message)).toContain('uuid');
    const rows = await harness.query<{ state_id: string; version: number }>(
      'SELECT state_id, version FROM tasks WHERE id = $1',
      [task.id]
    );
    expect(rows[0].state_id).toBe(state.id);
    expect(rows[0].version).toBe(1);
  });

  it('DELETE /api/states/:id refuses the final workflow state with 409', async () => {
    // Destructive: drains every other state, so it is declared last.
    for (;;) {
      const states = await listStates();
      if (states.length <= 1) break;
      const [first, second] = states;
      const response = await requestJson<void>(
        app,
        'DELETE',
        `/api/states/${first.id}`,
        { moveTasksToStateId: second.id }
      );
      expect(response.status).toBe(204);
    }
    const remaining = await listStates();
    expect(remaining).toHaveLength(1);
    const response = await requestJson<ApiErrorBody>(
      app,
      'DELETE',
      `/api/states/${remaining[0].id}`,
      {}
    );
    expect(response.status).toBe(409);
    expect(response.body.message).toBe(
      'The final workflow state cannot be deleted'
    );
  });

  it('POST /api/states stores isCompletionState and defaults it to false when omitted', async () => {
    const created = await requestJson<StateBody>(app, 'POST', '/api/states', {
      name: uniqueName('Completion'),
      color: '#22c55e',
      isCompletionState: true,
    });
    const plain = await requestJson<StateBody>(app, 'POST', '/api/states', {
      name: uniqueName('Plain'),
      color: '#eab308',
    });

    expect(created.status).toBe(201);
    expect(created.body.isCompletionState).toBe(true);
    expect(plain.status).toBe(201);
    expect(plain.body.isCompletionState).toBe(false);

    const listed = await listStates();
    expect(
      listed.find(state => state.id === created.body.id)?.isCompletionState
    ).toBe(true);
    expect(
      listed.find(state => state.id === plain.body.id)?.isCompletionState
    ).toBe(false);
  });

  it('PATCH /api/states/:id toggles isCompletionState, preserves it when omitted, and skips no-op writes', async () => {
    const created = await requestJson<StateBody>(app, 'POST', '/api/states', {
      name: uniqueName('Toggle'),
      color: '#22c55e',
      isCompletionState: true,
    });
    const url = `/api/states/${created.body.id}`;

    const cleared = await requestJson<StateBody>(app, 'PATCH', url, {
      isCompletionState: false,
    });
    expect(cleared.status).toBe(200);
    expect(cleared.body.isCompletionState).toBe(false);

    const marked = await requestJson<StateBody>(app, 'PATCH', url, {
      isCompletionState: true,
    });
    expect(marked.status).toBe(200);
    expect(marked.body.isCompletionState).toBe(true);

    // The IS DISTINCT FROM guard keeps a same-value PATCH from bumping updated_at.
    const noop = await requestJson<StateBody>(app, 'PATCH', url, {
      isCompletionState: true,
    });
    expect(noop.status).toBe(200);
    expect(noop.body.updatedAt).toBe(marked.body.updatedAt);

    const renamedName = uniqueName('ToggleRenamed');
    const renamed = await requestJson<StateBody>(app, 'PATCH', url, {
      name: renamedName,
      color: '#16a34a',
    });
    expect(renamed.status).toBe(200);
    expect(renamed.body.name).toBe(renamedName);
    expect(renamed.body.color).toBe('#16a34a');
    expect(renamed.body.isCompletionState).toBe(true);
  });

  it('PATCH /api/states/:id rejects a non-boolean isCompletionState with 400', async () => {
    const state = await seedState(app, {
      name: uniqueName('BadFlag'),
      color: '#123456',
    });
    const response = await requestJson<ApiErrorBody>(
      app,
      'PATCH',
      `/api/states/${state.id}`,
      { isCompletionState: 'yes' }
    );
    expect(response.status).toBe(400);
    expect(response.body.statusCode).toBe(400);
  });
});
