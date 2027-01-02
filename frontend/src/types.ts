export type Priority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface WorkflowState {
  id: string;
  name: string;
  color: string;
  position: number;
  isCompletionState: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Assignee {
  id: string;
  name: string;
  avatarColor: string;
  createdAt: string;
  updatedAt: string;
}

export interface Task {
  id: string;
  title: string;
  description: string;
  stateId: string;
  state: WorkflowState;
  assigneeId: string | null;
  assignee: Assignee | null;
  priority: Priority;
  dueDate: string | null;
  position: number;
  version: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A task as a file or a database row has it: ids only. */
export type BoardTask = Omit<Task, 'state' | 'assignee'>;

/** A whole board in one file, for the server and for the browser version. */
export interface BoardFile {
  format: 'flowboard';
  version: 1;
  exportedAt: string;
  states: WorkflowState[];
  assignees: Assignee[];
  tasks: BoardTask[];
}

export interface StateInput {
  name: string;
  color: string;
  isCompletionState?: boolean;
}

export interface ReorderStatesInput {
  stateIds: string[];
}

export interface DeleteStateInput {
  moveTasksToStateId?: string;
}

export interface AssigneeInput {
  name: string;
  avatarColor?: string;
}

export interface MoveTaskInput {
  stateId: string;
  targetIndex: number;
}

export interface TaskInput {
  title: string;
  description?: string;
  stateId: string;
  assigneeId?: string | null;
  priority: Priority;
  dueDate?: string | null;
}

export interface UpdateTaskInput extends Partial<TaskInput> {
  expectedVersion?: number;
}

export interface TaskConflictResponse {
  statusCode: number;
  message: string | string[];
  error?: string;
  currentTask?: Task;
}

export interface Filters {
  search: string;
  stateId: string;
  assigneeId: string;
  priority: string;
}

/** A board that an import replaced. The server keeps the latest ones. */
export interface BoardBackup {
  id: string;
  /** Their order, because a clock can be set back. */
  number: number;
  createdAt: string;
  states: number;
  assignees: number;
  tasks: number;
}

export type AuthMode = 'disabled_trusted_lan' | 'enforced';
export type Role = 'viewer' | 'member' | 'admin';

export interface SessionPrincipal {
  actorId: string;
  actorType: 'human' | 'service';
  roles: Role[];
  scopes: string[];
  workspaceId: string;
  email?: string;
}

export interface SessionInfo {
  authenticated: boolean;
  mode: AuthMode;
  principal: SessionPrincipal | null;
}
