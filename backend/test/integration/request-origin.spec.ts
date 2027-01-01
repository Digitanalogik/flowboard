import { messageOf, rawRequest, type RawAnswer } from '../support/raw-request';
import {
  seedState,
  seedTask,
  startResourceHarness,
  uniqueName,
  type ResourceHarness,
  type StateBody,
  type TaskBody,
} from './support/harness';
import { integrationAppUrl } from './support/nest-app';

/** An address that no setting lists, as on most boards in a home network. */
const BOARD = '192.0.2.10:30080';
const OTHER_SITE = 'http://other.example';
const JSON_TYPE = { 'content-type': 'application/json' };

/**
 * The matrix of hosts, origins and body types is in `test/request-origin.spec.ts`.
 * This suite shows on the real app that a refusal leaves the data alone, and
 * that the board and its probes still work.
 */
describe('requests from other websites', () => {
  let harness: ResourceHarness;
  let state: StateBody;
  let task: TaskBody;

  function send(
    method: string,
    path: string,
    headers: Record<string, string>,
    body?: string | object
  ): Promise<RawAnswer> {
    const port = Number(new URL(integrationAppUrl(harness.app)).port);
    return rawRequest(port, {
      method,
      path,
      headers,
      body: typeof body === 'object' ? JSON.stringify(body) : body,
    });
  }

  /** Everything a request could change, straight from the database. */
  async function data(): Promise<unknown> {
    return {
      states: await harness.query('SELECT * FROM workflow_states ORDER BY id'),
      assignees: await harness.query('SELECT * FROM assignees ORDER BY id'),
      tasks: await harness.query('SELECT * FROM tasks ORDER BY id'),
    };
  }

  beforeAll(async () => {
    harness = await startResourceHarness();
    state = await seedState(harness.app, {
      name: uniqueName('Column'),
      color: '#123456',
    });
    task = await seedTask(harness.app, {
      title: 'made-up task',
      stateId: state.id,
      priority: 'LOW',
    });
  });

  afterAll(async () => {
    await harness?.close();
  });

  it('changes nothing for a page on another website', async () => {
    const before = await data();
    const from = { host: BOARD, origin: OTHER_SITE };
    const form = 'application/x-www-form-urlencoded';
    const fields = 'name=planted&color=%23ff0000';
    const answers = [
      await send(
        'POST',
        '/api/states',
        { ...from, 'content-type': form },
        fields
      ),
      // Needs no body and therefore no preflight either.
      await send('POST', `/api/tasks/${task.id}/archive`, from),
      await send('DELETE', `/api/tasks/${task.id}`, from),
      await send(
        'PATCH',
        `/api/tasks/${task.id}`,
        { ...from, ...JSON_TYPE },
        { title: 'changed' }
      ),
    ];
    expect(answers.map(({ status }) => status)).toEqual([403, 403, 403, 403]);
    expect(await data()).toEqual(before);
  });

  it('never reads form fields, whoever sends them', async () => {
    const before = await data();
    const headers = {
      host: BOARD,
      'content-type': 'application/x-www-form-urlencoded',
    };
    const fields = 'name=planted&color=%23ff0000';
    const answer = await send('POST', '/api/states', headers, fields);
    expect(answer.status).toBe(415);
    expect(await data()).toEqual(before);
  });

  it('shows and changes nothing under a foreign host name', async () => {
    const before = await data();
    // The browser sees one origin here, so this page may send anything.
    const page = {
      host: 'other.example:30080',
      origin: 'http://other.example:30080',
    };
    const column = { name: 'planted', color: '#ff0000' };
    const answers = [
      await send('GET', '/api/tasks', page),
      await send('GET', `/api/tasks/${task.id}`, page),
      await send('POST', '/api/states', { ...page, ...JSON_TYPE }, column),
      await send('DELETE', `/api/tasks/${task.id}`, page),
    ];
    for (const answer of answers) {
      expect(answer.status).toBe(421);
      expect(messageOf(answer)).toContain('CORS_ORIGINS');
      expect(JSON.stringify(answer.body)).not.toContain('made-up task');
    }
    expect(await data()).toEqual(before);
  });

  it('lets the board itself read and write', async () => {
    const page = { host: BOARD, origin: `http://${BOARD}` };
    const created = await send(
      'POST',
      '/api/tasks',
      { ...page, ...JSON_TYPE },
      { title: 'from the board', stateId: state.id, priority: 'LOW' }
    );
    expect(created.status).toBe(201);
    const path = `/api/tasks/${(created.body as TaskBody).id}`;
    expect((await send('GET', path, { host: BOARD })).status).toBe(200);
    expect((await send('POST', `${path}/archive`, page)).status).toBe(200);
    expect((await send('DELETE', path, page)).status).toBe(204);
  });

  it('answers the probes, which call the pod by its address', async () => {
    for (const probe of ['live', 'ready']) {
      const pod = { host: '10.42.0.15:8080' };
      const { status } = await send('GET', `/api/health/${probe}`, pod);
      expect(status).toBe(200);
    }
  });
});
