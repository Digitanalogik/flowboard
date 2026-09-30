export type Priority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export const PRIORITIES: Priority[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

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
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TaskInput {
  title: string;
  description: string;
  stateId: string;
  assigneeId: string | null;
  priority: Priority;
  dueDate: string | null;
}

export interface Filters {
  search: string;
  stateId: string;
  assigneeId: string;
  priority: string;
}
