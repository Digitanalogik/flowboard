import { resolveIntegrationConfig } from './config';

// jest `setupFiles`: runs before the test framework and before
// `src/database/data-source.ts` evaluates `process.env` for `AppModule`, so
// the Nest application under test connects to this run's disposable database.
// The generated name is persisted via `FLOWBOARD_IT_DB_NAME` so every module
// observing this run resolves the same disposable database. `DB_SSL` is
// forced off so host-environment SSL settings cannot break (or exit) the
// harness connection to a plain-socket disposable server.
const config = resolveIntegrationConfig();
process.env.DB_HOST = config.host;
process.env.DB_PORT = String(config.port);
process.env.DB_USER = config.user;
process.env.DB_PASSWORD = config.password;
process.env.DB_NAME = config.database;
process.env.DB_SSL = 'false';
process.env.FLOWBOARD_IT_DB_NAME = config.database;
