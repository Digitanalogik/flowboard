import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { DataSource } from 'typeorm';
import { Assignee, Task, WorkflowState } from './entities';
import { InitialSchema1710000000000 } from './migrations/1710000000000-InitialSchema';
import { ActivePositionMetadata1710000001000 } from './migrations/1710000001000-ActivePositionMetadata';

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

const ssl = buildSslConfig();

export const AppDataSource = new DataSource({
  type: 'postgres',
  host: process.env.DB_HOST ?? 'localhost',
  port: Number(process.env.DB_PORT ?? 5432),
  username: process.env.DB_USER ?? 'flowboard',
  password: process.env.DB_PASSWORD ?? 'flowboard',
  database: process.env.DB_NAME ?? 'flowboard',
  ssl,
  entities: [WorkflowState, Assignee, Task],
  migrations: [InitialSchema1710000000000, ActivePositionMetadata1710000001000],
  synchronize: false,
  migrationsRun: false,
  logging: process.env.DB_LOGGING === 'true',
});
