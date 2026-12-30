import { randomBytes } from 'node:crypto';

/**
 * Only databases carrying the dedicated integration-test prefix are eligible
 * for destructive harness operations (CREATE/DROP DATABASE, migrations,
 * revert). This guard makes it impossible to point the harness at a
 * development, CI-shared, or production database by accident.
 */
export const DISPOSABLE_DATABASE_PATTERN = /^flowboard_it_[a-z0-9_]+$/;

export interface IntegrationDatabaseConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  /** Database contacted to CREATE/DROP the disposable integration database. */
  adminDatabase: string;
  /** Disposable `flowboard_it_*` database provisioned for this jest run. */
  database: string;
}

export function assertDisposableDatabaseName(name: string): void {
  if (!DISPOSABLE_DATABASE_PATTERN.test(name)) {
    throw new Error(
      `Refusing non-disposable database name "${name}": the integration harness may only create, migrate, revert, and drop databases matching ${DISPOSABLE_DATABASE_PATTERN.source}`
    );
  }
}

export function resolveIntegrationConfig(): IntegrationDatabaseConfig {
  const host = process.env.INTEGRATION_DB_HOST;
  const user = process.env.INTEGRATION_DB_USER;
  const password = process.env.INTEGRATION_DB_PASSWORD;
  if (!host || !user || !password) {
    throw new Error(
      'Integration tests require INTEGRATION_DB_HOST, INTEGRATION_DB_USER, and INTEGRATION_DB_PASSWORD pointing at a disposable PostgreSQL 19 server'
    );
  }
  const port = Number(process.env.INTEGRATION_DB_PORT ?? 5432);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(
      `INTEGRATION_DB_PORT must be a valid TCP port, got "${process.env.INTEGRATION_DB_PORT}"`
    );
  }
  const adminDatabase = process.env.INTEGRATION_DB_ADMIN_DB ?? 'postgres';
  const database =
    process.env.FLOWBOARD_IT_DB_NAME ?? generateDisposableDatabaseName();
  assertDisposableDatabaseName(database);
  return { host, port, user, password, adminDatabase, database };
}

function generateDisposableDatabaseName(): string {
  return `flowboard_it_${Date.now()}_${process.pid}_${randomBytes(3).toString('hex')}`;
}
