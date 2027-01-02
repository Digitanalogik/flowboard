import { beforeEach, describe, expect, it } from 'vitest';
import type { Assignee, Task, WorkflowState } from './types';
import { fromFile, toFile } from './boardFile';
import { answer } from './demo/server';
import { load } from './demo/storage';

async function call<Body>(
  method: string,
  path: string,
  input?: unknown
): Promise<Body> {
  const response = answer(`/api${path}`, {
    method,
    ...(input === undefined ? {} : { body: JSON.stringify(input) }),
  });
  return (await response.json()) as Body;
}

beforeEach(async () => {
  localStorage.clear();
  const [todo, doing] = await call<WorkflowState[]>('GET', '/states');
  const person = await call<Assignee>('POST', '/assignees', {
    name: 'Väinö Ääkkönen',
  });
  for (const title of ['Osta maitoa 🥛', 'Renkaat', 'Arkistoitava'])
    await call('POST', '/tasks', {
      title,
      description: 'Rivi 1\nRivi 2 <b>"lainaus"</b>',
      stateId: title === 'Renkaat' ? doing.id : todo.id,
      assigneeId: person.id,
      priority: 'HIGH',
      dueDate: '2027-02-28',
    });
  const tasks = await call<Task[]>('GET', '/tasks');
  const old = tasks.find(task => task.title === 'Arkistoitava');
  await call('POST', `/tasks/${old?.id}/archive`);
});

it('reads back exactly what it wrote', () => {
  const { name, text } = toFile(
    load(),
    'todoviestin',
    new Date(2027, 0, 2, 2, 40)
  );
  expect(name).toBe('todoviestin-2027-01-02.json');
  const { states, assignees, tasks } = load();
  expect(tasks).toHaveLength(3);
  expect(fromFile(text)).toMatchObject({ states, assignees, tasks });
});

/** The exported board with one change, as text. */
function changed(change: (file: Record<string, never>) => void): string {
  const file = JSON.parse(toFile(load(), 'flowboard').text) as Record<
    string,
    never
  >;
  change(file);
  return JSON.stringify(file);
}
type Rows = { [list: string]: { [field: string]: unknown }[] };
const edit = (change: (rows: Rows) => void) =>
  changed(file => change(file as unknown as Rows));

describe('a file that is not a whole board', () => {
  it.each([
    ['text', 'Hei!', 'not JSON'],
    ['another JSON file', '{"name":"flowboard-frontend"}', 'not an exported'],
    ['an empty JSON file', 'null', 'not an exported'],
    [
      'a later format',
      '{"format":"flowboard","version":2}',
      'from a newer version',
    ],
  ])('says so for %s', (_, text, reason) => {
    expect(() => fromFile(text)).toThrow(reason);
  });

  it.each<[string, (rows: Rows) => unknown, string]>([
    ['a missing list', rows => delete rows.tasks, '"tasks" is missing'],
    ['no columns', rows => (rows.states = []), '1 to 50 columns'],
    [
      'two columns with one name',
      rows => (rows.states[1].name = 'TODO'),
      'same name',
    ],
    ['an empty row', rows => rows.tasks.push(null as never), 'tasks[3].id'],
    ['no title', rows => (rows.tasks[1].title = '  '), 'tasks[1].title'],
    [
      'a long title',
      rows => (rows.tasks[0].title = 'a'.repeat(201)),
      'tasks[0].title',
    ],
    [
      'an unknown priority',
      rows => (rows.tasks[0].priority = 'URGENT'),
      'tasks[0].priority',
    ],
    [
      'a date that does not exist',
      rows => (rows.tasks[0].dueDate = '2027-13-01'),
      'tasks[0].dueDate',
    ],
    [
      'a colour that is a style',
      rows => (rows.states[0].color = 'url(https://example.com/x)'),
      'states[0].color',
    ],
    [
      'the same task twice',
      rows => rows.tasks.push(rows.tasks[0]),
      'tasks[3].id is not unique',
    ],
    [
      'a task without its column',
      rows => (rows.tasks[0].stateId = 'gone'),
      'tasks[0].stateId is not a column',
    ],
    [
      'a task without its person',
      rows => (rows.assignees = []),
      'tasks[0].assigneeId is nobody',
    ],
    [
      'a column with too many tasks',
      rows => {
        for (let index = 0; index < 1000; index++)
          rows.tasks.push({ ...rows.tasks[0], id: `more-${index}` });
      },
      'more than 1000 tasks',
    ],
  ])('names the fault: %s', (_, change, reason) => {
    expect(() => fromFile(edit(change))).toThrow(reason);
  });
});

it('closes the gaps and drops what it does not know', () => {
  const board = fromFile(
    edit(rows => {
      rows.states.reverse();
      rows.states.forEach((state, index) => (state.position = index * 10));
      rows.tasks[0].position = 7;
      rows.tasks[0].onclick = 'alert(1)';
    })
  );
  expect(board.states.map(({ name, position }) => [name, position])).toEqual([
    ['Done', 0],
    ['Testing', 1],
    ['In Progress', 2],
    ['ToDo', 3],
  ]);
  expect(board.tasks[0].position).toBe(0);
  expect(board.tasks[0]).not.toHaveProperty('onclick');
});

it('reads whatever a server takes', () => {
  const board = fromFile(
    edit(rows => {
      rows.tasks[0].title = '😀'.repeat(110);
      rows.tasks[1].title = '✔️'.repeat(150);
      rows.tasks[2].title = ` ${'a'.repeat(200)} `;
      rows.states[0].color = 'ABCDEF';
      rows.states[1].color = '#abcd';
      rows.tasks[0].version = 2 ** 31 - 1;
    })
  );
  expect(board.tasks.map(task => task.title.length)).toEqual([220, 300, 200]);
  // Room for the edits to come, so the next export is still a valid file.
  expect(board.tasks[0].version).toBe(1_000_000_000);
  // CSS needs the "#".
  expect(board.states[0].color).toBe('#ABCDEF');
  expect(board.states[1].color).toBe('#abcd');
});

it.each<[string, string, unknown]>([
  ['a title of 201 emoji', 'title', '😀'.repeat(201)],
  ['30 February', 'dueDate', '2027-02-30'],
  ['30 February as a time', 'createdAt', '2027-02-30T10:00:00.000Z'],
  ['a day as a time', 'createdAt', '2027-02-28'],
  ['a local time', 'updatedAt', '2027-02-28T10:00:00'],
  ['a huge version', 'version', 2 ** 31],
])('refuses what a server refuses: %s', (_, field, value) => {
  expect(() => fromFile(edit(rows => (rows.tasks[0][field] = value)))).toThrow(
    `tasks[0].${field}`
  );
});
