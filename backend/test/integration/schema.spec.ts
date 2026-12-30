import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { AppDataSource } from '../../src/database/data-source';
import {
  assertDisposableDatabaseName,
  resolveIntegrationConfig,
} from './support/config';
import type { IntegrationDatabaseConfig } from './support/config';
import {
  createAdminDataSource,
  createIntegrationDataSource,
  DisposableDatabase,
} from './support/database';
import { barrieredTransaction, TransactionBarrier } from './support/barrier';
import { createIntegrationApp, requestJson } from './support/nest-app';

interface HealthReadyBody {
  status: string;
  database: string;
}

interface ValidationErrorBody {
  statusCode: number;
  message: unknown;
  error: string;
}

interface StateRow {
  name: string;
  position: number;
  is_completion_state: boolean;
}

describe('PostgreSQL 19 integration harness (BL-09)', () => {
  const config: IntegrationDatabaseConfig = resolveIntegrationConfig();
  const adminDataSource = createAdminDataSource(config);
  const integrationDataSource = createIntegrationDataSource(config);
  const disposable = new DisposableDatabase(adminDataSource, config.database);
  let app: INestApplication | undefined;

  beforeAll(async () => {
    await adminDataSource.initialize();
    await disposable.provision();
    await integrationDataSource.initialize();
    await integrationDataSource.runMigrations();
  });

  // Nested `finally` blocks guarantee every cleanup stage runs even when an
  // earlier stage throws, so no connection or database can outlive the suite.
  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      try {
        if (integrationDataSource.isInitialized) {
          await integrationDataSource.destroy();
        }
      } finally {
        if (adminDataSource.isInitialized) {
          try {
            await disposable.dispose();
          } finally {
            await adminDataSource.destroy();
          }
        }
      }
    }
  });

  it('refuses non-disposable database names', () => {
    expect(() => assertDisposableDatabaseName('flowboard')).toThrow(
      /non-disposable database name/
    );
    expect(() => assertDisposableDatabaseName('postgres')).toThrow(
      /non-disposable database name/
    );
    expect(() => assertDisposableDatabaseName('flowboard_it_')).toThrow(
      /non-disposable database name/
    );
    expect(() => assertDisposableDatabaseName('FLOWBOARD_IT_1_A')).toThrow(
      /non-disposable database name/
    );
    expect(() => assertDisposableDatabaseName(config.database)).not.toThrow();
  });

  it('isolates the application database environment', () => {
    expect(process.env.DB_SSL).toBe('false');
    expect(process.env.DB_NAME).toBe(config.database);
    expect(process.env.FLOWBOARD_IT_DB_NAME).toBe(config.database);
    expect(process.env.DB_HOST).toBe(config.host);
    expect(process.env.DB_PORT).toBe(String(config.port));
  });

  it('reuses the production entity and migration registries', () => {
    const harnessOptions = integrationDataSource.options;
    expect(harnessOptions.migrations).toBe(AppDataSource.options.migrations);
    expect(harnessOptions.entities).toBe(AppDataSource.options.entities);
    expect(harnessOptions.synchronize).toBe(false);
    expect(harnessOptions.migrationsRun).toBe(false);
  });

  it('never drops a database the suite did not create', async () => {
    const sentinel = `flowboard_it_sentinel_${Date.now()}_${process.pid}`;
    assertDisposableDatabaseName(sentinel);
    await adminDataSource.query(`CREATE DATABASE "${sentinel}"`);
    try {
      const foreign = new DisposableDatabase(adminDataSource, sentinel);
      await expect(foreign.provision()).rejects.toThrow(/already exists/);
      await foreign.dispose();
      const [remaining] = await adminDataSource.query(
        'SELECT COUNT(*)::int AS count FROM pg_database WHERE datname = $1',
        [sentinel]
      );
      expect(remaining.count).toBe(1);
    } finally {
      await adminDataSource.query(`DROP DATABASE IF EXISTS "${sentinel}"`);
    }
  });

  it('runs migrations twice and seeds exactly four workflow states', async () => {
    const secondRun = await integrationDataSource.runMigrations();
    expect(secondRun).toEqual([]);
    const states: StateRow[] = await integrationDataSource.query(
      'SELECT name, position, is_completion_state FROM workflow_states ORDER BY position'
    );
    expect(states).toEqual([
      { name: 'ToDo', position: 0, is_completion_state: false },
      { name: 'In Progress', position: 1, is_completion_state: false },
      { name: 'Testing', position: 2, is_completion_state: false },
      { name: 'Done', position: 3, is_completion_state: true },
    ]);
  });

  it('reverts and re-applies every applied migration', async () => {
    const [appliedRow] = await integrationDataSource.query(
      'SELECT COUNT(*)::int AS count FROM migrations'
    );
    const appliedCount = appliedRow.count as number;
    expect(appliedCount).toBeGreaterThanOrEqual(1);

    for (let index = 0; index < appliedCount; index += 1) {
      await integrationDataSource.undoLastMigration();
    }
    expect(await integrationDataSource.showMigrations()).toBe(true);

    const tables: Array<{ table_name: string }> =
      await integrationDataSource.query(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name"
      );
    const tableNames = tables.map(table => table.table_name);
    expect(tableNames).not.toContain('workflow_states');
    expect(tableNames).not.toContain('assignees');
    expect(tableNames).not.toContain('tasks');

    const enums: Array<{ typname: string }> = await integrationDataSource.query(
      "SELECT t.typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typtype = 'e'"
    );
    expect(enums.map(row => row.typname)).not.toContain('task_priority_enum');

    const reapplied = await integrationDataSource.runMigrations();
    expect(reapplied).toHaveLength(appliedCount);
    expect(await integrationDataSource.showMigrations()).toBe(false);

    const [count] = await integrationDataSource.query(
      'SELECT COUNT(*)::int AS count FROM workflow_states'
    );
    expect(count.count).toBe(4);
  });

  it('serves /api/health/ready through the /api prefix', async () => {
    app = await createIntegrationApp();
    const response = await requestJson<HealthReadyBody>(
      app,
      'GET',
      '/api/health/ready'
    );
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ready', database: 'connected' });
  });

  it('rejects unknown task fields with 400 via forbidNonWhitelisted', async () => {
    app ??= await createIntegrationApp();
    const [state] = await integrationDataSource.query(
      "SELECT id FROM workflow_states WHERE name = 'ToDo'"
    );
    const response = await requestJson<ValidationErrorBody>(
      app,
      'POST',
      '/api/tasks',
      {
        title: 'BL-09 harness probe',
        stateId: state.id,
        priority: 'HIGH',
        notWhitelisted: true,
      }
    );
    expect(response.status).toBe(400);
    expect(response.body.statusCode).toBe(400);
    expect(JSON.stringify(response.body.message)).toContain('notWhitelisted');
  });

  it('holds each barrier participant until the final one arrives', async () => {
    const barrier = new TransactionBarrier(2);
    const released: string[] = [];
    const first = barrier.arrive().then(() => released.push('first'));
    // One microtask flush is enough: a resolved (non-blocking) `arrive()`
    // would have run the callback above by now, so this assertion fails for
    // any implementation that does not actually hold the first participant.
    await Promise.resolve();
    expect(released).toEqual([]);
    const second = barrier.arrive().then(() => released.push('second'));
    await Promise.all([first, second]);
    expect(released).toEqual(['first', 'second']);
  });

  it('synchronizes concurrent transactions through the barrier helper', async () => {
    const barrier = new TransactionBarrier(2);
    const observed = await Promise.all([
      barrieredTransaction(integrationDataSource, barrier, manager =>
        manager.query('SELECT COUNT(*)::int AS count FROM workflow_states')
      ),
      barrieredTransaction(integrationDataSource, barrier, manager =>
        manager.query('SELECT COUNT(*)::int AS count FROM workflow_states')
      ),
    ]);
    expect(observed.map(rows => rows[0].count)).toEqual([4, 4]);
  });
});
