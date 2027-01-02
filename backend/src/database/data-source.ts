import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { DataSource } from 'typeorm';
import type { DataSourceOptions } from 'typeorm';
import { Assignee, Task, WorkflowState } from './entities';
import { TimeoutDroppingClient } from './pg-client';
import { InitialSchema1710000000000 } from './migrations/1710000000000-InitialSchema';
import { ActivePositionMetadata1710000001000 } from './migrations/1710000001000-ActivePositionMetadata';
import { BoardBackups1710000002000 } from './migrations/1710000002000-BoardBackups';

/**
 * Database TLS posture (BL-12, AUD-14): `DB_SSL=true` verifies the server
 * certificate unless an operator opts out explicitly.
 *
 * | Environment                                              | Result                                        |
 * | -------------------------------------------------------- | --------------------------------------------- |
 * | `DB_SSL` unset/`false`                                   | `false` (plain socket, unchanged default)     |
 * | `DB_SSL=true`                                            | `{ rejectUnauthorized: true }`                |
 * | `DB_SSL=true` + `DB_SSL_CA=<path>`                       | `{ ca, rejectUnauthorized: true }`            |
 * | `DB_SSL=true` + `DB_SSL_REJECT_UNAUTHORIZED=false`       | `{ rejectUnauthorized: false }` (local only)  |
 *
 * `DB_SSL_REJECT_UNAUTHORIZED` has no effect while `DB_SSL` is not `'true'`.
 * A missing `DB_SSL_CA` file throws during startup and the error names the
 * path.
 */
export function buildSslConfig(
  env: NodeJS.ProcessEnv = process.env
): false | { ca?: Buffer; rejectUnauthorized: boolean } {
  if (env.DB_SSL !== 'true') return false;
  const rejectUnauthorized = env.DB_SSL_REJECT_UNAUTHORIZED !== 'false';
  const ca = env.DB_SSL_CA ? readFileSync(env.DB_SSL_CA) : undefined;
  return ca ? { ca, rejectUnauthorized } : { rejectUnauthorized };
}

/** Host, port, credentials, database and TLS, in `pg`'s own vocabulary. */
export interface DatabaseConnectionOptions {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  ssl: false | { ca?: Buffer; rejectUnauthorized: boolean };
}

export function databaseConnectionOptions(
  env: NodeJS.ProcessEnv = process.env
): DatabaseConnectionOptions {
  return {
    host: env.DB_HOST ?? 'localhost',
    port: Number(env.DB_PORT ?? 5432),
    user: env.DB_USER ?? 'flowboard',
    password: env.DB_PASSWORD ?? 'flowboard',
    database: env.DB_NAME ?? 'flowboard',
    ssl: buildSslConfig(env),
  };
}

/**
 * BL-80: how long the serving role may wait on the database. Migrations get
 * none of these (see {@link runtimeDataSourceOptions}).
 *
 * **Every value bounds one statement, not one request.** A request that runs
 * several statements can therefore take longer than any number below; Nginx
 * still cuts it after 30 s, and a write it cut may already be committed.
 *
 * | Limit | Value | Why this value |
 * | --- | --- | --- |
 * | connection acquisition | 2 s | a pool with every connection busy answers `503` quickly instead of queueing behind a stuck query |
 * | `lock_timeout` | 25 s | outlasts the 20 s `ACCESS EXCLUSIVE` lock of CI's shutdown drill, so a legitimate write still drains |
 * | `statement_timeout` | 27 s | server side; above `lock_timeout`, so a lock wait reports `55P03` and not `57014` |
 * | `query_timeout` | 27.5 s | client side, just above `statement_timeout`: a server that accepts the socket and then stops answering never applies a server-side limit, and this ends the caller's wait. `TimeoutDroppingClient` then drops that connection, because `pg` alone leaves it bound to the abandoned statement and it would come back to the pool inside an aborted transaction |
 * | `idle_in_transaction_session_timeout` | 10 s | every application transaction is short pure SQL, so 10 s idle means a leak: PostgreSQL ends that session and releases its locks |
 *
 * One statement plus the wait for its connection stays under the 30 s Nginx
 * read/send timeout and the 30 s Compose and Kubernetes termination grace.
 */
export const DATABASE_TIMEOUTS = {
  connectionTimeoutMillis: 2_000,
  lockTimeoutMs: 25_000,
  statementTimeoutMs: 27_000,
  queryTimeoutMs: 27_500,
  idleInTransactionTimeoutMs: 10_000,
} as const;

/** `application_name` of the serving pool, for operators and tests. */
export const RUNTIME_APPLICATION_NAME = 'flowboard-backend';

const connection = databaseConnectionOptions();

/**
 * Used by the migration CLI, the Kubernetes init container and the
 * integration harness. It carries no wait limits, so a slow migration is never
 * cut short by the serving role's `statement_timeout`.
 */
export const AppDataSource = new DataSource({
  type: 'postgres',
  host: connection.host,
  port: connection.port,
  username: connection.user,
  password: connection.password,
  database: connection.database,
  ssl: connection.ssl,
  entities: [WorkflowState, Assignee, Task],
  migrations: [
    InitialSchema1710000000000,
    ActivePositionMetadata1710000001000,
    BoardBackups1710000002000,
  ],
  synchronize: false,
  migrationsRun: false,
  logging: process.env.DB_LOGGING === 'true',
});

/**
 * BL-80: the options the running server connects with — the same connection as
 * {@link AppDataSource} plus the wait limits. `pg` sends the three server-side
 * timeouts as connection startup parameters, applies `connectionTimeoutMillis`
 * both to opening a connection and to waiting for a free one in a full pool,
 * and enforces `query_timeout` itself so a frozen server still ends the wait.
 */
export function runtimeDataSourceOptions(): DataSourceOptions {
  return {
    ...AppDataSource.options,
    extra: {
      application_name: RUNTIME_APPLICATION_NAME,
      connectionTimeoutMillis: DATABASE_TIMEOUTS.connectionTimeoutMillis,
      lock_timeout: DATABASE_TIMEOUTS.lockTimeoutMs,
      statement_timeout: DATABASE_TIMEOUTS.statementTimeoutMs,
      query_timeout: DATABASE_TIMEOUTS.queryTimeoutMs,
      idle_in_transaction_session_timeout:
        DATABASE_TIMEOUTS.idleInTransactionTimeoutMs,
      Client: TimeoutDroppingClient,
    },
  };
}
