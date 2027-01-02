import { t } from '../i18n';
import type { Assignee, BoardTask, WorkflowState } from '../types';
import { FIRST_COLUMNS, inThisLanguage } from './columns';
import { inNewLook, withoutExamples } from './oldBoards';

/** A task as it is saved: ids only, like a database row. */
export type StoredTask = BoardTask;

export interface DemoData {
  version: 1;
  /**
   * Missing from a board that an old page saved. Only such a board can still
   * have the examples. An import has the mark from the start.
   */
  look?: 1;
  states: WorkflowState[];
  assignees: Assignee[];
  tasks: StoredTask[];
}

export const STORAGE_KEY = 'flowboard-demo';

/**
 * False when the browser refuses Local Storage, as some private windows and
 * embedded views do. The demo then works until the page is closed.
 */
export const tasksAreKept = ((): boolean => {
  const probe = 'flowboard-demo-probe';
  try {
    localStorage.setItem(probe, probe);
    localStorage.removeItem(probe);
    return true;
  } catch {
    const memory = new Map<string, string>();
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => memory.get(key) ?? null,
        setItem: (key: string, value: string) => void memory.set(key, value),
        removeItem: (key: string) => void memory.delete(key),
      },
    });
    // `api.ts` looks for a sign-in cookie, and such a view refuses that too.
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      value: '',
    });
    return false;
  }
})();

/** `crypto.randomUUID` is missing on plain HTTP, such as a phone on a LAN. */
export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0'));
  return [
    hex.slice(0, 4),
    hex.slice(4, 6),
    hex.slice(6, 8),
    hex.slice(8, 10),
    hex.slice(10),
  ]
    .map(part => part.join(''))
    .join('-');
}

function emptyBoard(): DemoData {
  const now = new Date().toISOString();
  return {
    version: 1,
    states: FIRST_COLUMNS.map(([name, color], position) => ({
      id: newId(),
      name: t(name),
      color,
      position,
      isCompletionState: name === 'Done',
      createdAt: now,
      updatedAt: now,
    })),
    assignees: [],
    tasks: [],
  };
}

function saved(): DemoData | null {
  try {
    return JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? 'null'
    ) as DemoData | null;
  } catch {
    // Unreadable text cannot be repaired, so the board starts empty.
    return null;
  }
}

/** Every request reads the store again, so two open tabs see one board. */
export function load(): DemoData {
  const board = saved();
  // People keep tasks here, so convert an old board in place and leave
  // `version` alone. A page from before the change, still open or cached, would
  // start over from a number that it does not know.
  if (board?.version === 1)
    return board.look === 1 ? board : inNewLook(withoutExamples(board));
  const data = emptyBoard();
  save(data);
  return data;
}

export function save(data: DemoData): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...data, look: 1 }));
}

/** After a change of language. */
export function translateColumns(): void {
  const data = load();
  try {
    save({ ...data, states: inThisLanguage(data.states) });
  } catch {
    // The browser has no room left, so the columns keep their names.
  }
}

/** Empties the board and the archive. Columns and people stay. */
export function deleteTasks(): void {
  save({ ...load(), tasks: [] });
}
