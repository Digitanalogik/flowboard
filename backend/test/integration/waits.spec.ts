import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { DataSource, DataSourceOptions } from 'typeorm';
import { isDatabaseUnavailableError } from '../../src/common';
import { runtimeDataSourceOptions } from '../../src/database/data-source';
import { integrationAppUrl } from './support/nest-app';
import { resolveIntegrationConfig } from './support/config';
import {
  seedAssignee,
  seedState,
  seedTask,
  startResourceHarness,
  uniqueName,
} from './support/harness';
import type { ResourceHarness } from './support/harness';

/**
 * BL-80: the runtime pool's own contract. These numbers are asserted here
 * instead of imported from `data-source.ts` so the spec proves what a running
 * server really gets from PostgreSQL, not what the source file says.
 *
 * Bounds: the lock limit outlasts the 20 s lock of CI's shutdown drill, and
 * every limit — acquisition plus statement in the worst case — stays under the
 * 30 s after which Nginx and the container grace period give up.
 */
const EXPECTED = {
  statementTimeoutMs: 27_000,
  lockTimeoutMs: 25_000,
  idleInTransactionMs: 10_000,
  connectionAcquireMs: 2_000,
  /** TypeORM's default `poolSize`; BL-80 does not change it. */
  poolSize: 10,
};

interface HttpResult {
  status: number;
  body: unknown;
  text: string;
  retryAfter: string | null;
}

/**
 * `fetch` with the response headers this spec needs. `timeoutMs` turns a hung
 * request into a failed test instead of a jest timeout with no message.
 */
async function http(
  app: INestApplication,
  method: string,
  path: string,
  body?: unknown,
  timeoutMs?: number
): Promise<HttpResult> {
  const response = await fetch(`${integrationAppUrl(app)}${path}`, {
    method,
    headers:
      body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal:
      timeoutMs === undefined ? undefined : AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  let parsed: unknown = undefined;
  if (text.length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  return {
    status: response.status,
    body: parsed,
    text,
    retryAfter: response.headers.get('retry-after'),
  };
}

async function sessionTimeouts(
  dataSource: DataSource
): Promise<Record<string, number>> {
  const rows = (await dataSource.query(
    `SELECT name, setting::int AS value FROM pg_settings
      WHERE name IN (
        'statement_timeout',
        'lock_timeout',
        'idle_in_transaction_session_timeout'
      )`
  )) as Array<{ name: string; value: number }>;
  return Object.fromEntries(rows.map(row => [row.name, Number(row.value)]));
}

async function countLockWaiters(
  harness: ResourceHarness,
  expected: number
): Promise<void> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const rows = await harness.query<{ count: string }>(
      `SELECT count(*)::text AS count FROM pg_stat_activity
        WHERE datname = current_database() AND wait_event_type = 'Lock'`
    );
    const count = Number(rows[0]?.count ?? '0');
    if (count >= expected) return;
    if (Date.now() > deadline) {
      throw new Error(`expected ${expected} lock waiters, saw ${count}`);
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
}

/**
 * Holds `ACCESS EXCLUSIVE` on one table from a connection with no wait limits
 * (the runtime's `idle_in_transaction_session_timeout` would kill an idle lock
 * holder). Returns the release.
 */
async function lockTable(
  harness: ResourceHarness,
  table: 'workflow_states' | 'assignees' | 'tasks'
): Promise<() => Promise<void>> {
  const holder = harness.dataSource.createQueryRunner();
  await holder.connect();
  await holder.query('BEGIN');
  await holder.query(`LOCK TABLE "${table}" IN ACCESS EXCLUSIVE MODE`);
  return async () => {
    try {
      await holder.query('ROLLBACK');
    } finally {
      await holder.release();
    }
  };
}

function assertSanitized(result: HttpResult): void {
  expect(result.text).not.toMatch(/57014|55P03|22021|SQL|pg_|workflow_states/i);
  expect(result.text).not.toMatch(/statement timeout|lock timeout|timeout/i);
  expect(result.text).not.toMatch(/127\.0\.0\.1|5432|password/i);
}

describe('Bounded database waits (BL-80)', () => {
  let harness: ResourceHarness;
  let app: INestApplication;

  beforeAll(async () => {
    harness = await startResourceHarness();
    app = harness.app;
  });

  afterAll(async () => {
    await harness?.close();
  });

  it('bounds the runtime pool while the migration connection keeps no limits', async () => {
    const runtime = await sessionTimeouts(app.get(DataSource));
    expect(runtime).toEqual({
      statement_timeout: EXPECTED.statementTimeoutMs,
      lock_timeout: EXPECTED.lockTimeoutMs,
      idle_in_transaction_session_timeout: EXPECTED.idleInTransactionMs,
    });
    // The bounds the numbers have to respect.
    const statement = runtime.statement_timeout ?? 0;
    const lock = runtime.lock_timeout ?? 0;
    expect(lock).toBeGreaterThan(20_000);
    expect(statement).toBeLessThan(30_000);
    expect(lock).toBeLessThan(30_000);
    expect(runtime.idle_in_transaction_session_timeout ?? 0).toBeLessThan(
      30_000
    );
    expect(EXPECTED.connectionAcquireMs + statement).toBeLessThan(30_000);

    // The connection the migrations run on (the harness's own, built from
    // `AppDataSource.options`) has no limit at all, so a slow migration or a
    // lock holder in a test is never cut short.
    expect(await sessionTimeouts(harness.dataSource)).toEqual({
      statement_timeout: 0,
      lock_timeout: 0,
      idle_in_transaction_session_timeout: 0,
    });

    // Runtime queries are tagged so operators and these tests can find them.
    const runtimeBackends = await harness.query<{ application_name: string }>(
      `SELECT DISTINCT application_name FROM pg_stat_activity
        WHERE datname = current_database()
          AND application_name = 'flowboard-backend'`
    );
    expect(runtimeBackends.length).toBe(1);
  });

  it('ends a query the server keeps running on the client limit, not the server one', async () => {
    // BL-80 review: `query_timeout` is the only bound a server that stopped
    // answering cannot apply to itself, and no other test proved that `pg`
    // honours it through TypeORM's `extra`. A socket that never replies would
    // not do, because `connectionTimeoutMillis` ends that wait first. So the
    // client limit drops below a statement the server really runs: a build
    // that lost the key would let the query finish and fail here.
    const config = resolveIntegrationConfig();
    const runtime = runtimeDataSourceOptions();
    const probe = new DataSource({
      ...runtime,
      host: config.host,
      port: config.port,
      username: config.user,
      password: config.password,
      database: config.database,
      ssl: false,
      extra: { ...runtime.extra, query_timeout: 250 },
      // The same re-widening `support/database.ts` needs: the options union
      // has to be named before the connection fields can be rebound.
    } as DataSourceOptions);
    await probe.initialize();
    try {
      const error = await probe.query('SELECT pg_sleep(2)').then(
        () => null,
        (caught: unknown) => caught
      );
      expect(error).toBeInstanceOf(Error);
      expect(String((error as Error).message)).toContain('Query read timeout');
      // The 503 path has to recognise it: this is what a frozen server
      // produces, and it carries no SQLSTATE.
      expect(isDatabaseUnavailableError(error)).toBe(true);
    } finally {
      // `end()` waits for the statement the server is still running.
      await probe.destroy();
    }
  }, 20_000);

  it('drops a connection whose query timed out, so no aborted transaction returns to the pool', async () => {
    // BL-80 round 2: `pg` rejects the caller on `query_timeout` and keeps the
    // connection. The `ROLLBACK` queues behind the abandoned statement, times
    // out the same way and is never sent, so the connection goes back to the
    // pool inside the old transaction and later queries on it fail with
    // `25P02`. Short limits keep the reproduction at a couple of seconds.
    const state = await seedState(app, {
      name: uniqueName('drop state'),
      color: '#336699',
    });
    const task = await seedTask(app, {
      title: uniqueName('drop task'),
      stateId: state.id,
      priority: 'MEDIUM',
    });
    const failedTitle = uniqueName('never saved');
    const laterTitle = uniqueName('saved later');

    const config = resolveIntegrationConfig();
    const runtime = runtimeDataSourceOptions();
    const probe = new DataSource({
      ...runtime,
      host: config.host,
      port: config.port,
      username: config.user,
      password: config.password,
      database: config.database,
      ssl: false,
      extra: {
        ...runtime.extra,
        query_timeout: 300,
        lock_timeout: 1_500,
        statement_timeout: 20_000,
      },
    } as DataSourceOptions);
    await probe.initialize();

    const unlock = await lockTable(harness, 'tasks');
    try {
      // The UPDATE waits on the lock. The client gives up at 300 ms; the
      // server's own `lock_timeout` ends the statement at 1.5 s.
      const failed = await probe
        .transaction(async manager => {
          await manager.query(
            `UPDATE "tasks" SET "title" = $1 WHERE "id" = $2`,
            [failedTitle, task.id]
          );
        })
        .then(
          () => null,
          (caught: unknown) => caught
        );
      expect(failed).toBeInstanceOf(Error);
      expect(String((failed as Error).message)).toContain('Query read timeout');

      // Let the server finish with the abandoned statement, as it would once a
      // freeze ends.
      await new Promise(resolve => setTimeout(resolve, 2_000));
    } finally {
      await unlock();
    }

    try {
      // With the connection dropped this takes a fresh one. Without the fix it
      // reuses the aborted connection and fails with `25P02`.
      const rows = await probe.query('SELECT 1 AS ok');
      expect(rows).toEqual([{ ok: 1 }]);

      // The write reported as failed was never committed, and a later write
      // through the same pool lands in its own transaction.
      await probe.transaction(async manager => {
        await manager.query(`UPDATE "tasks" SET "title" = $1 WHERE "id" = $2`, [
          laterTitle,
          task.id,
        ]);
      });
      const saved = await harness.query<{ title: string }>(
        `SELECT "title" FROM "tasks" WHERE "id" = $1`,
        [task.id]
      );
      expect(saved[0]?.title).toBe(laterTitle);
      const failedRows = await harness.query<{ count: number }>(
        `SELECT count(*)::int AS count FROM "tasks" WHERE "title" = $1`,
        [failedTitle]
      );
      expect(failedRows[0]?.count).toBe(0);
    } finally {
      await probe.destroy();
    }
  }, 30_000);

  it('gives the readiness probe its own connection', async () => {
    const ready = await http(app, 'GET', '/api/health/ready', undefined, 3_000);
    expect(ready.status).toBe(200);

    const probeBackends = await harness.query<{ application_name: string }>(
      `SELECT application_name FROM pg_stat_activity
        WHERE datname = current_database()
          AND application_name = 'flowboard-health-probe'`
    );
    expect(probeBackends.length).toBe(1);
  });

  it('keeps the probe and other tables readable while one table is locked, and fails the blocked read with a sanitized 503', async () => {
    const unlock = await lockTable(harness, 'workflow_states');
    try {
      const blocked = http(app, 'GET', '/api/states');
      await countLockWaiters(harness, 1);

      const startedAt = Date.now();
      const ready = await http(
        app,
        'GET',
        '/api/health/ready',
        undefined,
        3_000
      );
      expect(ready.status).toBe(200);
      expect(ready.body).toEqual({ status: 'ready', database: 'connected' });
      expect(Date.now() - startedAt).toBeLessThan(3_000);

      // A read of another table is not affected by the lock at all.
      const unrelated = await http(
        app,
        'GET',
        '/api/assignees',
        undefined,
        3_000
      );
      expect(unrelated.status).toBe(200);

      // The waiting read ends at `lock_timeout` with a retryable 503.
      const blockedResult = await blocked;
      expect(blockedResult.status).toBe(503);
      expect(blockedResult.retryAfter).toMatch(/^[0-9]+$/);
      assertSanitized(blockedResult);
    } finally {
      await unlock();
    }

    // The lock is gone: the board answers again without a restart.
    const recovered = await http(app, 'GET', '/api/states', undefined, 5_000);
    expect(recovered.status).toBe(200);
  }, 45_000);

  it('answers 503 with Retry-After once every pooled connection waits, while the probe still answers', async () => {
    const unlock = await lockTable(harness, 'workflow_states');
    const blocked: Array<Promise<HttpResult>> = [];
    try {
      for (let index = 0; index < EXPECTED.poolSize; index += 1) {
        blocked.push(http(app, 'GET', '/api/states', undefined, 30_000));
      }
      await countLockWaiters(harness, EXPECTED.poolSize);

      const startedAt = Date.now();
      const extra = await http(app, 'GET', '/api/states', undefined, 8_000);
      expect(extra.status).toBe(503);
      expect(extra.retryAfter).toMatch(/^[0-9]+$/);
      assertSanitized(extra);
      expect(Date.now() - startedAt).toBeLessThan(
        EXPECTED.connectionAcquireMs + 2_000
      );

      const ready = await http(
        app,
        'GET',
        '/api/health/ready',
        undefined,
        3_000
      );
      expect(ready.status).toBe(200);
    } finally {
      await unlock();
    }

    // The pooled requests that were waiting for the lock finish normally.
    for (const result of await Promise.all(blocked)) {
      expect(result.status).toBe(200);
    }
    const recovered = await http(app, 'GET', '/api/states', undefined, 5_000);
    expect(recovered.status).toBe(200);
  }, 45_000);

  it('answers 400 to a NUL character in text fields and search, without leaking the driver message', async () => {
    const state = await seedState(app, {
      name: uniqueName('NUL state'),
      color: '#336699',
    });
    const task = await seedTask(app, {
      title: uniqueName('NUL task'),
      stateId: state.id,
      priority: 'MEDIUM',
    });

    const nul = String.fromCharCode(0);
    const cases: Array<[string, string, unknown]> = [
      [
        'POST',
        '/api/tasks',
        { title: `nul${nul}title`, stateId: state.id, priority: 'MEDIUM' },
      ],
      ['PATCH', `/api/tasks/${task.id}`, { description: `bad${nul}text` }],
      ['POST', '/api/states', { name: `nul${nul}state`, color: '#336699' }],
      ['POST', '/api/assignees', { name: `nul${nul}assignee` }],
      ['GET', '/api/tasks?search=%00', undefined],
    ];

    for (const [method, path, body] of cases) {
      const result = await http(app, method, path, body, 5_000);
      expect({ path, status: result.status }).toEqual({ path, status: 400 });
      assertSanitized(result);
      expect(result.text).not.toMatch(/0x00|UTF8|encoding/i);
    }

    // The refused writes changed nothing, and the board still accepts writes.
    const after = await seedAssignee(app, { name: uniqueName('NUL after') });
    expect(after.id).toBeTruthy();
  });

  it('rolls a task create back when its read-back is blocked, so a retry saves exactly one task', async () => {
    // BL-80 review finding 1: create used to commit first and read the row back
    // afterwards, so a wait limit on that read reported a saved task as failed
    // and a retry duplicated it. The INSERT does not touch `assignees`; the
    // eager relation on the read-back does.
    const state = await seedState(app, {
      name: uniqueName('atomic state'),
      color: '#336699',
    });
    const title = uniqueName('atomic task');

    const unlock = await lockTable(harness, 'assignees');
    try {
      const created = await http(
        app,
        'POST',
        '/api/tasks',
        { title, stateId: state.id, priority: 'MEDIUM' },
        40_000
      );
      expect(created.status).toBe(503);
      expect(created.retryAfter).toMatch(/^[0-9]+$/);
      assertSanitized(created);
    } finally {
      await unlock();
    }

    // Nothing was saved, so the retry the client was told to make is safe.
    const orphan = await harness.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM "tasks" WHERE "title" = $1`,
      [title]
    );
    expect(orphan[0]?.count).toBe(0);

    const retried = await http(
      app,
      'POST',
      '/api/tasks',
      { title, stateId: state.id, priority: 'MEDIUM' },
      5_000
    );
    expect(retried.status).toBe(201);
    const saved = await harness.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM "tasks" WHERE "title" = $1`,
      [title]
    );
    expect(saved[0]?.count).toBe(1);
  }, 60_000);

  it('rolls a task move back when its read-back is blocked, so the card stays in its column', async () => {
    // BL-80 review finding 1: the same pattern in `move`.
    const state = await seedState(app, {
      name: uniqueName('move state'),
      color: '#336699',
    });
    const destination = await seedState(app, {
      name: uniqueName('move destination'),
      color: '#664488',
    });
    const existing = await seedTask(app, {
      title: uniqueName('move me'),
      stateId: state.id,
      priority: 'LOW',
    });

    const unlock = await lockTable(harness, 'assignees');
    try {
      const moved = await http(
        app,
        'PATCH',
        `/api/tasks/${existing.id}/move`,
        { stateId: destination.id, targetIndex: 0 },
        40_000
      );
      expect(moved.status).toBe(503);
      expect(moved.retryAfter).toMatch(/^[0-9]+$/);
      assertSanitized(moved);
    } finally {
      await unlock();
    }

    const still = await harness.query<{ state_id: string }>(
      `SELECT "state_id" FROM "tasks" WHERE "id" = $1`,
      [existing.id]
    );
    expect(still[0]?.state_id).toBe(state.id.toLowerCase());

    // And once the lock is gone the move works.
    const retried = await http(
      app,
      'PATCH',
      `/api/tasks/${existing.id}/move`,
      { stateId: destination.id, targetIndex: 0 },
      5_000
    );
    expect(retried.status).toBe(200);
  }, 60_000);
});
