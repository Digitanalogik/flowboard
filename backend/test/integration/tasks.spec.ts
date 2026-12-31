import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { requestJson } from './support/nest-app';
import {
  seedAssignee,
  seedState,
  seedTask,
  startResourceHarness,
  uniqueName,
} from './support/harness';
import type {
  ApiErrorBody,
  ResourceHarness,
  TaskBody,
} from './support/harness';

interface TaskRow {
  state_id: string;
  position: number;
  version: number;
  archived_at: Date | null;
}

describe('Tasks endpoints (BL-37 HTTP resource matrix)', () => {
  let harness: ResourceHarness;
  let app: INestApplication;

  beforeAll(async () => {
    harness = await startResourceHarness();
    app = harness.app;
  });

  afterAll(async () => {
    await harness?.close();
  });

  async function taskRow(id: string): Promise<TaskRow> {
    const rows = await harness.query<TaskRow>(
      'SELECT state_id, position, version, archived_at FROM tasks WHERE id = $1',
      [id]
    );
    return rows[0];
  }

  async function activePositions(stateId: string): Promise<number[]> {
    const rows = await harness.query<{ position: number }>(
      'SELECT position FROM tasks WHERE state_id = $1 AND archived_at IS NULL ORDER BY position',
      [stateId]
    );
    return rows.map(row => row.position);
  }

  async function tasksIn(stateId: string): Promise<TaskBody[]> {
    const response = await requestJson<TaskBody[]>(
      app,
      'GET',
      `/api/tasks?stateId=${stateId}`
    );
    expect(response.status).toBe(200);
    return response.body;
  }

  it('GET /api/tasks returns active tasks ordered by state and position', async () => {
    const empty = await requestJson<TaskBody[]>(app, 'GET', '/api/tasks');
    expect(empty.status).toBe(200);
    expect(empty.body).toEqual([]);
    const state = await seedState(app, {
      name: uniqueName('Order'),
      color: '#111111',
    });
    const a = await seedTask(app, {
      title: uniqueName('A'),
      stateId: state.id,
      priority: 'MEDIUM',
    });
    const b = await seedTask(app, {
      title: uniqueName('B'),
      stateId: state.id,
      priority: 'MEDIUM',
    });
    const all = await requestJson<TaskBody[]>(app, 'GET', '/api/tasks');
    expect(all.status).toBe(200);
    expect(all.body.map(task => task.id)).toEqual([a.id, b.id]);
    expect(all.body.every(task => task.archivedAt === null)).toBe(true);
    expect(all.body[0].state.name).toBe(state.name);
    const keys = all.body.map(task => [task.state.position, task.position]);
    const sorted = [...keys].sort((x, y) => x[0] - y[0] || x[1] - y[1]);
    expect(keys).toEqual(sorted);
  });

  it('POST /api/tasks creates tasks at the end of the state column', async () => {
    const state = await seedState(app, {
      name: uniqueName('Create'),
      color: '#111111',
    });
    const assignee = await seedAssignee(app, { name: uniqueName('Ada') });
    const first = await requestJson<TaskBody>(app, 'POST', '/api/tasks', {
      title: uniqueName('First'),
      stateId: state.id,
      priority: 'HIGH',
    });
    expect(first.status).toBe(201);
    expect(first.body.position).toBe(0);
    expect(first.body.version).toBe(1);
    expect(first.body.description).toBe('');
    expect(first.body.assigneeId).toBeNull();
    expect(first.body.assignee).toBeNull();
    expect(first.body.dueDate).toBeNull();
    expect(first.body.archivedAt).toBeNull();
    expect(first.body.priority).toBe('HIGH');
    expect(first.body.state.id).toBe(state.id);
    const second = await requestJson<TaskBody>(app, 'POST', '/api/tasks', {
      title: uniqueName('Second'),
      stateId: state.id,
      priority: 'LOW',
      assigneeId: assignee.id,
      description: 'rich description',
      dueDate: '2026-02-01',
    });
    expect(second.status).toBe(201);
    expect(second.body.position).toBe(1);
    expect(second.body.assigneeId).toBe(assignee.id);
    expect(second.body.assignee?.name).toBe(assignee.name);
    expect(second.body.description).toBe('rich description');
    expect(second.body.dueDate).toBe('2026-02-01');
  });

  it('POST /api/tasks rejects malformed payloads with 400', async () => {
    const state = await seedState(app, {
      name: uniqueName('PostBad'),
      color: '#111111',
    });
    const base = {
      title: uniqueName('Base'),
      stateId: state.id,
      priority: 'MEDIUM',
    };
    const cases: Array<Record<string, unknown>> = [
      { stateId: state.id, priority: 'MEDIUM' },
      { title: base.title, priority: 'MEDIUM' },
      { title: base.title, stateId: state.id },
      { ...base, title: '   ' },
      { ...base, priority: 'urgent' },
      { ...base, dueDate: 'tomorrow' },
      { ...base, stateId: 'not-a-uuid' },
      { ...base, stateId: randomUUID() },
      { ...base, assigneeId: randomUUID() },
      { ...base, nope: true },
    ];
    for (const payload of cases) {
      const response = await requestJson<ApiErrorBody>(
        app,
        'POST',
        '/api/tasks',
        payload
      );
      expect(response.status).toBe(400);
    }
  });

  it('GET /api/tasks/:id returns the task or 404/400', async () => {
    const state = await seedState(app, {
      name: uniqueName('Find'),
      color: '#111111',
    });
    const task = await seedTask(app, {
      title: uniqueName('FindMe'),
      stateId: state.id,
      priority: 'HIGH',
    });
    const found = await requestJson<TaskBody>(
      app,
      'GET',
      `/api/tasks/${task.id}`
    );
    expect(found.status).toBe(200);
    expect(found.body.id).toBe(task.id);
    expect(found.body.state.name).toBe(state.name);
    const missing = await requestJson<ApiErrorBody>(
      app,
      'GET',
      `/api/tasks/${randomUUID()}`
    );
    expect(missing.status).toBe(404);
    expect(missing.body.message).toBe('Task not found');
    const malformed = await requestJson<ApiErrorBody>(
      app,
      'GET',
      '/api/tasks/not-a-uuid'
    );
    expect(malformed.status).toBe(400);
  });

  it('PATCH /api/tasks/:id applies partial fields and bumps version on change', async () => {
    const state = await seedState(app, {
      name: uniqueName('Patch'),
      color: '#111111',
    });
    const task = await seedTask(app, {
      title: uniqueName('PatchMe'),
      stateId: state.id,
      priority: 'MEDIUM',
      description: 'keep me',
    });
    const renamed = await requestJson<TaskBody>(
      app,
      'PATCH',
      `/api/tasks/${task.id}`,
      { title: uniqueName('Renamed') }
    );
    expect(renamed.status).toBe(200);
    expect(renamed.body.version).toBe(2);
    expect(renamed.body.description).toBe('keep me');
    expect(renamed.body.position).toBe(task.position);
    const noop = await requestJson<TaskBody>(
      app,
      'PATCH',
      `/api/tasks/${task.id}`,
      {}
    );
    expect(noop.status).toBe(200);
    expect(noop.body.version).toBe(2);
    const unknownField = await requestJson<ApiErrorBody>(
      app,
      'PATCH',
      `/api/tasks/${task.id}`,
      { nope: 1 }
    );
    expect(unknownField.status).toBe(400);
  });

  it('PATCH /api/tasks/:id moves the task to the end of the target state', async () => {
    const source = await seedState(app, {
      name: uniqueName('PatchSource'),
      color: '#111111',
    });
    const destination = await seedState(app, {
      name: uniqueName('PatchDest'),
      color: '#222222',
    });
    await seedTask(app, {
      title: uniqueName('Keep'),
      stateId: destination.id,
      priority: 'MEDIUM',
    });
    const moving = await seedTask(app, {
      title: uniqueName('Move'),
      stateId: source.id,
      priority: 'HIGH',
    });
    await seedTask(app, {
      title: uniqueName('Sibling'),
      stateId: source.id,
      priority: 'LOW',
    });
    const response = await requestJson<TaskBody>(
      app,
      'PATCH',
      `/api/tasks/${moving.id}`,
      { stateId: destination.id }
    );
    expect(response.status).toBe(200);
    expect(response.body.stateId).toBe(destination.id);
    expect(response.body.position).toBe(1);
    expect(response.body.version).toBe(2);
    expect(await activePositions(source.id)).toEqual([0]);
    expect(await activePositions(destination.id)).toEqual([0, 1]);
  });

  it('PATCH /api/tasks/:id assigns and unassigns assignees', async () => {
    const state = await seedState(app, {
      name: uniqueName('AssignState'),
      color: '#111111',
    });
    const assignee = await seedAssignee(app, { name: uniqueName('Ann') });
    const task = await seedTask(app, {
      title: uniqueName('AssignMe'),
      stateId: state.id,
      priority: 'MEDIUM',
    });
    const assigned = await requestJson<TaskBody>(
      app,
      'PATCH',
      `/api/tasks/${task.id}`,
      { assigneeId: assignee.id }
    );
    expect(assigned.status).toBe(200);
    expect(assigned.body.assigneeId).toBe(assignee.id);
    expect(assigned.body.assignee?.name).toBe(assignee.name);
    expect(assigned.body.version).toBe(2);
    const unassigned = await requestJson<TaskBody>(
      app,
      'PATCH',
      `/api/tasks/${task.id}`,
      { assigneeId: null }
    );
    expect(unassigned.status).toBe(200);
    expect(unassigned.body.assigneeId).toBeNull();
    expect(unassigned.body.version).toBe(3);
    const unknownAssignee = await requestJson<ApiErrorBody>(
      app,
      'PATCH',
      `/api/tasks/${task.id}`,
      { assigneeId: randomUUID() }
    );
    expect(unknownAssignee.status).toBe(400);
    const unknownState = await requestJson<ApiErrorBody>(
      app,
      'PATCH',
      `/api/tasks/${task.id}`,
      { stateId: randomUUID() }
    );
    expect(unknownState.status).toBe(400);
    const nullState = await requestJson<ApiErrorBody>(
      app,
      'PATCH',
      `/api/tasks/${task.id}`,
      { stateId: null }
    );
    expect(nullState.status).toBe(400);
    const missing = await requestJson<ApiErrorBody>(
      app,
      'PATCH',
      `/api/tasks/${randomUUID()}`,
      { title: 'Ghost' }
    );
    expect(missing.status).toBe(404);
    const malformed = await requestJson<ApiErrorBody>(
      app,
      'PATCH',
      '/api/tasks/not-a-uuid',
      { title: 'Ghost' }
    );
    expect(malformed.status).toBe(400);
  });

  it('PATCH /api/tasks/:id/move permutes within a column and across states', async () => {
    const source = await seedState(app, {
      name: uniqueName('MoveSource'),
      color: '#111111',
    });
    const a = await seedTask(app, {
      title: uniqueName('A'),
      stateId: source.id,
      priority: 'MEDIUM',
    });
    const b = await seedTask(app, {
      title: uniqueName('B'),
      stateId: source.id,
      priority: 'MEDIUM',
    });
    const c = await seedTask(app, {
      title: uniqueName('C'),
      stateId: source.id,
      priority: 'MEDIUM',
    });
    const toFront = await requestJson<TaskBody>(
      app,
      'PATCH',
      `/api/tasks/${c.id}/move`,
      { stateId: source.id, targetIndex: 0 }
    );
    expect(toFront.status).toBe(200);
    expect((await tasksIn(source.id)).map(task => task.id)).toEqual([
      c.id,
      a.id,
      b.id,
    ]);
    expect(await activePositions(source.id)).toEqual([0, 1, 2]);
    expect(toFront.body.version).toBe(c.version);
    const toBack = await requestJson<TaskBody>(
      app,
      'PATCH',
      `/api/tasks/${a.id}/move`,
      { stateId: source.id, targetIndex: 2 }
    );
    expect(toBack.status).toBe(200);
    expect((await tasksIn(source.id)).map(task => task.id)).toEqual([
      c.id,
      b.id,
      a.id,
    ]);
    const destination = await seedState(app, {
      name: uniqueName('MoveDest'),
      color: '#222222',
    });
    const moved = await requestJson<TaskBody>(
      app,
      'PATCH',
      `/api/tasks/${a.id}/move`,
      { stateId: destination.id, targetIndex: 0 }
    );
    expect(moved.status).toBe(200);
    expect(moved.body.stateId).toBe(destination.id);
    expect(moved.body.position).toBe(0);
    expect(moved.body.version).toBe(2);
    expect((await tasksIn(destination.id)).map(task => task.id)).toEqual([
      a.id,
    ]);
    expect(await activePositions(source.id)).toEqual([0, 1]);
  });

  it('PATCH /api/tasks/:id/move validates indices, states, and payloads', async () => {
    const state = await seedState(app, {
      name: uniqueName('MoveBad'),
      color: '#111111',
    });
    const task = await seedTask(app, {
      title: uniqueName('MoveMe'),
      stateId: state.id,
      priority: 'MEDIUM',
    });
    const empty = await seedState(app, {
      name: uniqueName('MoveEmpty'),
      color: '#222222',
    });
    const cases: Array<Record<string, unknown>> = [
      { stateId: empty.id, targetIndex: 1 },
      { stateId: empty.id, targetIndex: -1 },
      { stateId: empty.id, targetIndex: 1.5 },
      { stateId: empty.id },
      { targetIndex: 0 },
      { stateId: randomUUID(), targetIndex: 0 },
      { stateId: 'not-a-uuid', targetIndex: 0 },
    ];
    for (const payload of cases) {
      const response = await requestJson<ApiErrorBody>(
        app,
        'PATCH',
        `/api/tasks/${task.id}/move`,
        payload
      );
      expect(response.status).toBe(400);
    }
    const archivedTask = await seedTask(app, {
      title: uniqueName('ArchivedMove'),
      stateId: state.id,
      priority: 'LOW',
    });
    const archived = await requestJson<TaskBody>(
      app,
      'POST',
      `/api/tasks/${archivedTask.id}/archive`
    );
    expect(archived.status).toBe(200);
    const archivedMove = await requestJson<ApiErrorBody>(
      app,
      'PATCH',
      `/api/tasks/${archivedTask.id}/move`,
      { stateId: state.id, targetIndex: 0 }
    );
    expect(archivedMove.status).toBe(400);
    expect(archivedMove.body.message).toBe('Archived tasks cannot be moved');
    const missingTask = await requestJson<ApiErrorBody>(
      app,
      'PATCH',
      `/api/tasks/${randomUUID()}/move`,
      { stateId: state.id, targetIndex: 0 }
    );
    expect(missingTask.status).toBe(404);
  });

  it('failed move rolls back without shifting positions', async () => {
    const state = await seedState(app, {
      name: uniqueName('MoveAtomic'),
      color: '#111111',
    });
    const a = await seedTask(app, {
      title: uniqueName('A'),
      stateId: state.id,
      priority: 'MEDIUM',
    });
    await seedTask(app, {
      title: uniqueName('B'),
      stateId: state.id,
      priority: 'MEDIUM',
    });
    const empty = await seedState(app, {
      name: uniqueName('MoveAtomicDest'),
      color: '#222222',
    });
    const response = await requestJson<ApiErrorBody>(
      app,
      'PATCH',
      `/api/tasks/${a.id}/move`,
      { stateId: empty.id, targetIndex: 5 }
    );
    expect(response.status).toBe(400);
    expect(await activePositions(state.id)).toEqual([0, 1]);
    expect((await taskRow(a.id)).state_id).toBe(state.id);
    expect((await taskRow(a.id)).version).toBe(1);
  });

  it('POST /api/tasks/:id/archive and restore round-trip a task', async () => {
    const state = await seedState(app, {
      name: uniqueName('ArchiveState'),
      color: '#111111',
    });
    const task = await seedTask(app, {
      title: uniqueName('ArchiveMe'),
      stateId: state.id,
      priority: 'MEDIUM',
    });
    await seedTask(app, {
      title: uniqueName('Keep'),
      stateId: state.id,
      priority: 'LOW',
    });
    const archived = await requestJson<TaskBody>(
      app,
      'POST',
      `/api/tasks/${task.id}/archive`
    );
    expect(archived.status).toBe(200);
    expect(archived.body.archivedAt).not.toBeNull();
    expect(archived.body.version).toBe(2);
    expect((await tasksIn(state.id)).map(t => t.id)).not.toContain(task.id);
    expect(await activePositions(state.id)).toEqual([0]);
    const archivedList = await requestJson<TaskBody[]>(
      app,
      'GET',
      '/api/tasks?archived=true'
    );
    expect(archivedList.status).toBe(200);
    expect(archivedList.body.map(t => t.id)).toContain(task.id);
    expect(archivedList.body.every(t => t.archivedAt !== null)).toBe(true);
    const archiveAgain = await requestJson<TaskBody>(
      app,
      'POST',
      `/api/tasks/${task.id}/archive`
    );
    expect(archiveAgain.status).toBe(200);
    expect(archiveAgain.body.version).toBe(2);
    const restored = await requestJson<TaskBody>(
      app,
      'POST',
      `/api/tasks/${task.id}/restore`
    );
    expect(restored.status).toBe(200);
    expect(restored.body.archivedAt).toBeNull();
    expect(restored.body.version).toBe(3);
    expect(restored.body.position).toBe(1);
    const restoreAgain = await requestJson<TaskBody>(
      app,
      'POST',
      `/api/tasks/${task.id}/restore`
    );
    expect(restoreAgain.status).toBe(200);
    expect(restoreAgain.body.version).toBe(3);
    const missingArchive = await requestJson<ApiErrorBody>(
      app,
      'POST',
      `/api/tasks/${randomUUID()}/archive`
    );
    expect(missingArchive.status).toBe(404);
    const missingRestore = await requestJson<ApiErrorBody>(
      app,
      'POST',
      `/api/tasks/${randomUUID()}/restore`
    );
    expect(missingRestore.status).toBe(404);
    const malformed = await requestJson<ApiErrorBody>(
      app,
      'POST',
      '/api/tasks/not-a-uuid/archive'
    );
    expect(malformed.status).toBe(400);
  });

  it('DELETE /api/tasks/:id removes the task and closes position gaps', async () => {
    const state = await seedState(app, {
      name: uniqueName('DeleteState'),
      color: '#111111',
    });
    const a = await seedTask(app, {
      title: uniqueName('A'),
      stateId: state.id,
      priority: 'MEDIUM',
    });
    const b = await seedTask(app, {
      title: uniqueName('B'),
      stateId: state.id,
      priority: 'MEDIUM',
    });
    const c = await seedTask(app, {
      title: uniqueName('C'),
      stateId: state.id,
      priority: 'MEDIUM',
    });
    const response = await requestJson<void>(
      app,
      'DELETE',
      `/api/tasks/${b.id}`,
      {}
    );
    expect(response.status).toBe(204);
    expect((await tasksIn(state.id)).map(task => task.id)).toEqual([
      a.id,
      c.id,
    ]);
    expect(await activePositions(state.id)).toEqual([0, 1]);
    const gone = await requestJson<ApiErrorBody>(
      app,
      'DELETE',
      `/api/tasks/${b.id}`,
      {}
    );
    expect(gone.status).toBe(404);
    const missing = await requestJson<ApiErrorBody>(
      app,
      'DELETE',
      `/api/tasks/${randomUUID()}`,
      {}
    );
    expect(missing.status).toBe(404);
    const malformed = await requestJson<ApiErrorBody>(
      app,
      'DELETE',
      '/api/tasks/not-a-uuid',
      {}
    );
    expect(malformed.status).toBe(400);
  });

  it('GET /api/tasks combines AND filters across q, stateId, assigneeId, and priority', async () => {
    const state = await seedState(app, {
      name: uniqueName('FilterState'),
      color: '#111111',
    });
    const otherState = await seedState(app, {
      name: uniqueName('OtherState'),
      color: '#222222',
    });
    const ann = await seedAssignee(app, { name: uniqueName('Ann') });
    const bob = await seedAssignee(app, { name: uniqueName('Bob') });
    const alphaHigh = await seedTask(app, {
      title: uniqueName('alpha high'),
      stateId: state.id,
      assigneeId: ann.id,
      priority: 'HIGH',
    });
    const alphaMedium = await seedTask(app, {
      title: uniqueName('alpha medium'),
      stateId: state.id,
      assigneeId: bob.id,
      priority: 'MEDIUM',
    });
    const betaHigh = await seedTask(app, {
      title: uniqueName('beta high'),
      stateId: state.id,
      assigneeId: ann.id,
      priority: 'HIGH',
    });
    const alphaUnassigned = await seedTask(app, {
      title: uniqueName('alpha unassigned'),
      stateId: state.id,
      priority: 'LOW',
    });
    const elsewhere = await seedTask(app, {
      title: uniqueName('elsewhere'),
      stateId: otherState.id,
      assigneeId: ann.id,
      priority: 'HIGH',
    });
    const all = await requestJson<TaskBody[]>(app, 'GET', '/api/tasks');
    expect(all.status).toBe(200);
    expect(all.body.length).toBeGreaterThanOrEqual(5);
    const searchOnly = await requestJson<TaskBody[]>(
      app,
      'GET',
      '/api/tasks?search=alpha'
    );
    expect(searchOnly.status).toBe(200);
    expect(searchOnly.body.map(task => task.id).sort()).toEqual(
      [alphaHigh.id, alphaMedium.id, alphaUnassigned.id].sort()
    );
    const searchAndPriority = await requestJson<TaskBody[]>(
      app,
      'GET',
      '/api/tasks?search=alpha&priority=HIGH'
    );
    expect(searchAndPriority.status).toBe(200);
    expect(searchAndPriority.body.map(task => task.id)).toEqual([alphaHigh.id]);
    const assigneeOnly = await requestJson<TaskBody[]>(
      app,
      'GET',
      `/api/tasks?assigneeId=${ann.id}`
    );
    expect(assigneeOnly.status).toBe(200);
    expect(assigneeOnly.body.map(task => task.id).sort()).toEqual(
      [alphaHigh.id, betaHigh.id, elsewhere.id].sort()
    );
    const unassigned = await requestJson<TaskBody[]>(
      app,
      'GET',
      '/api/tasks?assigneeId=unassigned'
    );
    expect(unassigned.status).toBe(200);
    expect(unassigned.body.map(task => task.id)).toContain(alphaUnassigned.id);
    expect(unassigned.body.every(task => task.assigneeId === null)).toBe(true);
    const archived = await requestJson<TaskBody[]>(
      app,
      'GET',
      '/api/tasks?archived=true'
    );
    expect(archived.status).toBe(200);
    expect(archived.body.every(task => task.archivedAt !== null)).toBe(true);
    const badAssignee = await requestJson<ApiErrorBody>(
      app,
      'GET',
      '/api/tasks?assigneeId=nope'
    );
    expect(badAssignee.status).toBe(400);
    const badPriority = await requestJson<ApiErrorBody>(
      app,
      'GET',
      '/api/tasks?priority=urgent'
    );
    expect(badPriority.status).toBe(400);
    const unknownField = await requestJson<ApiErrorBody>(
      app,
      'GET',
      '/api/tasks?nope=1'
    );
    expect(unknownField.status).toBe(400);
  });

  it('GET /api/tasks?search= matches %, _, and \\ literally (BL-11)', async () => {
    const state = await seedState(app, {
      name: uniqueName('SearchState'),
      color: '#111111',
    });
    const seed = (title: string, description?: string) =>
      seedTask(app, {
        title,
        stateId: state.id,
        priority: 'MEDIUM',
        description,
      });
    const percent = await seed('100% discount');
    const underscore = await seed('snake_case_name');
    const backslash = await seed('back\\slash');
    const plain = await seed('plain');
    // Decoys that the unescaped wildcard semantics would also match.
    const percentDecoy = await seed('1000 discount');
    const underscoreDecoy = await seed('snakeXcase');
    const descriptionHit = await seed('described', 'ratio 50%_done\\ok');

    async function search(term: string): Promise<string[]> {
      const response = await requestJson<TaskBody[]>(
        app,
        'GET',
        `/api/tasks?stateId=${state.id}&search=${encodeURIComponent(term)}`
      );
      expect(response.status).toBe(200);
      return response.body.map(task => task.id).sort();
    }

    expect(await search('100%')).toEqual([percent.id]);
    expect(await search('snake_')).toEqual([underscore.id]);
    expect(await search('back\\')).toEqual([backslash.id]);
    expect(await search('50%_done\\ok')).toEqual([descriptionHit.id]);
    expect(await search('%')).toEqual([percent.id, descriptionHit.id].sort());
    expect(await search('_')).toEqual(
      [underscore.id, descriptionHit.id].sort()
    );
    expect(await search('discount')).toEqual(
      [percent.id, percentDecoy.id].sort()
    );
    expect(await search('PLAIN')).toEqual([plain.id]);
    expect(await search('snakeX')).toEqual([underscoreDecoy.id]);
  });

  it('GET /api/tasks?archived= accepts only "true" or "false" (BL-11)', async () => {
    const state = await seedState(app, {
      name: uniqueName('ArchivedQuery'),
      color: '#111111',
    });
    const active = await seedTask(app, {
      title: uniqueName('Active'),
      stateId: state.id,
      priority: 'MEDIUM',
    });
    const toArchive = await seedTask(app, {
      title: uniqueName('Archived'),
      stateId: state.id,
      priority: 'MEDIUM',
    });
    const archive = await requestJson<TaskBody>(
      app,
      'POST',
      `/api/tasks/${toArchive.id}/archive`
    );
    expect(archive.status).toBe(200);
    expect(archive.body.id).toBe(toArchive.id);
    expect(archive.body.archivedAt).not.toBeNull();

    const base = `/api/tasks?stateId=${state.id}`;
    const invalid = [
      'archived=wrong',
      'archived=',
      'archived=TRUE',
      'archived=1',
      'archived=true&archived=false',
      'archived=true&archived=true',
    ];
    for (const query of invalid) {
      const response = await requestJson<ApiErrorBody>(
        app,
        'GET',
        `${base}&${query}`
      );
      expect({ query, status: response.status }).toEqual({
        query,
        status: 400,
      });
    }

    const archivedOnly = await requestJson<TaskBody[]>(
      app,
      'GET',
      `${base}&archived=true`
    );
    expect(archivedOnly.status).toBe(200);
    expect(archivedOnly.body.map(task => task.id)).toEqual([toArchive.id]);
    const activeExplicit = await requestJson<TaskBody[]>(
      app,
      'GET',
      `${base}&archived=false`
    );
    expect(activeExplicit.status).toBe(200);
    expect(activeExplicit.body.map(task => task.id)).toEqual([active.id]);
    const omitted = await requestJson<TaskBody[]>(app, 'GET', base);
    expect(omitted.status).toBe(200);
    expect(omitted.body.map(task => task.id)).toEqual([active.id]);
  });
});
