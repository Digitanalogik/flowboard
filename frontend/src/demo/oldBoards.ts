import { column, renumber } from '../boardFile';
import { inThisLanguage } from './columns';
import type { DemoData } from './storage';

// The first version of this page, on 2027-01-02, started with these tasks and
// people. Browsers that opened it still have them saved.
const TASKS: [title: string, description: string][] = [
  [
    'Open this card',
    'Change anything and save. Then reload the page: the change is still here.',
  ],
  ['Renew the passport', 'Bring two photos.'],
  ['Buy coffee', ''],
  [
    'Move me to Done',
    'Drag the card by its handle, or open it and choose another state.',
  ],
  [
    'Move me to Done',
    'Use the Move button on a phone. On a computer, drag the card.',
  ],
  ['Plan the summer trip', 'Trains first.'],
  ['Fix the bike light', 'Ride once in the dark.'],
  ['Pay the electricity bill', ''],
];
const PEOPLE = ['Alex', 'Sam'];

/**
 * Takes the examples away and leaves everything a person wrote: their own
 * tasks, also one with the same words, and an example with a new title or
 * description. The examples were saved in the same moment as the columns,
 * which no task added by hand is.
 */
export function withoutExamples(data: DemoData): DemoData {
  const firstSave = new Set(data.states.map(state => state.createdAt));
  const tasks = data.tasks.filter(
    task =>
      !firstSave.has(task.createdAt) ||
      !TASKS.some(
        ([title, description]) =>
          title === task.title && description === task.description
      )
  );
  const assignees = data.assignees.filter(
    person =>
      !firstSave.has(person.createdAt) ||
      !PEOPLE.includes(person.name) ||
      tasks.some(task => task.assigneeId === person.id)
  );
  const board = { ...data, tasks, assignees };
  for (const state of board.states) renumber(column(board, state.id));
  return board;
}

const NEW_COLORS = new Map([
  ['#64748b', '#6b7280'],
  ['#3b82f6', '#f59e0b'],
  ['#a855f7', '#c47a45'],
]);

/**
 * The colours and the language of Todoviestin for the columns that the page
 * itself made. Only for a board without the mark `look`, so a person can still
 * choose an old one afterwards.
 */
export function inNewLook(data: DemoData): DemoData {
  return {
    ...data,
    states: inThisLanguage(data.states).map(state => ({
      ...state,
      color: NEW_COLORS.get(state.color) ?? state.color,
    })),
  };
}
