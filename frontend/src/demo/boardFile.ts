import { t } from '../i18n';
import type { Assignee, WorkflowState } from '../types';
import { byPosition, column, renumber } from './columns';
import { MAX_ACTIVE_TASKS_PER_COLUMN, MAX_WORKFLOW_STATES } from './server';
import type { DemoData, StoredTask } from './storage';

/** What Export writes. The rows are the saved ones, so nothing gets lost. */
export interface BoardFile {
  format: 'flowboard';
  version: 1;
  exportedAt: string;
  states: WorkflowState[];
  assignees: Assignee[];
  tasks: StoredTask[];
}

export function toFile(
  { states, assignees, tasks }: DemoData,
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
    name: `todoviestin-${day}.json`,
    text: `${JSON.stringify(file, null, 2)}\n`,
  };
}

// The limits follow the backend's `*.dto.ts`.
type Check = (value: unknown) => boolean;
const matches =
  (pattern: RegExp): Check =>
  value =>
    typeof value === 'string' && pattern.test(value);
const isText =
  (shortest: number, longest: number): Check =>
  value =>
    typeof value === 'string' &&
    value.trim().length >= shortest &&
    value.length <= longest;
const isWhole =
  (smallest: number): Check =>
  value =>
    Number.isSafeInteger(value) && (value as number) >= smallest;
const isMoment: Check = value =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value));
const isDay: Check = value =>
  matches(/^\d{4}-\d{2}-\d{2}$/)(value) && isMoment(value);
const isId = matches(/^[\w-]{1,64}$/);
const isColor = matches(/^#([\da-f]{3,4}){1,2}$/i);
const orNull =
  (check: Check): Check =>
  value =>
    value === null || check(value);

// `satisfies` stops the build when a row gets a field that is not here.
const STATE = {
  id: isId,
  name: isText(1, 100),
  color: isColor,
  position: isWhole(0),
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
  position: isWhole(0),
  version: isWhole(1),
  archivedAt: orNull(isMoment),
  createdAt: isMoment,
  updatedAt: isMoment,
} satisfies Record<keyof StoredTask, Check>;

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
      row[field] = value?.[field];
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
    exportedAt: isMoment(file.exportedAt) ? (file.exportedAt as string) : '',
    states: readRows<WorkflowState>(file, 'states', STATE),
    assignees: readRows<Assignee>(file, 'assignees', ASSIGNEE),
    tasks: readRows<StoredTask>(file, 'tasks', TASK),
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
    const active = column({ version: 1, states, assignees, tasks }, state.id);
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
