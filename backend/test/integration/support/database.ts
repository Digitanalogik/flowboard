import { DataSource } from 'typeorm';
import type { DataSourceOptions } from 'typeorm';
import { AppDataSource } from '../../../src/database/data-source';
import { assertDisposableDatabaseName } from './config';
import type { IntegrationDatabaseConfig } from './config';

/**
 * Connection used only to CREATE/DROP the disposable integration database.
 * It must target a different database than the disposable one because
 * PostgreSQL forbids database-management DDL against the connected database.
 */
export function createAdminDataSource(
  config: IntegrationDatabaseConfig
): DataSource {
  if (config.adminDatabase === config.database) {
    throw new Error(
      'INTEGRATION_DB_ADMIN_DB must differ from the disposable integration database so CREATE/DROP DATABASE can run'
    );
  }
  return new DataSource({
    type: 'postgres',
    host: config.host,
    port: config.port,
    username: config.user,
    password: config.password,
    database: config.adminDatabase,
    ssl: false,
    synchronize: false,
    migrationsRun: false,
    logging: false,
  });
}

/**
 * Reuses the production entity and migration registries from
 * `src/database/data-source.ts` by reference — never duplicating them — so
 * the harness automatically exercises every migration future slices register
 * (BL-07+) and can never drift from the production schema. The connection is
 * rebound to the disposable database; `synchronize`/`migrationsRun` stay off
 * exactly as in production.
 */
export function createIntegrationDataSource(
  config: IntegrationDatabaseConfig
): DataSource {
  assertDisposableDatabaseName(config.database);
  // `AppDataSource` is constructed with `type: 'postgres'`; the assertion
  // re-widens the production options union so the connection fields can be
  // rebound to the disposable database while `entities` and `migrations`
  // remain the very arrays registered in production.
  return new DataSource({
    ...AppDataSource.options,
    host: config.host,
    port: config.port,
    username: config.user,
    password: config.password,
    database: config.database,
    ssl: false,
  } as DataSourceOptions);
}

/**
 * Owns one disposable database and tracks whether THIS suite successfully
 * created it, so teardown can never drop a database that pre-existed (e.g. a
 * sentinel left behind by a failed setup). {@link DisposableDatabase.dispose}
 * is a no-op unless {@link DisposableDatabase.provision} succeeded.
 */
export class DisposableDatabase {
  private created = false;

  constructor(
    private readonly admin: DataSource,
    readonly name: string
  ) {
    assertDisposableDatabaseName(name);
  }

  async provision(): Promise<void> {
    await this.admin.query(`CREATE DATABASE "${this.name}"`);
    this.created = true;
  }

  async dispose(): Promise<void> {
    if (!this.created) {
      return;
    }
    await this.admin.query(`DROP DATABASE IF EXISTS "${this.name}"`);
    this.created = false;
  }
}
