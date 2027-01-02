import type { DemoData, StoredTask } from './storage';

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
