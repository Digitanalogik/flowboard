import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Assignee, Task, WorkflowState } from '../types';
import { answer } from './server';
import { deleteTasks, STORAGE_KEY } from './storage';

async function call<Body>(
  method: string,
  path: string,
  input?: unknown
): Promise<{ status: number; body: Body }> {
  const response = answer(`/api${path}`, {
    method,
    ...(input === undefined ? {} : { body: JSON.stringify(input) }),
  });
  return {
    status: response.status,
    body: (response.status === 204 ? undefined : await response.json()) as Body,
  };
}

const states = async () => (await call<WorkflowState[]>('GET', '/states')).body;
const tasks = async (archived = false) =>
  (await call<Task[]>('GET', `/tasks?archived=${archived}`)).body;
const column = async (stateId: string) =>
  (await tasks()).filter(task => task.stateId === stateId);
const create = async (title: string, stateId: string) =>
  (
    await call<Task>('POST', '/tasks', {
      title,
      stateId,
      priority: 'MEDIUM',
    })
  ).body;

async function expectNoGaps(): Promise<void> {
  for (const state of await states())
    expect((await column(state.id)).map(task => task.position)).toEqual(
      (await column(state.id)).map((_, index) => index)
    );
}

describe('a new board', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('has the columns of a new installation and nothing else', async () => {
    const first = await states();
    expect(first.map(state => state.name)).toEqual([
      'ToDo',
      'In Progress',
      'Testing',
      'Done',
    ]);
    expect(
      first.filter(state => state.isCompletionState).map(state => state.name)
    ).toEqual(['Done']);
    expect(await tasks()).toEqual([]);
    expect(await tasks(true)).toEqual([]);
    expect((await call('GET', '/assignees')).body).toEqual([]);
    expect(await states()).toEqual(first);
  });

  it('replaces a board that cannot be read', async () => {
    localStorage.setItem(STORAGE_KEY, '{"version":1,');
    expect(await states()).toHaveLength(4);
    expect(await tasks()).toEqual([]);
  });
});

describe('demo server', () => {
  beforeEach(async () => {
    localStorage.clear();
    for (const state of await states())
      for (const number of [1, 2, 3])
        await create(`${state.name} ${number}`, state.id);
  });

  it('saves a new task last in its column', async () => {
    const [todo] = await states();
    const before = (await column(todo.id)).length;
    const { status, body } = await call<Task>('POST', '/tasks', {
      title: '  Water the plants ',
      stateId: todo.id,
      priority: 'LOW',
    });
    expect(status).toBe(201);
    expect(body).toMatchObject({
      title: 'Water the plants',
      description: '',
      position: before,
      version: 1,
      state: { name: 'ToDo' },
    });
    expect((await column(todo.id)).at(-1)?.id).toBe(body.id);
  });

  it('refuses an empty title without saving anything', async () => {
    const [todo] = await states();
    const before = await tasks();
    const { status } = await call('POST', '/tasks', {
      title: '   ',
      stateId: todo.id,
      priority: 'LOW',
    });
    expect(status).toBe(400);
    expect(await tasks()).toEqual(before);
  });

  it('answers a stale edit with the newer task', async () => {
    const [todo] = await states();
    const task = await create('First', todo.id);
    await call('PATCH', `/tasks/${task.id}`, {
      title: 'Second',
      expectedVersion: 1,
    });
    const stale = await call<{ currentTask: Task }>(
      'PATCH',
      `/tasks/${task.id}`,
      { title: 'Third', expectedVersion: 1 }
    );
    expect(stale.status).toBe(409);
    expect(stale.body.currentTask).toMatchObject({
      title: 'Second',
      version: 2,
    });
  });

  it('leaves the version alone when nothing changes', async () => {
    const [todo] = await states();
    const task = await create('Same', todo.id);
    const { body } = await call<Task>('PATCH', `/tasks/${task.id}`, {
      title: 'Same',
    });
    expect(body.version).toBe(1);
  });

  it('keeps positions without gaps through moves, archive and restore', async () => {
    const [todo, doing] = await states();
    const task = await create('Traveller', todo.id);
    await call('PATCH', `/tasks/${task.id}/move`, {
      stateId: doing.id,
      targetIndex: 1,
    });
    expect((await column(doing.id))[1].id).toBe(task.id);
    await expectNoGaps();

    const outside = await call('PATCH', `/tasks/${task.id}/move`, {
      stateId: doing.id,
      targetIndex: 99,
    });
    expect(outside.status).toBe(400);

    expect((await call('POST', `/tasks/${task.id}/archive`)).status).toBe(200);
    expect((await tasks(true)).map(row => row.id)).toEqual([task.id]);
    await expectNoGaps();

    await call('POST', `/tasks/${task.id}/restore`);
    expect((await column(doing.id)).at(-1)?.id).toBe(task.id);
    expect(await tasks(true)).toEqual([]);
    await expectNoGaps();

    expect((await call('DELETE', `/tasks/${task.id}`)).status).toBe(204);
    await expectNoGaps();
  });

  it('asks where the tasks of a deleted column go', async () => {
    const [todo, doing] = await states();
    const archived = await create('Archived', todo.id);
    await call('POST', `/tasks/${archived.id}/archive`);
    const before = (await tasks()).length;

    expect((await call('DELETE', `/states/${todo.id}`)).status).toBe(409);
    expect(
      (
        await call('DELETE', `/states/${todo.id}`, {
          moveTasksToStateId: doing.id,
        })
      ).status
    ).toBe(204);
    expect((await states()).map(state => state.position)).toEqual([0, 1, 2]);
    expect(await tasks()).toHaveLength(before);
    expect((await tasks(true))[0].stateId).toBe(doing.id);
    await expectNoGaps();
  });

  it('keeps the last column', async () => {
    const [last, ...others] = await states();
    for (const state of others)
      await call('DELETE', `/states/${state.id}`, {
        moveTasksToStateId: last.id,
      });
    expect((await call('DELETE', `/states/${last.id}`)).status).toBe(409);
    expect(await states()).toHaveLength(1);
  });

  it('refuses a second column with the same name', async () => {
    const { status } = await call('POST', '/states', {
      name: 'done',
      color: '#000000',
    });
    expect(status).toBe(409);
  });

  it('reorders columns only when every column is listed', async () => {
    const ids = (await states()).map(state => state.id).reverse();
    expect(
      (await call('PATCH', '/states/reorder', { stateIds: ids.slice(1) }))
        .status
    ).toBe(400);
    await call('PATCH', '/states/reorder', { stateIds: ids });
    expect((await states()).map(state => state.id)).toEqual(ids);
  });

  it('unassigns the tasks of a deleted person', async () => {
    const person = (
      await call<Assignee>('POST', '/assignees', { name: 'Maija' })
    ).body;
    const [first] = await tasks();
    await call('PATCH', `/tasks/${first.id}`, { assigneeId: person.id });
    expect((await tasks())[0].assignee?.name).toBe('Maija');
    await call('DELETE', `/assignees/${person.id}`);
    expect(await tasks()).toHaveLength(12);
    expect((await tasks())[0].assignee).toBeNull();
  });

  it('says so when the browser has no room, and keeps the old board', async () => {
    const [todo] = await states();
    const before = await tasks();
    const full = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new DOMException('full', 'QuotaExceededError');
      });
    const { status } = await call('POST', '/tasks', {
      title: 'Too much',
      stateId: todo.id,
      priority: 'LOW',
    });
    full.mockRestore();
    expect(status).toBe(507);
    expect(await tasks()).toEqual(before);
  });

  it('loses its tasks but not its columns and people in a reset', async () => {
    await call('POST', '/states', { name: 'Ideas', color: '#000000' });
    await call('POST', '/assignees', { name: 'Maija' });
    const [first] = await tasks();
    await call('POST', `/tasks/${first.id}/archive`);
    deleteTasks();
    expect(await tasks()).toEqual([]);
    expect(await tasks(true)).toEqual([]);
    expect(await states()).toHaveLength(5);
    expect((await call<Assignee[]>('GET', '/assignees')).body).toHaveLength(1);
  });
});
