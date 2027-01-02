import { t, tServer } from './i18n';
import type {
  Assignee,
  AssigneeInput,
  BoardBackup,
  BoardFile,
  DeleteStateInput,
  MoveTaskInput,
  ReorderStatesInput,
  SessionInfo,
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

/** Dispatched on `window` whenever the API answers `401` (session expired). */
export const UNAUTHORIZED_EVENT = 'flowboard:unauthorized';
const CSRF_COOKIE_NAME = 'fb_csrf';
const CSRF_HEADER = 'X-CSRF-Token';
const REVISION_HEADER = 'X-Board-Revision';
/** A broken file can have a fault on every row. */
const MAX_REASONS = 5;
const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  for (const part of document.cookie.split(';')) {
    const [rawName, ...rest] = part.split('=');
    if (rawName?.trim() !== name) continue;
    const raw = rest.join('=').trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return undefined;
}

function announceUnauthorized(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
  }
}

async function send(path: string, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? 'GET').toUpperCase();
  // BL-49: cookie sessions require the session-bound CSRF token on mutations;
  // the readable `fb_csrf` cookie mirrors the token stored with the session.
  const csrfToken = MUTATING_METHODS.has(method)
    ? readCookie(CSRF_COOKIE_NAME)
    : undefined;
  const response = await fetch(`/api${path}`, {
    credentials: 'same-origin',
    ...init,
    headers: {
      ...(init?.body !== undefined
        ? { 'Content-Type': 'application/json' }
        : {}),
      ...(csrfToken === undefined ? {} : { [CSRF_HEADER]: csrfToken }),
      ...init?.headers,
    },
  });
  if (!response.ok) {
    if (response.status === 401) {
      announceUnauthorized();
    }
    const body = (await response.json().catch(() => ({}))) as {
      message?: string | string[];
      currentTask?: Task;
    };
    const detail = Array.isArray(body.message)
      ? body.message.slice(0, MAX_REASONS).join(', ')
      : body.message;
    // The guard answers a missing role with a bare "Forbidden". Any other text,
    // such as an address that is not set up, says what has to change.
    const message =
      response.status === 403 && (detail ?? 'Forbidden') === 'Forbidden'
        ? t('You do not have permission to perform that action.')
        : detail === undefined
          ? t('Request failed ({status})', { status: response.status })
          : tServer(detail);
    throw new ApiError(message, response.status, body.currentTask);
  }
  return response;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await send(path, init);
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

  exportBoard: async () => {
    const response = await send('/board/export');
    return {
      board: (await response.json()) as BoardFile,
      revision: response.headers.get(REVISION_HEADER) ?? '',
    };
  },
  // Both answer 412 when `revision` is not the board of today.
  importBoard: (file: BoardFile, revision: string) =>
    request<void>('/board/import', {
      method: 'POST',
      headers: { [REVISION_HEADER]: revision },
      body: JSON.stringify(file),
    }),
  boardBackups: () => request<BoardBackup[]>('/board/backups'),
  restoreBoard: (id: string, revision: string) =>
    request<void>(`/board/backups/${id}/restore`, {
      method: 'POST',
      headers: { [REVISION_HEADER]: revision },
    }),

  session: () => request<SessionInfo>('/auth/session'),
  logout: () => request<void>('/auth/logout', { method: 'POST' }),
  loginUrl: (returnTo: string) =>
    `/api/auth/login?returnTo=${encodeURIComponent(returnTo)}`,
};
