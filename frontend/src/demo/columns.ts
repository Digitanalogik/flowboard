import { t } from '../i18n';
import { fi } from '../i18n/fi';
import type { WorkflowState } from '../types';
import type { DemoData, StoredTask } from './storage';

/** The columns of a new installation (`InitialSchema.ts`). */
export const FIRST_COLUMNS = [
  ['ToDo', '#6b7280'],
  ['In Progress', '#f59e0b'],
  ['Testing', '#c47a45'],
  ['Done', '#22c55e'],
] as const;

/** Names from the list above follow the language. A person's own ones stay. */
export function inThisLanguage(states: WorkflowState[]): WorkflowState[] {
  const taken = new Set(states.map(state => state.name.toLowerCase()));
  return states.map(state => {
    const first = FIRST_COLUMNS.find(
      ([name]) => state.name === name || state.name === fi[name]
    );
    const name = first ? t(first[0]) : state.name;
    return taken.has(name.toLowerCase()) ? state : { ...state, name };
  });
}

export function byPosition(
  a: { position: number },
  b: { position: number }
): number {
  return a.position - b.position;
}

export function renumber(rows: { position: number }[]): void {
  rows.forEach((row, index) => {
    row.position = index;
  });
}

/** The tasks of one column on the board, in order. */
export function column(data: DemoData, stateId: string): StoredTask[] {
  return data.tasks
    .filter(task => task.archivedAt === null && task.stateId === stateId)
    .sort(byPosition);
}
