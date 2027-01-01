import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api';
import type { Assignee, Task, UpdateTaskInput, WorkflowState } from '../types';
import { useTaskMutations } from './useTaskMutations';

const apiMocks = vi.hoisted(() => ({
  createTask: vi.fn(),
  updateTask: vi.fn(),
  archiveTask: vi.fn(),
  deleteTask: vi.fn(),
  moveTask: vi.fn(),
}));

vi.mock('../api', async () => {
  const actual = await vi.importActual<typeof import('../api')>('../api');
  return { ...actual, api: { ...actual.api, ...apiMocks } };
});

const todo: WorkflowState = {
  id: 'todo',
  name: 'To do',
  color: '#2563eb',
  position: 0,
  isCompletionState: false,
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
};
const done: WorkflowState = {
  id: 'done',
  name: 'Done',
  color: '#16a34a',
  position: 1,
  isCompletionState: true,
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
};
const alice: Assignee = {
  id: 'alice',
  name: 'Alice',
  avatarColor: '#2563eb',
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
};

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 'task-1',
    title: 'Original title',
    description: 'Original description',
    stateId: todo.id,
    state: todo,
    assigneeId: alice.id,
    assignee: alice,
    priority: 'MEDIUM',
    dueDate: null,
    position: 0,
    version: 1,
    archivedAt: null,
    createdAt: '2026-09-29T12:00:00.000Z',
    updatedAt: '2026-09-29T12:00:00.000Z',
    ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function setup() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const notify = vi.fn();
  const onEditorSuccess = vi.fn();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const view = renderHook(() => useTaskMutations({ notify, onEditorSuccess }), {
    wrapper,
  });
  return { ...view, client, notify, onEditorSuccess };
}

describe('useTaskMutations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
  });

  it('creates a task, awaits task invalidation, closes the editor, and notifies once', async () => {
    const { result, client, notify, onEditorSuccess } = setup();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    apiMocks.createTask.mockResolvedValue(makeTask({ id: 'new-task' }));
    const input = {
      title: 'New task',
      description: '',
      stateId: todo.id,
      assigneeId: null,
      priority: 'MEDIUM' as const,
      dueDate: null,
    };

    await act(async () => {
      await result.current.createTask(input);
    });

    expect(apiMocks.createTask).toHaveBeenCalledWith(input);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['tasks'] });
    expect(onEditorSuccess).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('Task created.');
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('forwards dirty update fields, explicit nulls, and expectedVersion unchanged', async () => {
    const { result, client, notify, onEditorSuccess } = setup();
    vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined as never);
    apiMocks.updateTask.mockResolvedValue(makeTask({ version: 4 }));
    const patch: UpdateTaskInput = {
      description: 'Only description',
      assigneeId: null,
      dueDate: null,
      expectedVersion: 3,
    };

    await act(async () => {
      await result.current.updateTask('task-1', patch);
    });

    expect(apiMocks.updateTask).toHaveBeenCalledWith('task-1', patch);
    expect(Object.keys(apiMocks.updateTask.mock.calls[0][1]).sort()).toEqual([
      'assigneeId',
      'description',
      'dueDate',
      'expectedVersion',
    ]);
    expect(onEditorSuccess).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('Task updated.');
  });

  it('keeps the editor open until the awaited task refresh completes', async () => {
    const { result, client, notify, onEditorSuccess } = setup();
    const refresh = deferred<unknown>();
    vi.spyOn(client, 'invalidateQueries').mockReturnValue(
      refresh.promise as never
    );
    apiMocks.updateTask.mockResolvedValue(makeTask());
    let pending: Promise<void> | undefined;

    act(() => {
      pending = result.current.updateTask('task-1', { title: 'Edited' });
    });
    await waitFor(() => expect(client.invalidateQueries).toHaveBeenCalled());
    expect(onEditorSuccess).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(result.current.editorBusy).toBe(true);

    await act(async () => {
      refresh.resolve(undefined);
      await pending;
    });
    expect(onEditorSuccess).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledWith('Task updated.');
    await waitFor(() => expect(result.current.editorBusy).toBe(false));
  });

  it('propagates update failures with ApiError identity and keeps the editor open', async () => {
    const { result, client, notify, onEditorSuccess } = setup();
    vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined as never);
    const latest = makeTask({ version: 2, title: 'Latest' });
    const conflict = new ApiError(
      'This task was updated by another session.',
      409,
      latest
    );
    apiMocks.updateTask.mockRejectedValue(conflict);
    let pending: Promise<void> | undefined;

    act(() => {
      pending = result.current.updateTask('task-1', {
        title: 'Mine',
        expectedVersion: 1,
      });
    });

    await expect(pending).rejects.toBe(conflict);
    await waitFor(() => expect(result.current.editorBusy).toBe(false));
    expect(conflict).toBeInstanceOf(ApiError);
    expect(conflict.status).toBe(409);
    expect(conflict.currentTask).toBe(latest);
    expect(onEditorSuccess).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it('archives and deletes tasks with existing notifications and editor closure', async () => {
    const { result, client, notify, onEditorSuccess } = setup();
    vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined as never);
    apiMocks.archiveTask.mockResolvedValue(
      makeTask({ archivedAt: '2026-10-02T10:00:00.000Z' })
    );
    apiMocks.deleteTask.mockResolvedValue(undefined);

    await act(async () => {
      await result.current.archiveTask('task-1');
    });
    expect(apiMocks.archiveTask).toHaveBeenCalledWith('task-1');
    expect(onEditorSuccess).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenLastCalledWith('Task moved to Archive.');

    await act(async () => {
      await result.current.deleteTask('task-1');
    });
    expect(apiMocks.deleteTask).toHaveBeenCalledWith('task-1');
    expect(onEditorSuccess).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenLastCalledWith('Task permanently deleted.');
  });

  it('quick-assigns with only assigneeId and unassigns with null', async () => {
    const { result, client } = setup();
    vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined as never);
    const firstRequest = deferred<Task>();
    apiMocks.updateTask.mockReturnValueOnce(firstRequest.promise);
    apiMocks.updateTask.mockResolvedValueOnce(
      makeTask({ assigneeId: null, assignee: null })
    );
    const task = makeTask();

    act(() => {
      result.current.assignTask(task, 'alice');
    });
    await waitFor(() =>
      expect(apiMocks.updateTask).toHaveBeenCalledWith('task-1', {
        assigneeId: 'alice',
      })
    );
    expect(result.current.pendingAssignIds.has('task-1')).toBe(true);
    await act(async () => {
      firstRequest.resolve({ ...task, assigneeId: 'alice', assignee: alice });
      await firstRequest.promise;
    });
    await waitFor(() =>
      expect(result.current.pendingAssignIds.has('task-1')).toBe(false)
    );

    act(() => {
      result.current.assignTask(task, null);
    });
    await waitFor(() =>
      expect(apiMocks.updateTask).toHaveBeenLastCalledWith('task-1', {
        assigneeId: null,
      })
    );
    expect(apiMocks.updateTask.mock.calls[1][1]).toEqual({ assigneeId: null });
    expect(apiMocks.updateTask.mock.calls[0][1]).toEqual({
      assigneeId: 'alice',
    });
  });

  it('keeps pending assignments independent per task and ignores re-entry for a pending task', async () => {
    const { result, client, notify } = setup();
    vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined as never);
    const taskA = makeTask({ id: 'task-a', title: 'A' });
    const taskB = makeTask({ id: 'task-b', title: 'B' });
    const requestA = deferred<Task>();
    const requestB = deferred<Task>();
    apiMocks.updateTask
      .mockReturnValueOnce(requestA.promise)
      .mockReturnValueOnce(requestB.promise);

    act(() => {
      result.current.assignTask(taskA, 'alice');
    });
    await waitFor(() => expect(apiMocks.updateTask).toHaveBeenCalledTimes(1));
    act(() => {
      result.current.assignTask(taskB, 'alice');
    });
    await waitFor(() => expect(apiMocks.updateTask).toHaveBeenCalledTimes(2));
    await waitFor(() => {
      expect(result.current.pendingAssignIds.has('task-a')).toBe(true);
      expect(result.current.pendingAssignIds.has('task-b')).toBe(true);
    });

    act(() => {
      result.current.assignTask(taskA, null);
    });
    expect(apiMocks.updateTask).toHaveBeenCalledTimes(2);

    await act(async () => {
      requestA.resolve({ ...taskA, assigneeId: 'alice', assignee: alice });
      await requestA.promise;
    });
    await waitFor(() => {
      expect(result.current.pendingAssignIds.has('task-a')).toBe(false);
      expect(result.current.pendingAssignIds.has('task-b')).toBe(true);
    });
    expect(notify).not.toHaveBeenCalled();

    await act(async () => {
      requestB.resolve({ ...taskB, assigneeId: 'alice', assignee: alice });
      await requestB.promise;
    });
    await waitFor(() => expect(result.current.pendingAssignIds.size).toBe(0));
  });

  it('releases a failed assignment lock and reports one error', async () => {
    const { result, client, notify } = setup();
    vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined as never);
    const request = deferred<Task>();
    apiMocks.updateTask.mockReturnValue(request.promise);

    act(() => {
      result.current.assignTask(makeTask(), 'alice');
    });
    await waitFor(() =>
      expect(result.current.pendingAssignIds.has('task-1')).toBe(true)
    );
    await act(async () => {
      request.reject(new Error('Assignment failed hard'));
      await request.promise.catch(() => undefined);
    });
    await waitFor(() => expect(result.current.pendingAssignIds.size).toBe(0));
    expect(notify).toHaveBeenCalledWith('Assignment failed hard', true);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('uses the fallback assignment error for non-Error rejections', async () => {
    const { result, client, notify } = setup();
    vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined as never);
    apiMocks.updateTask.mockRejectedValue('nope');

    act(() => {
      result.current.assignTask(makeTask(), 'alice');
    });

    await waitFor(() =>
      expect(notify).toHaveBeenCalledWith('Assignment failed', true)
    );
    await waitFor(() => expect(result.current.pendingAssignIds.size).toBe(0));
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it('excludes quick assignment from the editor busy state', async () => {
    const { result, client } = setup();
    vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined as never);
    const request = deferred<Task>();
    apiMocks.updateTask.mockReturnValue(request.promise);

    act(() => {
      result.current.assignTask(makeTask(), 'alice');
    });
    await waitFor(() =>
      expect(result.current.pendingAssignIds.has('task-1')).toBe(true)
    );
    expect(result.current.editorBusy).toBe(false);

    await act(async () => {
      request.resolve(makeTask());
      await request.promise;
    });
  });

  it('adds missing conflict catalog entries once, updates task cache, and invalidates affected queries', async () => {
    const { result, client, onEditorSuccess } = setup();
    const existingTodo = makeTask({ id: 'task-1' });
    const existingOther = makeTask({ id: 'task-2', title: 'Other' });
    client.setQueryData(['states'], [todo, done]);
    client.setQueryData(['assignees'], [alice]);
    client.setQueryData(['tasks', false], [existingTodo, existingOther]);
    const invalidate = vi
      .spyOn(client, 'invalidateQueries')
      .mockResolvedValue(undefined as never);
    const review: WorkflowState = {
      ...todo,
      id: 'review',
      name: 'Review',
      position: 2,
    };
    const cara: Assignee = { ...alice, id: 'cara', name: 'Cara' };
    const latest = makeTask({
      title: 'Server title',
      version: 2,
      stateId: review.id,
      state: review,
      assigneeId: cara.id,
      assignee: cara,
    });

    act(() => {
      result.current.handleConflictDetected(latest);
    });

    expect(client.getQueryData<WorkflowState[]>(['states'])).toEqual([
      todo,
      done,
      review,
    ]);
    expect(client.getQueryData<Assignee[]>(['assignees'])).toEqual([
      alice,
      cara,
    ]);
    expect(client.getQueryData<Task[]>(['tasks', false])).toEqual([
      latest,
      existingOther,
    ]);
    expect(onEditorSuccess).not.toHaveBeenCalled();

    act(() => {
      result.current.handleConflictDetected(latest);
    });
    expect(client.getQueryData<WorkflowState[]>(['states'])).toHaveLength(3);
    expect(client.getQueryData<Assignee[]>(['assignees'])).toHaveLength(2);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['states'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['assignees'] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['tasks'] });
  });

  it('removes archived conflict tasks and never appends unknown tasks to the active cache', async () => {
    const { result, client } = setup();
    const existing = [
      makeTask({ id: 'task-1' }),
      makeTask({ id: 'task-2', title: 'Other' }),
    ];
    client.setQueryData(['tasks', false], existing);
    vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined as never);

    act(() => {
      result.current.handleConflictDetected(
        makeTask({
          id: 'task-1',
          archivedAt: '2026-10-02T10:00:00.000Z',
        })
      );
    });
    expect(client.getQueryData<Task[]>(['tasks', false])).toEqual([
      existing[1],
    ]);

    act(() => {
      result.current.handleConflictDetected(
        makeTask({ id: 'missing-task', title: 'Not in cache' })
      );
    });
    expect(client.getQueryData<Task[]>(['tasks', false])).toEqual([
      existing[1],
    ]);
  });

  it('moves a task to another state with its version and says where it went', async () => {
    const { result, client, notify, onEditorSuccess } = setup();
    const invalidate = vi.spyOn(client, 'invalidateQueries');
    const task = makeTask({ version: 7 });
    apiMocks.updateTask.mockResolvedValue(makeTask({ stateId: done.id }));
    await act(() => result.current.moveToState(task, done));
    expect(apiMocks.updateTask).toHaveBeenCalledWith('task-1', {
      stateId: done.id,
      expectedVersion: 7,
    });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['tasks'] });
    expect(notify).toHaveBeenCalledExactlyOnceWith('Moved to Done.');
    expect(onEditorSuccess).not.toHaveBeenCalled();
  });

  it('shows the newer task when somebody else changed it before the move', async () => {
    const { result, client, notify } = setup();
    const task = makeTask();
    const newer = makeTask({ title: 'Edited elsewhere', version: 2 });
    client.setQueryData<Task[]>(['tasks', false], [task]);
    apiMocks.updateTask.mockRejectedValue(
      new ApiError('This task was updated by another session.', 409, newer)
    );
    await act(() => result.current.moveToState(task, done));
    expect(client.getQueryData<Task[]>(['tasks', false])).toEqual([newer]);
    expect(notify).toHaveBeenCalledExactlyOnceWith(
      'This task was updated by another session.',
      true
    );
    await waitFor(() => expect(result.current.moveBusy).toBe(false));
  });

  it('changes the order inside the state through the move endpoint', async () => {
    const { result, notify } = setup();
    const task = makeTask({ position: 2 });
    const pending = deferred<Task>();
    apiMocks.moveTask.mockReturnValue(pending.promise);
    act(() => result.current.moveToIndex(task, 0));
    await waitFor(() => expect(result.current.moveBusy).toBe(true));
    expect(apiMocks.moveTask).toHaveBeenCalledWith('task-1', todo.id, 0);
    await act(async () => pending.resolve(task));
    await waitFor(() => expect(result.current.moveBusy).toBe(false));
    expect(notify).not.toHaveBeenCalled();
  });
});
