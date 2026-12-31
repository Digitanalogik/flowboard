import type {
  Assignee,
  AssigneeInput,
  DeleteStateInput,
  MoveTaskInput,
  ReorderStatesInput,
  StateInput,
  Task,
  TaskInput,
  UpdateTaskInput,
  WorkflowState,
} from './types';

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    public currentTask?: Task
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...init,
    headers: {
      ...(init?.body !== undefined
        ? { 'Content-Type': 'application/json' }
        : {}),
      ...init?.headers,
    },
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      message?: string | string[];
      currentTask?: Task;
    };
    const detail = Array.isArray(body.message)
      ? body.message.join(', ')
      : body.message;
    throw new ApiError(
      detail ?? `Request failed (${response.status})`,
      response.status,
      body.currentTask
    );
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export const api = {
  states: () => request<WorkflowState[]>('/states'),
  createState: (input: StateInput) =>
    request<WorkflowState>('/states', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateState: (id: string, input: Partial<StateInput>) =>
    request<WorkflowState>(`/states/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  reorderStates: (stateIds: string[]) =>
    request<WorkflowState[]>('/states/reorder', {
      method: 'PATCH',
      body: JSON.stringify({ stateIds } satisfies ReorderStatesInput),
    }),
  deleteState: (id: string, moveTasksToStateId?: string) =>
    request<void>(`/states/${id}`, {
      method: 'DELETE',
      ...(moveTasksToStateId === undefined
        ? {}
        : {
            body: JSON.stringify({
              moveTasksToStateId,
            } satisfies DeleteStateInput),
          }),
    }),

  assignees: () => request<Assignee[]>('/assignees'),
  createAssignee: (input: AssigneeInput) =>
    request<Assignee>('/assignees', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateAssignee: (id: string, input: Partial<AssigneeInput>) =>
    request<Assignee>(`/assignees/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  deleteAssignee: (id: string) =>
    request<void>(`/assignees/${id}`, { method: 'DELETE' }),

  tasks: (archived = false, signal?: AbortSignal) =>
    request<Task[]>(`/tasks?archived=${archived}`, { signal }),
  createTask: (input: TaskInput) =>
    request<Task>('/tasks', { method: 'POST', body: JSON.stringify(input) }),
  updateTask: (id: string, input: UpdateTaskInput) =>
    request<Task>(`/tasks/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  moveTask: (id: string, stateId: string, targetIndex: number) =>
    request<Task>(`/tasks/${id}/move`, {
      method: 'PATCH',
      body: JSON.stringify({ stateId, targetIndex } satisfies MoveTaskInput),
    }),
  archiveTask: (id: string) =>
    request<Task>(`/tasks/${id}/archive`, { method: 'POST' }),
  restoreTask: (id: string) =>
    request<Task>(`/tasks/${id}/restore`, { method: 'POST' }),
  deleteTask: (id: string) =>
    request<void>(`/tasks/${id}`, { method: 'DELETE' }),
};
