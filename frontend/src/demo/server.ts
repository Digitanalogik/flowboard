import { locale, t } from '../i18n';
import type {
  Assignee,
  AssigneeInput,
  DeleteStateInput,
  MoveTaskInput,
  ReorderStatesInput,
  SessionInfo,
  StateInput,
  Task,
  TaskConflictResponse,
  TaskInput,
  UpdateTaskInput,
  WorkflowState,
} from '../types';
import { byPosition, column, renumber } from './columns';
import { load, newId, save, type DemoData, type StoredTask } from './storage';

/**
 * The backend's answers to the calls in `api.ts`, made in the browser. The
 * rules follow `tasks.service.ts`, `states.service.ts` and
 * `assignees.service.ts`. Change them here too, or the demo shows a board that
 * the real one does not have.
 */

export const MAX_WORKFLOW_STATES = 50;
export const MAX_ACTIVE_TASKS_PER_COLUMN = 1000;

class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly currentTask?: Task
  ) {
    super(message);
  }
}

const session: SessionInfo = {
  authenticated: true,
  mode: 'disabled_trusted_lan',
  principal: null,
};

function text(value: string, max: number, refusal: string): string {
  const trimmed = value.trim();
  if (trimmed.length < 1 || trimmed.length > max)
    throw new Refusal(400, refusal);
  return trimmed;
}
const titleFrom = (value: string) =>
  text(
    value,
    200,
    t('The title must have 1 to {max} characters', { max: 200 })
  );
const nameFrom = (value: string, max: number) =>
  text(value, max, t('The name must have 1 to {max} characters', { max }));

function stateOf(
  data: DemoData,
  id: string,
  missing = t('Workflow state does not exist')
): WorkflowState {
  const state = data.states.find(candidate => candidate.id === id);
  if (!state) throw new Refusal(400, missing);
  return state;
}

function assertAssignee(data: DemoData, id: string | null | undefined): void {
  if (id && !data.assignees.some(assignee => assignee.id === id))
    throw new Refusal(400, t('Assignee does not exist'));
}

function assertRoom(data: DemoData, stateId: string, incoming = 1): void {
  if (column(data, stateId).length + incoming > MAX_ACTIVE_TASKS_PER_COLUMN)
    throw new Refusal(
      409,
      t('A workflow state cannot hold more than {max} active tasks', {
        max: MAX_ACTIVE_TASKS_PER_COLUMN,
      })
    );
}

function toTask(data: DemoData, task: StoredTask): Task {
  return {
    ...task,
    state: stateOf(data, task.stateId),
    assignee:
      data.assignees.find(assignee => assignee.id === task.assigneeId) ?? null,
  };
}

function touch(task: StoredTask): void {
  task.version += 1;
  task.updatedAt = new Date().toISOString();
}

function listTasks(data: DemoData, archived: boolean): Task[] {
  const tasks = data.tasks
    .filter(task => (task.archivedAt !== null) === archived)
    .map(task => toTask(data, task));
  return tasks.sort(
    archived
      ? (a, b) =>
          (b.archivedAt ?? '').localeCompare(a.archivedAt ?? '') ||
          byPosition(a, b)
      : (a, b) => a.state.position - b.state.position || byPosition(a, b)
  );
}

function createTask(data: DemoData, input: TaskInput): Task {
  stateOf(data, input.stateId);
  assertAssignee(data, input.assigneeId);
  assertRoom(data, input.stateId);
  const now = new Date().toISOString();
  const task: StoredTask = {
    id: newId(),
    title: titleFrom(input.title),
    description: input.description ?? '',
    stateId: input.stateId,
    assigneeId: input.assigneeId ?? null,
    priority: input.priority,
    dueDate: input.dueDate ?? null,
    position: column(data, input.stateId).length,
    version: 1,
    archivedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  data.tasks.push(task);
  return toTask(data, task);
}

function updateTask(
  data: DemoData,
  task: StoredTask,
  input: UpdateTaskInput
): Task {
  const { expectedVersion, ...changes } = input;
  if (task.archivedAt !== null)
    throw new Refusal(400, t('Archived tasks cannot be updated'));
  const stateId = changes.stateId ?? task.stateId;
  stateOf(data, stateId);
  assertAssignee(data, changes.assigneeId);
  // Another tab of the same browser can have saved first.
  if (expectedVersion !== undefined && expectedVersion !== task.version)
    throw new Refusal(
      409,
      t(
        'This task was updated by another session. Review the latest changes before saving.'
      ),
      toTask(data, task)
    );
  if (changes.title !== undefined) changes.title = titleFrom(changes.title);
  const oldStateId = task.stateId;
  const changed = Object.entries(changes).some(
    ([key, value]) => task[key as keyof StoredTask] !== value
  );
  if (!changed) return toTask(data, task);
  if (stateId !== oldStateId) {
    assertRoom(data, stateId);
    task.position = column(data, stateId).length;
  }
  Object.assign(task, changes);
  touch(task);
  if (stateId !== oldStateId) renumber(column(data, oldStateId));
  return toTask(data, task);
}

function moveTask(
  data: DemoData,
  task: StoredTask,
  { stateId, targetIndex }: MoveTaskInput
): Task {
  if (task.archivedAt !== null)
    throw new Refusal(400, t('Archived tasks cannot be moved'));
  stateOf(data, stateId, t('Destination workflow state does not exist'));
  const oldStateId = task.stateId;
  if (stateId !== oldStateId) assertRoom(data, stateId);
  const neighbours = column(data, stateId).filter(other => other !== task);
  if (targetIndex < 0 || targetIndex > neighbours.length)
    throw new Refusal(
      400,
      t('The board changed. Please try moving the task again.')
    );
  neighbours.splice(targetIndex, 0, task);
  renumber(neighbours);
  if (stateId !== oldStateId) {
    task.stateId = stateId;
    touch(task);
    renumber(column(data, oldStateId));
  }
  return toTask(data, task);
}

function archiveTask(data: DemoData, task: StoredTask): Task {
  if (task.archivedAt === null) {
    task.archivedAt = new Date().toISOString();
    touch(task);
    renumber(column(data, task.stateId));
  }
  return toTask(data, task);
}

function restoreTask(data: DemoData, task: StoredTask): Task {
  if (task.archivedAt !== null) {
    assertRoom(data, task.stateId);
    task.position = column(data, task.stateId).length;
    task.archivedAt = null;
    touch(task);
  }
  return toTask(data, task);
}

function removeTask(data: DemoData, task: StoredTask): void {
  data.tasks = data.tasks.filter(other => other !== task);
  renumber(column(data, task.stateId));
}

function assertFreeName(data: DemoData, name: string, ownId?: string): void {
  const taken = data.states.some(
    state =>
      state.id !== ownId && state.name.toLowerCase() === name.toLowerCase()
  );
  if (taken)
    throw new Refusal(409, t('A workflow state with this name already exists'));
}

function createState(data: DemoData, input: StateInput): WorkflowState {
  if (data.states.length >= MAX_WORKFLOW_STATES)
    throw new Refusal(
      409,
      t('A workspace cannot have more than {max} workflow states', {
        max: MAX_WORKFLOW_STATES,
      })
    );
  const name = nameFrom(input.name, 100);
  assertFreeName(data, name);
  const now = new Date().toISOString();
  const state: WorkflowState = {
    id: newId(),
    name,
    color: input.color,
    position: data.states.length,
    isCompletionState: input.isCompletionState ?? false,
    createdAt: now,
    updatedAt: now,
  };
  data.states.push(state);
  return state;
}

function updateState(
  data: DemoData,
  state: WorkflowState,
  input: Partial<StateInput>
): WorkflowState {
  const changes = { ...input };
  if (changes.name !== undefined) {
    changes.name = nameFrom(changes.name, 100);
    assertFreeName(data, changes.name, state.id);
  }
  return Object.assign(state, changes, {
    updatedAt: new Date().toISOString(),
  });
}

function reorderStates(
  data: DemoData,
  { stateIds }: ReorderStatesInput
): WorkflowState[] {
  const known = new Set(data.states.map(state => state.id));
  if (
    new Set(stateIds).size !== stateIds.length ||
    stateIds.length !== known.size ||
    stateIds.some(id => !known.has(id))
  )
    throw new Refusal(400, t('The columns changed. Please try again.'));
  for (const state of data.states) state.position = stateIds.indexOf(state.id);
  return data.states.sort(byPosition);
}

function removeState(
  data: DemoData,
  source: WorkflowState,
  { moveTasksToStateId }: DeleteStateInput
): void {
  if (data.states.length === 1)
    throw new Refusal(409, t('The final workflow state cannot be deleted.'));
  if (moveTasksToStateId === source.id)
    throw new Refusal(400, t('Destination state must differ from source'));
  const active = column(data, source.id);
  if (active.length > 0 && !moveTasksToStateId)
    throw new Refusal(
      409,
      t('This state contains active tasks; a destination state is required')
    );
  const left = data.states
    .filter(state => state.id !== source.id)
    .sort(byPosition);
  const destination = moveTasksToStateId
    ? stateOf(
        data,
        moveTasksToStateId,
        t('Destination workflow state does not exist')
      )
    : left[0];
  if (active.length > 0) assertRoom(data, destination.id, active.length);
  const offset = column(data, destination.id).length;
  for (const task of data.tasks.filter(row => row.stateId === source.id)) {
    // Archived tasks move along too, but hold no place in a column.
    if (task.archivedAt === null) task.position += offset;
    task.stateId = destination.id;
    touch(task);
  }
  data.states = left;
  renumber(left);
}

function createAssignee(data: DemoData, input: AssigneeInput): Assignee {
  const now = new Date().toISOString();
  const assignee: Assignee = {
    id: newId(),
    name: nameFrom(input.name, 120),
    avatarColor: input.avatarColor ?? '#6366f1',
    createdAt: now,
    updatedAt: now,
  };
  data.assignees.push(assignee);
  return assignee;
}

function updateAssignee(
  assignee: Assignee,
  input: Partial<AssigneeInput>
): Assignee {
  const changes = { ...input };
  if (changes.name !== undefined) changes.name = nameFrom(changes.name, 120);
  return Object.assign(assignee, changes, {
    updatedAt: new Date().toISOString(),
  });
}

function removeAssignee(data: DemoData, assignee: Assignee): void {
  data.assignees = data.assignees.filter(other => other !== assignee);
  for (const task of data.tasks) {
    if (task.assigneeId !== assignee.id) continue;
    task.assigneeId = null;
    touch(task);
  }
}

function find<Row extends { id: string }>(
  rows: Row[],
  id: string,
  missing: string
): Row {
  const row = rows.find(candidate => candidate.id === id);
  if (!row) throw new Refusal(404, missing);
  return row;
}

/** `undefined` becomes an empty `204`, like the backend's deletes. */
function route(
  data: DemoData,
  method: string,
  url: URL,
  body: unknown
): unknown {
  const [kind, id, action] = url.pathname.split('/').slice(2);
  const call = [method, kind, id && (id === 'reorder' ? id : ':id'), action]
    .filter(Boolean)
    .join(' ');
  const task = () => find(data.tasks, id, t('Task not found'));
  const state = () => find(data.states, id, t('Workflow state not found'));
  const assignee = () => find(data.assignees, id, t('Assignee not found'));
  switch (call) {
    case 'GET tasks':
      return listTasks(data, url.searchParams.get('archived') === 'true');
    case 'POST tasks':
      return createTask(data, body as TaskInput);
    case 'PATCH tasks :id':
      return updateTask(data, task(), body as UpdateTaskInput);
    case 'PATCH tasks :id move':
      return moveTask(data, task(), body as MoveTaskInput);
    case 'POST tasks :id archive':
      return archiveTask(data, task());
    case 'POST tasks :id restore':
      return restoreTask(data, task());
    case 'DELETE tasks :id':
      return removeTask(data, task());
    case 'GET states':
      return data.states.sort(byPosition);
    case 'POST states':
      return createState(data, body as StateInput);
    case 'PATCH states reorder':
      return reorderStates(data, body as ReorderStatesInput);
    case 'PATCH states :id':
      return updateState(data, state(), body as Partial<StateInput>);
    case 'DELETE states :id':
      return removeState(data, state(), (body ?? {}) as DeleteStateInput);
    case 'GET assignees':
      return data.assignees.sort((a, b) =>
        a.name.localeCompare(b.name, locale())
      );
    case 'POST assignees':
      return createAssignee(data, body as AssigneeInput);
    case 'PATCH assignees :id':
      return updateAssignee(assignee(), body as Partial<AssigneeInput>);
    case 'DELETE assignees :id':
      return removeAssignee(data, assignee());
    default:
      throw new Refusal(
        404,
        `The demo does not answer ${method} ${url.pathname}`
      );
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export function answer(path: string, init: RequestInit = {}): Response {
  const method = (init.method ?? 'GET').toUpperCase();
  const url = new URL(path, 'http://demo.invalid');
  if (url.pathname === '/api/auth/session') return json(200, session);
  const data = load();
  let result: unknown;
  try {
    const body: unknown =
      typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
    result = route(data, method, url, body);
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    const { status, message, currentTask } = error;
    return json(status, {
      statusCode: status,
      message,
      ...(currentTask && { currentTask }),
    } satisfies TaskConflictResponse);
  }
  if (method !== 'GET') {
    try {
      save(data);
    } catch {
      return json(507, {
        message: t(
          'This browser has no room left, so the change was not saved.'
        ),
      });
    }
  }
  if (result === undefined) return new Response(null, { status: 204 });
  return json(
    method === 'POST' && !url.pathname.split('/')[3] ? 201 : 200,
    result
  );
}

/** Takes over the calls to `/api`. Everything else still goes to the network. */
export function answerInBrowser(): void {
  const network = window.fetch.bind(window);
  window.fetch = async (input, init) =>
    typeof input === 'string' && input.startsWith('/api/')
      ? answer(input, init)
      : network(input, init);
}
