import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { InMemorySessionStore } from '../../src/auth/session-store';
import { BoardService } from '../../src/board/board.service';
import type { Role } from '../../src/auth/request-principal';
import type { BoardBackupDto, BoardFileDto } from '../../src/board/board.dto';
import {
  seedAssignee,
  seedTask,
  startResourceHarness,
  type ApiErrorBody,
  type ResourceHarness,
  type StateBody,
  type TaskBody,
} from './support/harness';
import { integrationAppUrl, requestJson } from './support/nest-app';

type BoardFile = BoardFileDto;
const moment = '2026-12-24T18:00:00.000Z';

function column(name: string, position: number) {
  return {
    id: randomUUID(),
    name,
    color: '#123456',
    position,
    isCompletionState: false,
    createdAt: moment,
    updatedAt: moment,
  };
}

function card(stateId: string, title: string, position: number) {
  return {
    id: randomUUID(),
    title,
    description: '',
    stateId,
    assigneeId: null,
    priority: 'MEDIUM' as BoardFile['tasks'][number]['priority'],
    dueDate: null,
    position,
    version: 1,
    archivedAt: null as string | null,
    createdAt: moment,
    updatedAt: moment,
  };
}

function file(change: Partial<BoardFile> = {}): BoardFile {
  return {
    format: 'flowboard',
    version: 1,
    exportedAt: moment,
    states: [column('Only', 0)],
    assignees: [],
    tasks: [],
    ...change,
  };
}

describe('the board as one file', () => {
  let harness: ResourceHarness;
  const call = <T>(method: string, path: string, body?: unknown) =>
    requestJson<T>(harness.app, method, `/api${path}`, body);
  const read = async () => {
    const response = await fetch(
      `${integrationAppUrl(harness.app)}/api/board/export`
    );
    expect(response.status).toBe(200);
    return {
      board: (await response.json()) as BoardFile,
      revision: response.headers.get('x-board-revision') ?? '',
    };
  };
  const exported = async () => (await read()).board;
  async function replace(path: string, revision: string, body?: unknown) {
    const response = await fetch(
      `${integrationAppUrl(harness.app)}/api/board/${path}`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(revision ? { 'x-board-revision': revision } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }
    );
    const text = await response.text();
    return {
      status: response.status,
      body: (text ? JSON.parse(text) : {}) as ApiErrorBody,
    };
  }
  /** Replaces the board as it is right now. */
  const load = async (body: unknown) =>
    replace('import', (await read()).revision, body);
  const backups = async () =>
    (await call<BoardBackupDto[]>('GET', '/board/backups')).body;
  const content = ({ states, assignees, tasks }: BoardFile) => ({
    states,
    assignees,
    tasks,
  });
  /** An import gives new ids, so this compares what the ids point to. */
  const meaning = ({ states, assignees, tasks }: BoardFile) => {
    const column = new Map(states.map(state => [state.id, state.name]));
    const person = new Map(assignees.map(row => [row.id, row.name]));
    return {
      states: states.map(state => ({ ...state, id: '' })),
      assignees: assignees.map(row => ({ ...row, id: '' })),
      tasks: tasks
        .map(({ stateId, assigneeId, ...task }) => ({
          ...task,
          id: '',
          state: column.get(stateId),
          assignee: assigneeId && person.get(assigneeId),
        }))
        .sort((a, b) => (a.title < b.title ? -1 : 1)),
    };
  };

  beforeEach(async () => {
    harness = await startResourceHarness();
  });
  afterEach(async () => {
    await harness?.close();
  });

  it('brings back every field after the board has become another one', async () => {
    const states = (await call<StateBody[]>('GET', '/states')).body;
    const person = await seedAssignee(harness.app, {
      name: 'Väinö Ääkkönen',
      avatarColor: '#abcdef',
    });
    for (const title of ['Maito 🥛', 'Renkaat', 'Arkistoon'])
      await seedTask(harness.app, {
        title,
        description: 'Rivi 1\nRivi 2 "lainaus" \\ {NULL}',
        stateId: states[1].id,
        assigneeId: person.id,
        priority: 'CRITICAL',
        dueDate: '2028-02-29',
      });
    const [, , last] = (await call<TaskBody[]>('GET', '/tasks')).body;
    await call('POST', `/tasks/${last.id}/archive`);
    const before = await exported();
    expect(before.tasks).toHaveLength(3);
    expect(Object.keys(before.tasks[0])).not.toContain('activePosition');

    expect((await load(file())).status).toBe(204);
    expect((await exported()).states.map(state => state.name)).toEqual([
      'Only',
    ]);
    expect((await load(before)).status).toBe(204);
    expect(meaning(await exported())).toEqual(meaning(before));
  });

  it('numbers columns and active cards again, and leaves archived ones', async () => {
    const [left, right] = [column('Left', 7), column('Right', 9)];
    const archived = { ...card(left.id, 'Old', 4), archivedAt: moment };
    const board = file({
      states: [right, left],
      tasks: [
        card(left.id, 'Second', 30),
        card(left.id, 'First', 2),
        archived,
        card(right.id, 'Alone', 5),
      ],
    });
    expect((await load(board)).status).toBe(204);
    const rows = await harness.query(
      `SELECT s."name", s."position" AS "column", t."title", t."position"
       FROM "tasks" t JOIN "workflow_states" s ON s."id" = t."state_id"
       ORDER BY s."position", t."archived_at" NULLS FIRST, t."position"`
    );
    expect(rows).toEqual([
      { name: 'Left', column: 0, title: 'First', position: 0 },
      { name: 'Left', column: 0, title: 'Second', position: 1 },
      { name: 'Left', column: 0, title: 'Old', position: 4 },
      { name: 'Right', column: 1, title: 'Alone', position: 0 },
    ]);
  });

  it('gives every row a new id, so an old page cannot hit the new board', async () => {
    const [state, other] = (await call<StateBody[]>('GET', '/states')).body;
    const person = await seedAssignee(harness.app, { name: 'Somebody' });
    const task = await seedTask(harness.app, {
      title: 'Before',
      stateId: state.id,
      priority: 'LOW',
    });
    const file = await exported();
    // Twice, and without the task in between, as in the review of PR 89.
    expect((await load(file)).status).toBe(204);
    expect((await load({ ...file, tasks: [] })).status).toBe(204);
    expect((await load(file)).status).toBe(204);
    const before = await exported();

    const old = `/tasks/${task.id}`;
    const answers = [
      await call('PATCH', old, { title: 'Old form', expectedVersion: 1 }),
      await call('PATCH', old, { assigneeId: null }),
      await call('PATCH', `${old}/move`, { stateId: other.id, targetIndex: 0 }),
      await call('POST', `${old}/archive`),
      await call('POST', `${old}/restore`),
      await call('DELETE', old),
      await call('DELETE', `/assignees/${person.id}`),
      await call('PATCH', `/assignees/${person.id}`, { name: 'Old' }),
      await call('DELETE', `/states/${state.id}`, {
        moveTasksToStateId: other.id,
      }),
      await call('PATCH', `/states/${state.id}`, { name: 'Old' }),
    ];
    expect(answers.map(({ status }) => status)).toEqual(answers.map(() => 404));
    const invalid = [
      await call('POST', '/tasks', {
        title: 'New',
        stateId: state.id,
        priority: 'LOW',
      }),
      await call('PATCH', '/states/reorder', {
        stateIds: [other.id, state.id],
      }),
    ];
    expect(invalid.map(({ status }) => status)).toEqual([400, 400]);
    expect(content(await exported())).toEqual(content(before));
  });

  it.each<[string, () => Promise<{ status: number }>]>([
    [
      'an edited task',
      async () => {
        const [task] = (await call<TaskBody[]>('GET', '/tasks')).body;
        return call('PATCH', `/tasks/${task.id}`, { title: 'Edited' });
      },
    ],
    [
      'a moved task',
      async () => {
        const [task] = (await call<TaskBody[]>('GET', '/tasks')).body;
        const states = (await call<StateBody[]>('GET', '/states')).body;
        return call('PATCH', `/tasks/${task.id}/move`, {
          stateId: states[2].id,
          targetIndex: 0,
        });
      },
    ],
    ['a new person', () => call('POST', '/assignees', { name: 'New' })],
    [
      'a new column',
      () => call('POST', '/states', { name: 'New', color: '#ffffff' }),
    ],
  ])('asks again when the board got %s after the question', async (_, edit) => {
    const [state] = (await call<StateBody[]>('GET', '/states')).body;
    await seedTask(harness.app, {
      title: 'Before',
      stateId: state.id,
      priority: 'LOW',
    });
    const { revision } = await read();
    expect((await edit()).status).toBeLessThan(300);
    const after = await exported();
    expect((await replace('import', revision, file())).status).toBe(412);
    expect((await replace('import', '', file())).status).toBe(428);
    expect(content(await exported())).toEqual(content(after));
    expect(await backups()).toEqual([]);
  });

  it('loses no edit that races with an import', async () => {
    const [state] = (await call<StateBody[]>('GET', '/states')).body;
    const task = await seedTask(harness.app, {
      title: 'Start',
      stateId: state.id,
      priority: 'LOW',
    });
    const { revision } = await read();
    const edits = Array.from({ length: 8 }, (_, n) => async () => {
      const title = `Edit ${n}`;
      const answer = await call('PATCH', `/tasks/${task.id}`, { title });
      return answer.status === 200;
    });
    const people = Array.from({ length: 8 }, (_, n) => async () => {
      await call('POST', '/assignees', { name: `Person ${n}` });
    });
    const [imported, edited] = await Promise.all([
      replace('import', revision, file()),
      Promise.all(edits.map(edit => edit())),
      Promise.all(people.map(add => add())),
    ]);
    if (imported.status === 204) {
      // The import was first, so no edit was accepted.
      expect(edited).not.toContain(true);
      // A person is on the new board, or else in the copy.
      expect(await backups()).toHaveLength(1);
      const [{ board }] = await harness.query<{ board: BoardFile }>(
        `SELECT "board" FROM "board_backups"`
      );
      const names = [...board.assignees, ...(await exported()).assignees];
      expect(names).toHaveLength(8);
    } else {
      expect(imported.status).toBe(412);
      expect((await exported()).tasks).toHaveLength(1);
    }
  });

  it('keeps the replaced board and brings it back, whatever it holds', async () => {
    const person = await seedAssignee(harness.app, {
      name: 'Väinö',
      // The API takes a colour without its "#".
      avatarColor: 'abcdef',
    });
    const [state] = (await call<StateBody[]>('GET', '/states')).body;
    for (const title of ['😀'.repeat(110), 'Archived'])
      await seedTask(harness.app, {
        title,
        description: 'Rivi 1\nRivi 2 "lainaus"',
        stateId: state.id,
        assigneeId: person.id,
        priority: 'HIGH',
      });
    const last = (await call<TaskBody[]>('GET', '/tasks')).body[1];
    await call('POST', `/tasks/${last.id}/archive`);
    const before = await exported();

    expect((await load(file())).status).toBe(204);
    const [backup] = await backups();
    expect(backup).toMatchObject({ states: 4, assignees: 1, tasks: 2 });
    const stale = await replace(`backups/${backup.id}/restore`, 'old');
    expect(stale.status).toBe(412);

    const restore = async (id: string) =>
      replace(`backups/${id}/restore`, (await read()).revision);
    expect((await restore(randomUUID())).status).toBe(404);
    expect((await restore(backup.id)).status).toBe(204);
    expect(meaning(await exported())).toEqual(meaning(before));
    // The restore can be taken back as well.
    expect((await backups()).map(({ tasks }) => tasks)).toEqual([0, 2]);
  });

  it('keeps the board it just replaced, also after the clock was set back', async () => {
    for (let n = 0; n < 10; n++) await load(file());
    await harness.query(
      `UPDATE "board_backups" SET "created_at" = now() + interval '1 minute'`
    );
    const only = column('Only', 0);
    await load(file({ states: [only], tasks: [card(only.id, 'Mine', 0)] }));
    expect((await load(file())).status).toBe(204);

    const kept = await backups();
    expect(kept.map(({ number }) => number)).toEqual([
      12, 11, 10, 9, 8, 7, 6, 5, 4, 3,
    ]);
    expect(kept[0].tasks).toBe(1);
    const { revision } = await read();
    await replace(`backups/${kept[0].id}/restore`, revision);
    expect((await exported()).tasks.map(({ title }) => title)).toEqual([
      'Mine',
    ]);
  });

  it('takes its own export after an edit of the highest version', async () => {
    const only = column('Only', 0);
    const highest = { ...card(only.id, 'Busy', 0), version: 2 ** 31 - 1 };
    const sent = await load(file({ states: [only], tasks: [highest] }));
    expect(sent.status).toBe(204);
    const [{ id }] = (await call<TaskBody[]>('GET', '/tasks')).body;
    const edit = await call('PATCH', `/tasks/${id}`, { title: 'Edited' });
    expect(edit.status).toBe(200);
    expect((await load(await exported())).status).toBe(204);
    expect((await exported()).tasks[0].title).toBe('Edited');
  });

  it('keeps the ten latest boards', async () => {
    for (let n = 1; n <= 12; n++) {
      const states = Array.from({ length: n }, (_, i) => column(`C${i}`, i));
      expect((await load(file({ states }))).status).toBe(204);
    }
    expect((await backups()).map(({ states }) => states)).toEqual([
      11, 10, 9, 8, 7, 6, 5, 4, 3, 2,
    ]);
  });

  it('refuses a file with a fault and keeps the board', async () => {
    const before = await exported();
    const only = column('Only', 0);
    const task = card(only.id, 'Task', 0);
    const withTask = (change: object) =>
      file({ states: [only], tasks: [{ ...task, ...change }] });
    const faults: [string, unknown, string][] = [
      ['no columns', file({ states: [] }), 'states'],
      ['a list as a column', { ...file(), states: [[]] }, 'states'],
      ['a column in a list', { ...file(), states: [[only]] }, 'states'],
      ['a list as a person', { ...file(), assignees: [[]] }, 'assignees'],
      ['a list as a task', { ...file(), tasks: [[]] }, 'tasks'],
      ['nothing as a task', { ...file(), tasks: [null] }, 'tasks'],
      ['a list as a file', [], ''],
      ['a file in a list', [file()], ''],
      ['another format', { ...file(), format: 'trello' }, 'format'],
      ['a newer version', { ...file(), version: 2 }, 'version'],
      ['an unknown field', { ...file(), look: 1 }, 'look'],
      ['an unknown field in a row', withTask({ secret: 1 }), 'secret'],
      ['an empty title', withTask({ title: '  ' }), 'title'],
      ['a missing field', withTask({ assigneeId: undefined }), 'assigneeId'],
      ['an impossible day', withTask({ dueDate: '2027-02-30' }), 'dueDate'],
      ['a time of no use', withTask({ createdAt: '2027-W01' }), 'createdAt'],
      ['year zero', withTask({ createdAt: `0000${moment.slice(4)}` }), 'creat'],
      ['a huge version', withTask({ version: 2 ** 31 }), 'version'],
      ['30 February', withTask({ createdAt: '2027-02-30T10:00:00Z' }), 'creat'],
      ['an id with a space', withTask({ id: 'a b' }), 'id'],
      ['a NUL character', withTask({ title: 'a\0b' }), 'cannot store'],
      ['an unknown column', withTask({ stateId: randomUUID() }), 'state'],
      ['an unknown person', withTask({ assigneeId: randomUUID() }), 'Assignee'],
      [
        'the same id twice',
        file({ states: [only], tasks: [task, task] }),
        'id',
      ],
      [
        'the same name twice',
        file({ states: [only, column(' ONLY ', 1)] }),
        'same name',
      ],
      [
        'too many cards in a column',
        file({
          states: [only],
          tasks: Array.from({ length: 1001 }, (_, n) => card(only.id, 'T', n)),
        }),
        '1000',
      ],
    ];
    for (const [name, body, reason] of faults) {
      const { status, body: answer } = await load(body);
      expect([name, status]).toEqual([name, 400]);
      expect(String(answer.message)).toContain(reason);
    }
    expect(content(await exported())).toEqual(content(before));
  });

  it('puts the old board back when the database refuses the new one', async () => {
    const before = await exported();
    await harness.query(
      `ALTER TABLE "tasks" ADD CONSTRAINT "chk_test" CHECK ("title" <> 'Refused')`
    );
    const only = column('Only', 0);
    const { status } = await load(
      file({ states: [only], tasks: [card(only.id, 'Refused', 0)] })
    );
    expect(status).toBe(400);
    expect(content(await exported())).toEqual(content(before));
    expect(await backups()).toEqual([]);
  });

  it('stays whole while other people write', async () => {
    const [only, other] = [column('Only', 0), column('Other', 1)];
    const board = file({
      states: [only, other],
      tasks: Array.from({ length: 30 }, (_, n) => card(only.id, `T${n}`, n)),
    });
    expect((await load(board)).status).toBe(204);
    const now = await read();
    const [nowOnly, nowOther] = now.board.states;
    const answers = await Promise.all([
      ...Array.from({ length: 3 }, () =>
        replace('import', now.revision, board)
      ),
      ...now.board.tasks.slice(0, 12).map((task, n) =>
        call('PATCH', `/tasks/${task.id}/move`, {
          stateId: n % 2 ? nowOther.id : nowOnly.id,
          targetIndex: 0,
        })
      ),
      ...Array.from({ length: 6 }, (_, n) =>
        call('POST', '/tasks', {
          title: `New ${n}`,
          stateId: nowOther.id,
          priority: 'LOW',
        })
      ),
      call('POST', '/states', { name: 'Third', color: '#ffffff' }),
      call('POST', '/assignees', { name: 'Somebody' }),
    ]);
    expect(answers.filter(({ status }) => status >= 500)).toEqual([]);
    // One import at the most: the others were asked about another board.
    expect(answers.filter(({ status }) => status === 204).length).toBeLessThan(
      2
    );
    const gaps = await harness.query(
      `SELECT "state_id" FROM "tasks" WHERE "archived_at" IS NULL
       GROUP BY "state_id"
       HAVING MIN("position") <> 0 OR MAX("position") <> COUNT(*) - 1
         OR COUNT(DISTINCT "position") <> COUNT(*)`
    );
    expect(gaps).toEqual([]);
  });

  it('takes a board of several megabytes, and nothing else that large', async () => {
    const states = Array.from({ length: 10 }, (_, n) => column(`C${n}`, n));
    const tasks = Array.from({ length: 10_000 }, (_, n) => ({
      ...card(states[n % 10].id, `Task ${n}`, Math.floor(n / 10)),
      description: 'x'.repeat(300),
    }));
    const big = file({ states, tasks });
    expect(JSON.stringify(big).length).toBeGreaterThan(5_000_000);
    const started = Date.now();
    expect((await load(big)).status).toBe(204);
    // Nginx gives up after 30 s.
    expect(Date.now() - started).toBeLessThan(15_000);
    expect((await exported()).tasks).toHaveLength(10_000);
    // The way back has no limit for a file.
    expect((await load(file())).status).toBe(204);
    const [{ id }] = await backups();
    const { revision } = await read();
    expect((await replace(`backups/${id}/restore`, revision)).status).toBe(204);
    expect((await exported()).tasks).toHaveLength(10_000);

    expect((await call('POST', '/tasks', big)).status).toBe(413);
    expect(
      (await load({ ...big, exportedAt: 'x'.repeat(10_500_000) })).status
    ).toBe(413);
  });
});

describe('the board as one file, with sign-in on', () => {
  let harness: ResourceHarness;
  const previous = process.env.AUTH_MODE;
  beforeAll(async () => {
    process.env.AUTH_MODE = 'enforced';
    harness = await startResourceHarness();
  });
  afterAll(async () => {
    await harness?.close();
    if (previous === undefined) delete process.env.AUTH_MODE;
    else process.env.AUTH_MODE = previous;
  });

  async function send(
    roles: Role[] | null,
    body?: unknown,
    path = body === undefined ? 'export' : 'import'
  ): Promise<number> {
    const headers: Record<string, string> = {};
    if (roles) {
      const store = harness.app.get(InMemorySessionStore, { strict: false });
      const id = store.createSession({
        actorId: 'somebody',
        actorType: 'human',
        roles,
        scopes: [],
        workspaceId: 'default',
        ttlSeconds: 60,
      });
      headers.cookie = `fb_session=${id}; fb_csrf=${store.getSession(id)?.csrfToken}`;
      headers['x-csrf-token'] = store.getSession(id)?.csrfToken ?? '';
    }
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      headers['x-board-revision'] = (
        await harness.app.get(BoardService).export()
      ).revision;
    }
    const response = await fetch(
      `${integrationAppUrl(harness.app)}/api/board/${path}`,
      {
        method: body === undefined ? 'GET' : 'POST',
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }
    );
    await response.text();
    return response.status;
  }

  it('lets a viewer export and only an admin import', async () => {
    expect(await send(null)).toBe(401);
    expect(await send(['viewer'])).toBe(200);
    expect(await send(null, file())).toBe(401);
    expect(await send(['viewer'], file())).toBe(403);
    expect(await send(['viewer', 'member'], file())).toBe(403);
    expect(await send(['viewer', 'member', 'admin'], file())).toBe(204);
  });

  it('shows and restores the replaced boards only to an admin', async () => {
    const admin: Role[] = ['viewer', 'member', 'admin'];
    expect(await send(admin, file())).toBe(204);
    const [{ id }] = await harness.app.get(BoardService).backups();
    const restore = `backups/${id}/restore`;
    expect(await send(null, undefined, 'backups')).toBe(401);
    expect(await send(['viewer', 'member'], undefined, 'backups')).toBe(403);
    expect(await send(admin, undefined, 'backups')).toBe(200);
    expect(await send(null, {}, restore)).toBe(401);
    expect(await send(['viewer', 'member'], {}, restore)).toBe(403);
    expect(await send(admin, {}, restore)).toBe(204);
  });

  it('reads a large body only from an admin', async () => {
    const only = column('Only', 0);
    const large = file({
      states: [only],
      tasks: Array.from({ length: 900 }, (_, n) => ({
        ...card(only.id, `T${n}`, n),
        description: 'x'.repeat(300),
      })),
    });
    expect(await send(null, large)).toBe(413);
    expect(await send(['viewer', 'member'], large)).toBe(413);
    expect(await send(['viewer', 'member', 'admin'], large)).toBe(204);
  });
});
