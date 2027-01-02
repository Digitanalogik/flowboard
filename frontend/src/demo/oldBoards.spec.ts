import { beforeEach, expect, it } from 'vitest';
import type { Priority } from '../types';
import {
  load,
  save,
  STORAGE_KEY,
  type DemoData,
  type StoredTask,
} from './storage';

const FIRST = '2027-01-02T00:24:11.305Z';
const LATER = '2027-01-02T00:31:40.002Z';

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

it('opens an old board without its examples, and keeps the columns', () => {
  saveOld(oldBoard());
  expect(titles()).toEqual([]);
  expect(load().assignees).toEqual([]);
  expect(load().states).toHaveLength(4);
});

it('takes an example away wherever it was moved, also from the archive', () => {
  const board = oldBoard();
  Object.assign(board.tasks[3], { stateId: 'Done', version: 2, position: 1 });
  Object.assign(board.tasks[5], { archivedAt: LATER, version: 2 });
  // The words of the page that was online before the phone layout.
  board.tasks[3].description =
    'Drag the card by its handle, or open it and choose another state.';
  saveOld(board);
  expect(titles()).toEqual([]);
});

it('keeps what a person wrote, in order and without gaps', () => {
  const board = oldBoard();
  // An example that became a real task, a task of their own, and one with the
  // words of an example.
  board.tasks[1].description = 'Poliisilaitos, ajanvaraus netissä';
  board.tasks.push(
    row('Oma tehtävä', '', 'ToDo', 3, { createdAt: LATER }),
    row('Buy coffee', '', 'ToDo', 4, { createdAt: LATER })
  );
  saveOld(board);
  expect(load().tasks.map(({ title, position }) => [title, position])).toEqual([
    ['Renew the passport', 0],
    ['Oma tehtävä', 1],
    ['Buy coffee', 2],
  ]);
  // Alex still has a task. Sam does not.
  expect(load().assignees.map(person => person.name)).toEqual(['Alex']);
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
