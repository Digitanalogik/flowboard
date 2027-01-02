import { t } from './i18n';
import type { Assignee, BoardFile, BoardTask, WorkflowState } from './types';

/** The backend has the same limits, in `states.dto.ts` and `tasks.service.ts`. */
export const MAX_WORKFLOW_STATES = 50;
export const MAX_ACTIVE_TASKS_PER_COLUMN = 1000;

/** The largest body that the backend and Nginx take for an import. */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** What a file keeps of a board. */
export type BoardRows = Pick<BoardFile, 'states' | 'assignees' | 'tasks'>;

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
export function column(
  { tasks }: Pick<BoardRows, 'tasks'>,
  stateId: string
): BoardTask[] {
  return tasks
    .filter(task => task.archivedAt === null && task.stateId === stateId)
    .sort(byPosition);
}

/** The rows are the saved ones, so nothing gets lost. */
export function toFile(
  { states, assignees, tasks }: BoardRows,
  product: string,
  now = new Date()
): { name: string; text: string } {
  const file: BoardFile = {
    format: 'flowboard',
    version: 1,
    exportedAt: now.toISOString(),
    states,
    assignees,
    tasks,
  };
  const pad = (value: number) => String(value).padStart(2, '0');
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return {
    name: `${product}-${day}.json`,
    // Without line breaks, so the file is as large as the import that sends it.
    text: JSON.stringify(file),
  };
}

// The limits follow the backend's `board.dto.ts`, so that whatever a server
// exports can be read here, and whatever passes here is taken by a server.
const MAX_COUNT = 1_000_000_000;
type Check = (value: unknown) => boolean;
const matches =
  (pattern: RegExp): Check =>
  value =>
    typeof value === 'string' && pattern.test(value);
/** As `validator` counts: an emoji is one, also with a variant mark. */
const lengthOf = (text: string) =>
  text.length -
  (text.match(/[^\uFE0F\uFE0E][\uFE0F\uFE0E]/g) ?? []).length -
  (text.match(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g) ?? []).length;
const isText =
  (shortest: number, longest: number): Check =>
  value =>
    typeof value === 'string' &&
    lengthOf(value) >= shortest &&
    lengthOf(value) <= longest;
const isWhole =
  (smallest: number, largest: number): Check =>
  value =>
    Number.isInteger(value) &&
    (value as number) >= smallest &&
    (value as number) <= largest;
const isMoment: Check = value => {
  if (
    typeof value !== 'string' ||
    !/^(?!0000)\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,6})?Z$/.test(value)
  )
    return false;
  // `Date` reads 30 February as 2 March.
  const date = new Date(value);
  return (
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 19) === value.slice(0, 19)
  );
};
const isDay: Check = value => isMoment(`${value}T00:00:00Z`);
const isId = matches(/^[\w-]{1,64}$/);
const isColor = matches(/^#?([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i);
const orNull =
  (check: Check): Check =>
  value =>
    value === null || check(value);

// `satisfies` stops the build when a row gets a field that is not here.
const STATE = {
  id: isId,
  name: isText(1, 100),
  color: isColor,
  position: isWhole(0, MAX_COUNT),
  isCompletionState: value => typeof value === 'boolean',
  createdAt: isMoment,
  updatedAt: isMoment,
} satisfies Record<keyof WorkflowState, Check>;
const ASSIGNEE = {
  id: isId,
  name: isText(1, 120),
  avatarColor: isColor,
  createdAt: isMoment,
  updatedAt: isMoment,
} satisfies Record<keyof Assignee, Check>;
const TASK = {
  id: isId,
  title: isText(1, 200),
  description: isText(0, 20_000),
  stateId: isId,
  assigneeId: orNull(isId),
  priority: matches(/^(LOW|MEDIUM|HIGH|CRITICAL)$/),
  dueDate: orNull(isDay),
  position: isWhole(0, MAX_COUNT),
  version: isWhole(1, 2_147_483_647),
  archivedAt: orNull(isMoment),
  createdAt: isMoment,
  updatedAt: isMoment,
} satisfies Record<keyof BoardTask, Check>;

/**
 * Trims names as the backend does, gives a colour the "#" CSS needs, and leaves
 * a version room to grow.
 */
function normal(field: string, value: unknown): unknown {
  if (field === 'version' && TASK.version(value))
    return Math.min(value as number, MAX_COUNT);
  if (typeof value !== 'string') return value;
  if (field === 'name' || field === 'title') return value.trim();
  return /color$/i.test(field) && isColor(value)
    ? `#${value.replace('#', '')}`
    : value;
}

function readRows<Row extends { id: string }>(
  file: Record<string, unknown>,
  list: string,
  fields: Record<string, Check>
): Row[] {
  const values = file[list];
  if (!Array.isArray(values))
    throw new Error(t('The list "{list}" is missing.', { list }));
  const ids = new Set<unknown>();
  return values.map((value: Record<string, unknown> | null, index) => {
    // Only the known fields are taken from the file.
    const row: Record<string, unknown> = {};
    for (const [field, isValid] of Object.entries(fields)) {
      row[field] = normal(field, value?.[field]);
      if (!isValid(row[field]))
        throw new Error(
          t('{place} is missing or has a wrong value.', {
            place: `${list}[${index}].${field}`,
          })
        );
    }
    if (ids.has(row.id))
      throw new Error(
        t('{place} is not unique.', { place: `${list}[${index}].id` })
      );
    ids.add(row.id);
    return row as unknown as Row;
  });
}

/** Reads a file that Export wrote, or throws an error that says what is wrong. */
export function fromFile(text: string): BoardFile {
  let file: Partial<Record<keyof BoardFile, unknown>> | null;
  try {
    file = JSON.parse(text) as typeof file;
  } catch {
    throw new Error(t('The file is not JSON.'));
  }
  if (file?.format !== 'flowboard')
    throw new Error(t('The file is not an exported board.'));
  if (file.version !== 1)
    throw new Error(
      t('The file comes from a newer version. Reload this page.')
    );
  const board: BoardFile = {
    format: 'flowboard',
    version: 1,
    exportedAt: isMoment(file.exportedAt)
      ? (file.exportedAt as string)
      : new Date().toISOString(),
    states: readRows<WorkflowState>(file, 'states', STATE),
    assignees: readRows<Assignee>(file, 'assignees', ASSIGNEE),
    tasks: readRows<BoardTask>(file, 'tasks', TASK),
  };

  const { states, assignees, tasks } = board;
  if (states.length < 1 || states.length > MAX_WORKFLOW_STATES)
    throw new Error(
      t('A board has 1 to {max} columns.', { max: MAX_WORKFLOW_STATES })
    );
  const names = new Set(states.map(state => state.name.toLowerCase()));
  if (names.size < states.length)
    throw new Error(t('Two columns have the same name.'));
  const has = (rows: { id: string }[], id: string) =>
    rows.some(row => row.id === id);
  tasks.forEach(({ stateId, assigneeId }, index) => {
    if (!has(states, stateId))
      throw new Error(
        t('{place} is not a column in the file.', {
          place: `tasks[${index}].stateId`,
        })
      );
    if (assigneeId !== null && !has(assignees, assigneeId))
      throw new Error(
        t('{place} is nobody in the file.', {
          place: `tasks[${index}].assigneeId`,
        })
      );
  });
  renumber(states.sort(byPosition));
  for (const state of states) {
    const active = column(board, state.id);
    if (active.length > MAX_ACTIVE_TASKS_PER_COLUMN)
      throw new Error(
        t('"{state}" has more than {max} tasks.', {
          state: state.name,
          max: MAX_ACTIVE_TASKS_PER_COLUMN,
        })
      );
    renumber(active);
  }
  return board;
}
