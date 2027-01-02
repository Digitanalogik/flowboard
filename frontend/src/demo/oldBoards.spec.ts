import { beforeEach, expect, it } from 'vitest';
import type { Priority } from '../types';
import {
  load,
  save,
  STORAGE_KEY,
  translateColumns,
  type DemoData,
  type StoredTask,
} from './storage';

const FIRST = '2027-01-02T00:24:11.305Z';

function row(
  title: string,
  description: string,
  stateId: string,
  position: number,
  changes: Partial<StoredTask> = {}
): StoredTask {
  return {
    id: `${title}-${position}`,
    title,
    description,
    stateId,
    assigneeId: null,
    priority: 'LOW' as Priority,
    dueDate: null,
    position,
    version: 1,
    archivedAt: null,
    createdAt: FIRST,
    updatedAt: FIRST,
    ...changes,
  };
}

/** A board as the first version of the page saved it. */
function oldBoard(): DemoData {
  const stamps = { createdAt: FIRST, updatedAt: FIRST };
  return {
    version: 1,
    states: ['ToDo', 'In Progress', 'Testing', 'Done'].map(
      (name, position) => ({
        id: name,
        name,
        color: '#64748b',
        position,
        isCompletionState: name === 'Done',
        ...stamps,
      })
    ),
    assignees: ['Alex', 'Sam'].map(name => ({
      id: name,
      name,
      avatarColor: '#6366f1',
      ...stamps,
    })),
    tasks: [
      row(
        'Open this card',
        'Change anything and save. Then reload the page: the change is still here.',
        'ToDo',
        0
      ),
      row('Renew the passport', 'Bring two photos.', 'ToDo', 1, {
        assigneeId: 'Alex',
      }),
      row('Buy coffee', '', 'ToDo', 2),
      row(
        'Move me to Done',
        'Use the Move button on a phone. On a computer, drag the card.',
        'In Progress',
        0,
        { assigneeId: 'Sam' }
      ),
      row('Plan the summer trip', 'Trains first.', 'In Progress', 1, {
        assigneeId: 'Alex',
      }),
      row('Fix the bike light', 'Ride once in the dark.', 'Testing', 0, {
        assigneeId: 'Sam',
      }),
      row('Pay the electricity bill', '', 'Done', 0, { assigneeId: 'Alex' }),
    ],
  };
}

/** As an old page wrote it, without the mark that `save` leaves. */
const saveOld = (board: DemoData) =>
  localStorage.setItem(STORAGE_KEY, JSON.stringify(board));
const titles = () => load().tasks.map(task => task.title);

beforeEach(() => localStorage.clear());

it('keeps every row of an old board, also after a change of language', () => {
  saveOld(oldBoard());
  const before = titles();
  expect(before).toContain('Buy coffee');
  translateColumns();
  expect(titles()).toEqual(before);
  expect(load().assignees.map(person => person.name)).toEqual(['Alex', 'Sam']);
});

it('leaves `version` alone, because an old page starts over from a new one', () => {
  saveOld(oldBoard());
  save(load());
  expect(
    (JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '') as DemoData).version
  ).toBe(1);
});

it('gives the first columns the new colours once', () => {
  const board = oldBoard();
  board.states[0].color = '#64748b';
  board.states[1].color = '#3b82f6';
  // A colour that somebody chose.
  board.states[2].color = '#123456';
  board.states[3].color = '#22c55e';
  saveOld(board);
  const colors = () => load().states.map(state => state.color);
  expect(colors()).toEqual(['#6b7280', '#f59e0b', '#123456', '#22c55e']);

  const changed = load();
  changed.states[1].color = '#3b82f6';
  save(changed);
  expect(colors()[1]).toBe('#3b82f6');
});
