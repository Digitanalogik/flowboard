import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { AppDataSource } from '../../src/database/data-source';
import { Task, WorkflowState } from '../../src/database/entities';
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

  async function expectSeedStates() {
    const states: StateRow[] = await integrationDataSource.query(
      'SELECT name, position, is_completion_state FROM workflow_states ORDER BY position'
    );
    expect(states).toEqual([
      { name: 'ToDo', position: 0, is_completion_state: false },
      { name: 'In Progress', position: 1, is_completion_state: false },
      { name: 'Testing', position: 2, is_completion_state: false },
      { name: 'Done', position: 3, is_completion_state: true },
    ]);
  }

  async function expectSchemaParity() {
    const sqlInMemory = await integrationDataSource.driver
      .createSchemaBuilder()
      .log();
    const statements = sqlInMemory.upQueries.map(query => query.query);

    expect(statements.filter(statement => /priority/i.test(statement))).toEqual(
      []
    );
    expect(
      statements.filter(statement =>
        /(?:CREATE|DROP|ALTER) TYPE/i.test(statement)
      )
    ).toEqual([]);
    expect(statements).toEqual([]);
  }

  it('runs migrations twice and seeds exactly four workflow states', async () => {
    const secondRun = await integrationDataSource.runMigrations();
    expect(secondRun).toEqual([]);
    await expectSeedStates();
  });

  it(
    'requests no schema-sync DDL, including for the priority enum',
    expectSchemaParity
  );

  it('reverts and re-applies every applied migration', async () => {
    const applied: Array<{ name: string }> = await integrationDataSource.query(
      'SELECT name FROM migrations ORDER BY id DESC'
    );
    expect(applied.map(row => row.name)).toContain(
      'ActivePositionMetadata1710000001000'
    );

    for (const { name } of applied) {
      await integrationDataSource.undoLastMigration();
      if (name === 'ActivePositionMetadata1710000001000') {
        // The next undo can recreate the empty relation before baseline down().
        expect(
          await integrationDataSource.query(
            "SELECT to_regclass('public.typeorm_metadata') AS metadata"
          )
        ).toEqual([{ metadata: null }]);
        await expectSeedStates();
      }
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
    expect(tableNames).not.toContain('board_backups');

    const enums: Array<{ typname: string }> = await integrationDataSource.query(
      "SELECT t.typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typtype = 'e'"
    );
    expect(enums.map(row => row.typname)).not.toContain('task_priority_enum');

    const reapplied = await integrationDataSource.runMigrations();
    expect(reapplied).toHaveLength(applied.length);
    expect(await integrationDataSource.showMigrations()).toBe(false);

    await expectSeedStates();
    await expectSchemaParity();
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

  it('binds the task priority column to the baseline task_priority_enum type', async () => {
    const enums: Array<{ typname: string }> = await integrationDataSource.query(
      "SELECT t.typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typtype = 'e'"
    );
    expect(enums.map(row => row.typname)).toContain('task_priority_enum');

    const columns: Array<{ type: string }> = await integrationDataSource.query(
      `SELECT format_type(a.atttypid, a.atttypmod) AS type
         FROM pg_attribute a
         JOIN pg_class c ON c.oid = a.attrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname = 'tasks'
          AND a.attname = 'priority'
          AND a.attnum > 0
          AND NOT a.attisdropped`
    );
    expect(columns).toHaveLength(1);
    expect(columns[0].type).toBe('task_priority_enum');

    // TypeORM 1.1 names the lookup `findColumnWithPropertyName` (the register's
    // `findColumn` no longer exists).
    const priority = integrationDataSource
      .getMetadata(Task)
      .findColumnWithPropertyName('priority');
    expect(priority?.type).toBe('enum');
    expect(priority?.enumName).toBe('task_priority_enum');
    expect(priority?.enum).toEqual(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
  });

  it('preserves the ordering checks, deferred keys and foreign keys', async () => {
    // TypeORM matches checks and composite uniques by name alone.
    const constraints: Array<{
      relation: string;
      conname: string;
      definition: string;
      condeferrable: boolean;
      condeferred: boolean;
    }> = await integrationDataSource.query(`
      SELECT conrelid::regclass::text AS relation, conname,
             pg_get_constraintdef(oid) AS definition, condeferrable, condeferred
      FROM pg_constraint
      WHERE conrelid IN ('workflow_states'::regclass, 'tasks'::regclass)
        AND contype IN ('c', 'u', 'f')
    `);
    function expectConstraint(
      relation: string,
      conname: string,
      definition: string,
      deferred = false
    ) {
      expect(constraints).toContainEqual({
        relation,
        conname,
        definition,
        condeferrable: deferred,
        condeferred: deferred,
      });
    }
    expectConstraint(
      'workflow_states',
      'chk_workflow_states_position_non_negative',
      'CHECK (("position" >= 0))'
    );
    expectConstraint(
      'tasks',
      'chk_tasks_position_non_negative',
      'CHECK (("position" >= 0))'
    );
    expectConstraint(
      'tasks',
      'chk_tasks_version_positive',
      'CHECK ((version >= 1))'
    );
    expectConstraint(
      'tasks',
      'tasks_state_id_fkey',
      'FOREIGN KEY (state_id) REFERENCES workflow_states(id) ON DELETE RESTRICT'
    );
    expectConstraint(
      'tasks',
      'tasks_assignee_id_fkey',
      'FOREIGN KEY (assignee_id) REFERENCES assignees(id) ON DELETE SET NULL'
    );
    expectConstraint(
      'workflow_states',
      'uq_workflow_states_position',
      'UNIQUE ("position") DEFERRABLE INITIALLY DEFERRED',
      true
    );
    expectConstraint(
      'tasks',
      'uq_tasks_state_active_position',
      'UNIQUE (state_id, active_position) DEFERRABLE INITIALLY DEFERRED',
      true
    );

    for (const [entity, name] of [
      [WorkflowState, 'uq_workflow_states_position'],
      [Task, 'uq_tasks_state_active_position'],
    ] as const) {
      const unique = integrationDataSource
        .getMetadata(entity)
        .uniques.find(key => key.name === name);
      expect(unique?.deferrable).toBe('INITIALLY DEFERRED');
    }
  });

  it('keeps task positions integral and active_position database-generated', async () => {
    const columns = await integrationDataSource.query(`
      SELECT attname, format_type(atttypid, atttypmod) AS type, attnotnull,
             attgenerated, pg_get_expr(adbin, adrelid) AS expression
      FROM pg_attribute
      LEFT JOIN pg_attrdef ON adrelid = attrelid AND adnum = attnum
      WHERE attrelid = 'tasks'::regclass AND attname IN ('position', 'active_position')
      ORDER BY attname
    `);
    expect(columns).toEqual([
      {
        attname: 'active_position',
        type: 'integer',
        attnotnull: false,
        attgenerated: 's',
        expression: expect.stringMatching(
          /^\s*CASE\s+WHEN \(archived_at IS NULL\) THEN "position"\s+ELSE NULL::integer\s+END\s*$/
        ),
      },
      {
        attname: 'position',
        type: 'integer',
        attnotnull: true,
        attgenerated: '',
        expression: null,
      },
    ]);
    expect(
      integrationDataSource
        .getMetadata(Task)
        .findColumnWithPropertyName('activePosition')
    ).toMatchObject({
      generatedType: 'STORED',
      isSelect: false,
      isInsert: false,
      isUpdate: false,
    });
  });

  it('retains the baseline indexes and their key order', async () => {
    const indexes: Array<{ indexdef: string }> =
      await integrationDataSource.query(`
      SELECT indexdef FROM pg_indexes
      WHERE schemaname = 'public' AND tablename IN ('workflow_states', 'tasks')
    `);
    expect(indexes.map(row => row.indexdef)).toEqual(
      expect.arrayContaining([
        'CREATE INDEX idx_workflow_states_position ON public.workflow_states USING btree ("position")',
        'CREATE UNIQUE INDEX uq_workflow_states_lower_name ON public.workflow_states USING btree (lower((name)::text))',
        'CREATE INDEX idx_tasks_state ON public.tasks USING btree (state_id)',
        'CREATE INDEX idx_tasks_assignee ON public.tasks USING btree (assignee_id)',
        'CREATE INDEX idx_tasks_archived ON public.tasks USING btree (archived_at)',
        'CREATE INDEX idx_tasks_state_archive_position ON public.tasks USING btree (state_id, archived_at, "position")',
      ])
    );
  });
});
