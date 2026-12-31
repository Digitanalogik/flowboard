import 'reflect-metadata';
import { performance } from 'node:perf_hooks';
import type { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import type { Logger as OrmLogger } from 'typeorm';
import { requestJson } from './support/nest-app';
import { seedState, startResourceHarness, uniqueName } from './support/harness';
import type { ResourceHarness, StateBody, TaskBody } from './support/harness';

/**
 * BL-22 · PostgreSQL 19 scale benchmark (`AUD-17`, `AUD-37`).
 *
 * Seeds 1k, 5k and 10k active tasks across 12–50 columns in the disposable
 * integration database, then records the SQL statement counts, p95 latency of
 * `GET /api/tasks` and `PATCH /api/tasks/:id/move`, and the NestJS process
 * memory against the 512Mi Kubernetes Pod limit. The markdown table printed at
 * the end is the evidence published in the PR; the bounds enforced by
 * `MAX_WORKFLOW_STATES` and `MAX_ACTIVE_TASKS_PER_COLUMN` sit inside it.
 */
const COLUMN_COUNT = 50;
const GET_SAMPLES = 12;
const MOVE_SAMPLES = 12;
const POD_LIMIT_BYTES = 512 * 1024 * 1024;

interface Scenario {
  tasks: number;
  columns: number;
}

const SCENARIOS: Scenario[] = [
  { tasks: 1_000, columns: 12 },
  { tasks: 5_000, columns: 25 },
  { tasks: 10_000, columns: 50 },
];

interface Measurement {
  scenario: Scenario;
  getP95Ms: number;
  moveP95Ms: number;
  getStatements: number;
  moveStatements: number;
  heapUsedMiB: number;
  heapDeltaMiB: number;
  rssMiB: number;
  taskRows: number;
}

/** Counts every SQL statement TypeORM sends through the app's DataSource. */
class StatementCounter implements OrmLogger {
  count = 0;
  logQuery(): void {
    this.count += 1;
  }
  logQueryError(): void {
    this.count += 1;
  }
  logQuerySlow(): void {}
  logSchemaBuild(): void {}
  logMigration(): void {}
  log(): void {}
}

function percentile95(durations: number[]): number {
  const sorted = [...durations].sort((a, b) => a - b);
  const index = Math.max(0, Math.ceil(0.95 * sorted.length) - 1);
  return sorted[index];
}

function toMiB(bytes: number): number {
  return Math.round((bytes / (1024 * 1024)) * 10) / 10;
}

describe('BL-22 scale benchmark (PostgreSQL 19)', () => {
  let harness: ResourceHarness;
  let app: INestApplication;
  let counter: StatementCounter;
  let states: StateBody[];
  let baselineHeapBytes = 0;

  beforeAll(async () => {
    harness = await startResourceHarness();
    app = harness.app;
    counter = new StatementCounter();
    app.get(DataSource).logger = counter;

    // The baseline migration seeds the default board, so top it up to the
    // widest measured board instead of assuming an empty workspace.
    const existing = await requestJson<StateBody[]>(app, 'GET', '/api/states');
    for (let index = existing.body.length; index < COLUMN_COUNT; index++) {
      await seedState(app, {
        name: uniqueName(`Benchmark column ${index}`),
        color: '#334455',
      });
    }
    const board = await requestJson<StateBody[]>(app, 'GET', '/api/states');
    states = board.body;
    expect(states).toHaveLength(COLUMN_COUNT);
    // Baseline for the board-attributable heap: the Jest/ts-jest process
    // already holds a few hundred MiB, so an absolute reading would say more
    // about the test runner than about the board.
    baselineHeapBytes = process.memoryUsage().heapUsed;
  }, 60_000);

  afterAll(async () => {
    await harness?.close();
  });

  /** One statement per scenario: fills the board with realistic descriptions. */
  async function seedBoard(scenario: Scenario): Promise<void> {
    await harness.query(`DELETE FROM "tasks"`);
    const columnIds = states.slice(0, scenario.columns).map(state => state.id);
    await harness.query(
      `INSERT INTO "tasks" ("title", "description", "state_id", "priority", "position", "version")
       SELECT
         'Benchmark task ' || g,
         repeat('Realistic task description that exercises the card renderer, the search path and the JSON projection. ', 4),
         ($1::uuid[])[1 + (g % $2::integer)],
         'MEDIUM',
         g / $2::integer,
         1
       FROM generate_series(0, $3::integer - 1) AS g`,
      [columnIds, scenario.columns, scenario.tasks]
    );
  }

  function renderTable(measurements: Measurement[]): string {
    const rows = measurements.map(
      entry =>
        `| ${entry.taskRows} tasks / ${entry.scenario.columns} columns | ` +
        `${entry.getP95Ms.toFixed(1)} ms | ${entry.moveP95Ms.toFixed(1)} ms | ` +
        `${entry.getStatements} / ${entry.moveStatements} | ` +
        `+${entry.heapDeltaMiB} MiB (${entry.heapUsedMiB} total) | ` +
        `${entry.rssMiB} MiB |`
    );
    return [
      '\nBL-22 scale benchmark on PostgreSQL 19 (512Mi Pod limit)',
      '',
      '| Board | p95 GET /api/tasks | p95 PATCH /move | SQL statements GET / move | heap delta | process RSS |',
      '| --- | --- | --- | --- | --- | --- |',
      ...rows,
    ].join('\n');
  }

  it('measures 1k-10k task boards', async () => {
    const measurements: Measurement[] = [];

    for (const scenario of SCENARIOS) {
      await seedBoard(scenario);

      // Warm-up so the first measured sample is not a cold pool/JIT.
      const warmup = await requestJson<TaskBody[]>(app, 'GET', '/api/tasks');
      expect(warmup.status).toBe(200);

      const getDurations: number[] = [];
      let getStatements = 0;
      for (let sample = 0; sample < GET_SAMPLES; sample++) {
        const before = counter.count;
        const start = performance.now();
        const response = await requestJson<TaskBody[]>(
          app,
          'GET',
          '/api/tasks'
        );
        getDurations.push(performance.now() - start);
        expect(response.status).toBe(200);
        expect(response.body).toHaveLength(scenario.tasks);
        getStatements = counter.count - before;
      }

      const memory = process.memoryUsage();

      const columnId = states[0].id;
      const head = await harness.query<{ id: string }>(
        `SELECT "id" FROM "tasks"
         WHERE "state_id" = $1 AND "archived_at" IS NULL
         ORDER BY "position" ASC
         LIMIT 1`,
        [columnId]
      );
      const movingId = head[0].id;

      const moveDurations: number[] = [];
      let moveStatements = 0;
      for (let sample = 0; sample < MOVE_SAMPLES; sample++) {
        const before = counter.count;
        const start = performance.now();
        const response = await requestJson<TaskBody>(
          app,
          'PATCH',
          `/api/tasks/${movingId}/move`,
          { stateId: columnId, targetIndex: sample % 2 === 0 ? 1 : 0 }
        );
        moveDurations.push(performance.now() - start);
        expect(response.status).toBe(200);
        moveStatements = counter.count - before;
      }

      measurements.push({
        scenario,
        getP95Ms: percentile95(getDurations),
        moveP95Ms: percentile95(moveDurations),
        getStatements,
        moveStatements,
        heapUsedMiB: toMiB(memory.heapUsed),
        heapDeltaMiB: toMiB(Math.max(0, memory.heapUsed - baselineHeapBytes)),
        rssMiB: toMiB(memory.rss),
        taskRows: scenario.tasks,
      });
    }

    process.stdout.write(`${renderTable(measurements)}\n`);

    const podLimitMiB = POD_LIMIT_BYTES / (1024 * 1024);
    for (const entry of measurements) {
      expect(entry.heapDeltaMiB).toBeLessThan(podLimitMiB);
    }
  }, 300_000);
});
