import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { toFile } from '../boardFile';
import { ManageBoard } from './ManageBoard';
import { load, save, type StoredTask } from './storage';

const onReplaced = vi.fn();
const show = () =>
  render(
    <ManageBoard
      languageSwitch={null}
      onClose={vi.fn()}
      onReplaced={onReplaced}
    />
  );
const press = (name: string) =>
  fireEvent.click(screen.getByRole('button', { name }));
const titles = () => load().tasks.map(task => task.title);

function addTask(title: string, archivedAt: string | null = null) {
  const board = load();
  const now = '2027-01-02T00:40:00.000Z';
  const task: StoredTask = {
    id: title.replaceAll(' ', '-'),
    title,
    description: '',
    stateId: board.states[0].id,
    assigneeId: null,
    priority: 'LOW',
    dueDate: null,
    position: board.tasks.length,
    version: 1,
    archivedAt,
    createdAt: now,
    updatedAt: now,
  };
  save({ ...board, tasks: [...board.tasks, task] });
}

function pick(text: string) {
  fireEvent.change(screen.getByLabelText('Board file'), {
    target: { files: [new File([text], 'board.json')] },
  });
}

beforeEach(() => {
  localStorage.clear();
  onReplaced.mockClear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('resets the tasks only after a yes', () => {
  addTask('On the board');
  addTask('In the archive', '2027-01-02T00:41:00.000Z');
  show();
  press('Reset');
  expect(screen.getByText('Delete 2 tasks?')).toBeVisible();
  press('Keep my tasks');
  expect(titles()).toHaveLength(2);

  press('Reset');
  press('Delete tasks');
  expect(titles()).toEqual([]);
  expect(load().states).toHaveLength(4);
  expect(onReplaced).toHaveBeenCalledOnce();
});

it('has nothing to reset on an empty board', () => {
  show();
  expect(screen.getByRole('button', { name: 'Reset' })).toBeDisabled();
});

it('replaces the board with the one in a file, after a yes', async () => {
  addTask('From the file');
  const { text } = toFile(load(), 'todoviestin');
  localStorage.clear();
  addTask('Here now');
  show();

  pick(text);
  expect(await screen.findByText('Replace this board?')).toBeVisible();
  expect(
    screen.getByText(/The file has 1 task, 4 columns and 0 people\./)
  ).toHaveTextContent('also its 1 task.');
  press('Keep this board');
  expect(titles()).toEqual(['Here now']);

  pick(text);
  await screen.findByText('Replace this board?');
  press('Replace');
  expect(titles()).toEqual(['From the file']);
  expect(onReplaced).toHaveBeenCalledOnce();
});

it('keeps every row of a file, also one that looks like an old example', async () => {
  const board = load();
  const at = board.states[0].createdAt;
  addTask('Buy coffee');
  addTask('Regular task');
  const { text } = toFile(
    {
      ...board,
      assignees: [
        {
          id: 'alex',
          name: 'Alex',
          avatarColor: '#6366f1',
          createdAt: at,
          updatedAt: at,
        },
      ],
      tasks: load().tasks.map(task => ({ ...task, createdAt: at })),
    },
    'flowboard'
  );
  localStorage.clear();
  show();
  pick(text);
  await screen.findByText('Replace this board?');
  press('Replace');
  expect(titles()).toEqual(['Buy coffee', 'Regular task']);
  expect(load().assignees.map(person => person.name)).toEqual(['Alex']);
  // What a later change writes and a later export reads.
  save(load());
  expect(titles()).toEqual(['Buy coffee', 'Regular task']);
});

it('says why a file was not imported, and changes nothing', async () => {
  addTask('Here now');
  show();
  pick('Hei!');
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Nothing was imported. The file is not JSON.'
  );
  expect(titles()).toEqual(['Here now']);
  expect(onReplaced).not.toHaveBeenCalled();
});

it('keeps the old board when the browser has no room for the new one', async () => {
  addTask('From the file');
  const { text } = toFile(load(), 'todoviestin');
  show();
  pick(text);
  await screen.findByText('Replace this board?');
  const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError');
  });
  press('Replace');
  full.mockRestore();
  await waitFor(() =>
    expect(screen.getByRole('alert')).toHaveTextContent('no room')
  );
  expect(titles()).toEqual(['From the file']);
  expect(onReplaced).not.toHaveBeenCalled();
});
