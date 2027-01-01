import type { Assignee, Priority, Task, WorkflowState } from '../types';

/** A task as it is saved: ids only, like a database row. */
export type StoredTask = Omit<Task, 'state' | 'assignee'>;

export interface DemoData {
  version: 1;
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

function inDays(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() + days);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function exampleBoard(): DemoData {
  const now = new Date().toISOString();
  const stamps = { createdAt: now, updatedAt: now };
  const states = (
    [
      ['ToDo', '#64748b'],
      ['In Progress', '#3b82f6'],
      ['Testing', '#a855f7'],
      ['Done', '#22c55e'],
    ] as const
  ).map(([name, color], position) => ({
    id: newId(),
    name,
    color,
    position,
    isCompletionState: name === 'Done',
    ...stamps,
  }));
  const assignees = (
    [
      ['Alex', '#6366f1'],
      ['Sam', '#0d9488'],
    ] as const
  ).map(([name, avatarColor]) => ({
    id: newId(),
    name,
    avatarColor,
    ...stamps,
  }));
  const [alex, sam] = assignees;
  const columns: [string, string, Priority, string | null, number | null][][] =
    [
      [
        [
          'Open this card',
          'Change anything and save. Then reload the page: the change is still here.',
          'HIGH',
          null,
          null,
        ],
        ['Renew the passport', 'Bring two photos.', 'MEDIUM', alex.id, 21],
        ['Buy coffee', '', 'LOW', null, 1],
      ],
      [
        [
          'Move me to Done',
          'Use the Move button on a phone. On a computer, drag the card.',
          'HIGH',
          sam.id,
          2,
        ],
        ['Plan the summer trip', 'Trains first.', 'MEDIUM', alex.id, 30],
      ],
      [['Fix the bike light', 'Ride once in the dark.', 'LOW', sam.id, 4]],
      [['Pay the electricity bill', '', 'CRITICAL', alex.id, -1]],
    ];
  return {
    version: 1,
    states,
    assignees,
    tasks: columns.flatMap((cards, column) =>
      cards.map(
        ([title, description, priority, assigneeId, due], position) => ({
          id: newId(),
          title,
          description,
          stateId: states[column].id,
          assigneeId,
          priority,
          dueDate: due === null ? null : inDays(due),
          position,
          version: 1,
          archivedAt: null,
          ...stamps,
        })
      )
    ),
  };
}

/** Every request reads the store again, so two open tabs see one board. */
export function load(): DemoData {
  try {
    const saved = JSON.parse(
      localStorage.getItem(STORAGE_KEY) ?? 'null'
    ) as DemoData | null;
    // People keep tasks here. A new format has to convert the old one.
    if (saved?.version === 1) return saved;
  } catch {
    // Unreadable text cannot be repaired, so the example board comes back.
  }
  const data = exampleBoard();
  save(data);
  return data;
}

export function save(data: DemoData): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

export function reset(): void {
  save(exampleBoard());
}
