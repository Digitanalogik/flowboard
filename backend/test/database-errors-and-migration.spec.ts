import {
  ArgumentsHost,
  BadRequestException,
  ConflictException,
  HttpStatus,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { QueryFailedError, QueryRunner } from 'typeorm';
import { Client } from 'pg';
import {
  QUERY_READ_TIMEOUT_MESSAGE,
  TimeoutDroppingClient,
} from '../src/database/pg-client';
import {
  DatabaseExceptionFilter,
  DatabaseUnavailableExceptionFilter,
  databaseErrorLabel,
  isDatabaseUnavailableError,
  normalizeUuid,
  RETRY_AFTER_SECONDS,
  sortUniqueIds,
  translateDatabaseError,
} from '../src/common';
import {
  AppDataSource,
  DATABASE_TIMEOUTS,
  RUNTIME_APPLICATION_NAME,
  runtimeDataSourceOptions,
} from '../src/database/data-source';
import { InitialSchema1710000000000 } from '../src/database/migrations/1710000000000-InitialSchema';

function makeQueryFailedError(driverError: {
  code?: string;
  constraint?: string;
  detail?: string;
  message?: string;
}): QueryFailedError {
  // A real driver raises an `Error`; `QueryFailedError` copies its `name`-less
  // properties and takes its message from `driverError.toString()`.
  const error = Object.assign(
    new Error(driverError.message ?? 'driver error'),
    driverError.code === undefined ? {} : { code: driverError.code },
    driverError.constraint === undefined
      ? {}
      : { constraint: driverError.constraint },
    driverError.detail === undefined ? {} : { detail: driverError.detail }
  );
  return new QueryFailedError('SELECT 1', [], error);
}

/** Response stub of both exception filters, including `setHeader`. */
function responseStub() {
  const json = jest.fn();
  const status = jest.fn(() => ({ json }));
  const setHeader = jest.fn();
  const host = {
    switchToHttp: () => ({
      getResponse: () => ({ status, setHeader }),
    }),
  } as unknown as ArgumentsHost;
  return { host, json, status, setHeader };
}

describe('DatabaseExceptionFilter & translateDatabaseError', () => {
  it('translates 23505 unique violations using constraint-specific messages', () => {
    const stateName = translateDatabaseError(
      makeQueryFailedError({
        code: '23505',
        constraint: 'uq_workflow_states_lower_name',
      })
    );
    expect(stateName).toBeInstanceOf(ConflictException);
    expect(stateName?.message).toBe(
      'A workflow state with this name already exists'
    );

    const statePos = translateDatabaseError(
      makeQueryFailedError({
        code: '23505',
        constraint: 'uq_workflow_states_position',
      })
    );
    expect(statePos).toBeInstanceOf(ConflictException);
    expect(statePos?.message).toBe(
      'Workflow state ordering conflict; please retry'
    );

    const taskPos = translateDatabaseError(
      makeQueryFailedError({
        code: '23505',
        constraint: 'uq_tasks_state_active_position',
      })
    );
    expect(taskPos).toBeInstanceOf(ConflictException);
    expect(taskPos?.message).toBe('Task ordering conflict; please retry');

    const generic = translateDatabaseError(
      makeQueryFailedError({ code: '23505' })
    );
    expect(generic).toBeInstanceOf(ConflictException);
  });

  it('translates 23503 foreign key violations cleanly', () => {
    const restricted = translateDatabaseError(
      makeQueryFailedError({
        code: '23503',
        detail:
          'Key (id)=(11111111-1111-4111-8111-111111111111) is still referenced from table "tasks".',
      })
    );
    expect(restricted).toBeInstanceOf(ConflictException);

    const missingParent = translateDatabaseError(
      makeQueryFailedError({
        code: '23503',
        detail:
          'Key (state_id)=(11111111-1111-4111-8111-111111111111) is not present in table "workflow_states".',
      })
    );
    expect(missingParent).toBeInstanceOf(BadRequestException);
  });

  it('translates 23514 check violations and 40001 / 40P01 concurrency errors', () => {
    expect(
      translateDatabaseError(makeQueryFailedError({ code: '23514' }))
    ).toBeInstanceOf(BadRequestException);
    expect(
      translateDatabaseError(makeQueryFailedError({ code: '40001' }))
    ).toBeInstanceOf(ConflictException);
    expect(
      translateDatabaseError(makeQueryFailedError({ code: '40P01' }))
    ).toBeInstanceOf(ConflictException);
    expect(
      translateDatabaseError(makeQueryFailedError({ code: '42P01' }))
    ).toBeNull();
  });

  it('sends mapped HTTP status/body and sanitizes unhandled QueryFailedError codes', () => {
    const filter = new DatabaseExceptionFilter();
    const { host, json, status, setHeader } = responseStub();

    filter.catch(makeQueryFailedError({ code: '40P01' }), host);
    expect(status).toHaveBeenCalledWith(HttpStatus.CONFLICT);
    expect(json).toHaveBeenCalledWith(
      expect.objectContaining({
        statusCode: HttpStatus.CONFLICT,
        message: 'Concurrent modification conflict; please retry',
      })
    );
    expect(setHeader).not.toHaveBeenCalled();

    status.mockClear();
    json.mockClear();
    const loggerSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    filter.catch(makeQueryFailedError({ code: 'XX000' }), host);
    expect(loggerSpy).toHaveBeenCalledTimes(1);
    loggerSpy.mockRestore();
    expect(status).toHaveBeenCalledWith(HttpStatus.INTERNAL_SERVER_ERROR);
    expect(json).toHaveBeenCalledWith({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Internal server error',
    });
  });

  it('maps wait-limit SQLSTATEs to 503 and an unstorable character to 400', () => {
    for (const code of ['57014', '55P03', '25P03', '53300']) {
      const mapped = translateDatabaseError(makeQueryFailedError({ code }));
      expect(mapped).toBeInstanceOf(ServiceUnavailableException);
      expect(mapped?.getStatus()).toBe(503);
      expect(mapped?.message).toBe('The database is busy; please retry');
    }

    // A server that shut down may have committed a write before it went: the
    // client is told to check, not to retry blindly.
    for (const code of ['57P01', '57P02', '57P03']) {
      const mapped = translateDatabaseError(makeQueryFailedError({ code }));
      expect(mapped).toBeInstanceOf(ServiceUnavailableException);
      expect(mapped?.message).toBe(
        'The database connection was lost; reload the board to see what was saved'
      );
    }

    const nul = translateDatabaseError(
      makeQueryFailedError({
        code: '22021',
        message:
          'invalid byte sequence for encoding "UTF8": 0x00 (SQL: INSERT INTO "tasks")',
      })
    );
    expect(nul).toBeInstanceOf(BadRequestException);
    expect(nul?.getStatus()).toBe(400);
    expect(JSON.stringify(nul?.getResponse())).not.toMatch(
      /22021|UTF8|0x00|INSERT|SQL/i
    );
  });

  it('answers 503 when a killed connection reaches the QueryFailedError filter without a SQLSTATE', () => {
    // BL-80 review finding 2: killing PostgreSQL wraps the driver error, but
    // the wrapper carries no SQLSTATE, so a code switch alone answered 500.
    const loggerSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const filter = new DatabaseExceptionFilter();
    const { host, json, status, setHeader } = responseStub();

    filter.catch(
      makeQueryFailedError({
        message: 'Connection terminated unexpectedly',
      }),
      host
    );

    expect(status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    // BL-80 review: a lost connection is not a retry, so it carries no
    // `Retry-After`. The body tells the client to reload instead.
    expect(setHeader).not.toHaveBeenCalled();
    expect(json).toHaveBeenCalledWith({
      statusCode: HttpStatus.SERVICE_UNAVAILABLE,
      message:
        'The database connection was lost; reload the board to see what was saved',
    });
    expect(JSON.stringify(json.mock.calls)).not.toMatch(
      /Connection terminated|SQL|timeout/i
    );
    expect(loggerSpy).toHaveBeenCalledTimes(1);
    const [message] = loggerSpy.mock.calls[0] ?? [];
    expect(String(message)).toContain('code=DB_UNAVAILABLE');
    expect(String(message)).not.toMatch(/Connection terminated/i);
    loggerSpy.mockRestore();
  });

  it('answers a wait limit with 503, Retry-After and a sanitized body, logging only the code', () => {
    const loggerSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const filter = new DatabaseExceptionFilter();
    const { host, json, status, setHeader } = responseStub();

    filter.catch(
      makeQueryFailedError({
        code: '55P03',
        message:
          'canceling statement due to lock timeout (SQL: SELECT * FROM workflow_states)',
      }),
      host
    );

    expect(status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    expect(setHeader).toHaveBeenCalledWith(
      'Retry-After',
      String(RETRY_AFTER_SECONDS)
    );
    expect(json).toHaveBeenCalledWith({
      statusCode: HttpStatus.SERVICE_UNAVAILABLE,
      message: 'The database is busy; please retry',
    });
    expect(JSON.stringify(json.mock.calls)).not.toMatch(
      /55P03|workflow_states|SELECT|lock timeout|SQL/i
    );
    expect(loggerSpy).toHaveBeenCalledTimes(1);
    const [message] = loggerSpy.mock.calls[0] ?? [];
    expect(String(message)).toContain('code=DB_55P03');
    expect(String(message)).not.toMatch(/workflow_states|SELECT|lock timeout/i);
    loggerSpy.mockRestore();
  });

  it('recognizes the raw errors pg and pg-pool raise outside QueryFailedError', () => {
    const poolTimeout = new Error('timeout exceeded when trying to connect');
    expect(isDatabaseUnavailableError(poolTimeout)).toBe(true);

    const refused = Object.assign(new Error('connect ECONNREFUSED'), {
      code: 'ECONNREFUSED',
    });
    expect(isDatabaseUnavailableError(refused)).toBe(true);
    expect(
      isDatabaseUnavailableError(
        new Error('Connection terminated unexpectedly')
      )
    ).toBe(true);
    expect(
      isDatabaseUnavailableError(makeQueryFailedError({ code: '57014' }))
    ).toBe(true);
    // A kill arrives wrapped, with the driver's message and no SQLSTATE.
    expect(
      isDatabaseUnavailableError(
        makeQueryFailedError({ message: 'Connection terminated unexpectedly' })
      )
    ).toBe(true);
    // `query_timeout` is pg's own timer, raised when the server stops answering.
    expect(isDatabaseUnavailableError(new Error('Query read timeout'))).toBe(
      true
    );

    // Ordinary application failures stay ordinary.
    expect(isDatabaseUnavailableError(new Error('boom'))).toBe(false);
    expect(isDatabaseUnavailableError(new BadRequestException('bad'))).toBe(
      false
    );
    expect(
      isDatabaseUnavailableError(makeQueryFailedError({ code: 'XX000' }))
    ).toBe(false);

    expect(databaseErrorLabel(makeQueryFailedError({ code: '57014' }))).toBe(
      'DB_57014'
    );
    expect(databaseErrorLabel(refused)).toBe('ECONNREFUSED');
    expect(databaseErrorLabel(poolTimeout)).toBe('DB_UNAVAILABLE');
  });

  it('answers a raw pool timeout with 503 and keeps HttpException and unknown errors as they were', () => {
    const loggerSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const filter = new DatabaseUnavailableExceptionFilter();

    // A full pool: TypeORM never wraps this one, so the catch-all filter owns it.
    const exhausted = responseStub();
    filter.catch(
      new Error('timeout exceeded when trying to connect'),
      exhausted.host
    );
    expect(exhausted.status).toHaveBeenCalledWith(
      HttpStatus.SERVICE_UNAVAILABLE
    );
    expect(exhausted.setHeader).toHaveBeenCalledWith(
      'Retry-After',
      String(RETRY_AFTER_SECONDS)
    );
    expect(exhausted.json).toHaveBeenCalledWith({
      statusCode: HttpStatus.SERVICE_UNAVAILABLE,
      message: 'The database is busy; please retry',
    });
    expect(JSON.stringify(exhausted.json.mock.calls)).not.toMatch(
      /timeout|pool|SQL/i
    );

    // An HttpException keeps its own status and body, with no Retry-After.
    // A lost connection is a different message from a full pool: a write may
    // have committed before the client lost it.
    const lost = responseStub();
    filter.catch(
      Object.assign(new Error('connect ECONNREFUSED 10.0.0.5:5432'), {
        code: 'ECONNREFUSED',
      }),
      lost.host
    );
    expect(lost.status).toHaveBeenCalledWith(HttpStatus.SERVICE_UNAVAILABLE);
    expect(lost.setHeader).not.toHaveBeenCalled();
    expect(lost.json).toHaveBeenCalledWith({
      statusCode: HttpStatus.SERVICE_UNAVAILABLE,
      message:
        'The database connection was lost; reload the board to see what was saved',
    });
    expect(JSON.stringify(lost.json.mock.calls)).not.toMatch(
      /ECONNREFUSED|10\.0\.0\.5|5432/
    );

    const validation = responseStub();
    const badRequest = new BadRequestException('title must be longer');
    filter.catch(badRequest, validation.host);
    expect(validation.status).toHaveBeenCalledWith(400);
    expect(validation.json).toHaveBeenCalledWith(badRequest.getResponse());
    expect(validation.setHeader).not.toHaveBeenCalled();

    // Anything else is still a sanitized 500.
    const unknown = responseStub();
    filter.catch(new Error('boom: /srv/secret and SQL SELECT 1'), unknown.host);
    expect(unknown.status).toHaveBeenCalledWith(
      HttpStatus.INTERNAL_SERVER_ERROR
    );
    expect(unknown.json).toHaveBeenCalledWith({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Internal server error',
    });
    expect(unknown.setHeader).not.toHaveBeenCalled();
    const unknownLog = String(loggerSpy.mock.calls.at(-1)?.[0] ?? '');
    expect(unknownLog).toContain('code=INTERNAL_ERROR');
    expect(unknownLog).not.toMatch(/SELECT 1|\/srv\/secret/);

    expect(loggerSpy).toHaveBeenCalledTimes(3);
    loggerSpy.mockRestore();
  });

  it('does not write a second response when the headers have already gone out', () => {
    const loggerSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const end = jest.fn();
    const status = jest.fn();
    const setHeader = jest.fn();
    const host = {
      switchToHttp: () => ({
        getResponse: () => ({ status, setHeader, headersSent: true, end }),
      }),
    } as unknown as ArgumentsHost;

    new DatabaseUnavailableExceptionFilter().catch(
      new Error('timeout exceeded when trying to connect'),
      host
    );

    expect(status).not.toHaveBeenCalled();
    expect(setHeader).not.toHaveBeenCalled();
    expect(end).toHaveBeenCalledTimes(1);
    loggerSpy.mockRestore();
  });

  it('gives the runtime pool the wait limits and leaves migrations without any', () => {
    const runtime = runtimeDataSourceOptions();
    expect(runtime).toEqual({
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
    });

    // The bounds the numbers must respect: the lock limit outlasts CI's 20 s
    // shutdown drill, and one statement — with its wait for a connection —
    // stays under the 30 s Nginx and container grace ceiling. The client-side
    // `query_timeout` is the bound when the server stops answering at all, so
    // it is the one to measure against.
    expect(DATABASE_TIMEOUTS.lockTimeoutMs).toBeGreaterThan(20_000);
    for (const value of Object.values(DATABASE_TIMEOUTS)) {
      expect(value).toBeLessThan(30_000);
    }
    expect(DATABASE_TIMEOUTS.queryTimeoutMs).toBeGreaterThan(
      DATABASE_TIMEOUTS.statementTimeoutMs
    );
    expect(
      DATABASE_TIMEOUTS.connectionTimeoutMillis +
        DATABASE_TIMEOUTS.queryTimeoutMs
    ).toBeLessThan(30_000);

    // The migration connection (the CLI, the init container and the test
    // harness) keeps no limit at all.
    expect(AppDataSource.options.extra).toBeUndefined();
  });

  it('drops the connection when the client-side query limit fires, and only then', async () => {
    // BL-80 round 2: `pg` rejects the caller on `query_timeout` and keeps the
    // connection, so the abandoned transaction comes back to the pool. This
    // client ends the connection on that one message and leaves every other
    // failure alone.
    const client = new TimeoutDroppingClient({
      host: '127.0.0.1',
      port: 1,
      user: 'nobody',
      database: 'none',
    });
    const end = jest.spyOn(client, 'end').mockResolvedValue(undefined);
    const query = jest.spyOn(Client.prototype, 'query');

    query.mockRejectedValueOnce(new Error(QUERY_READ_TIMEOUT_MESSAGE));
    await expect(client.query('SELECT 1')).rejects.toThrow(
      QUERY_READ_TIMEOUT_MESSAGE
    );
    expect(end).toHaveBeenCalledTimes(1);

    query.mockRejectedValueOnce(new Error('boom'));
    await expect(client.query('SELECT 1')).rejects.toThrow('boom');
    expect(end).toHaveBeenCalledTimes(1);

    query.mockRestore();
  });

  it('canonicalizes, deduplicates, and sorts UUIDs in deterministic ascending order', () => {
    expect(normalizeUuid('AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA')).toBe(
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    );
    expect(
      sortUniqueIds([
        'BBBBBBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB',
        'AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA',
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        '11111111-1111-4111-8111-111111111111',
      ])
    ).toEqual([
      '11111111-1111-4111-8111-111111111111',
      'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    ]);
  });
});

describe('InitialSchema fresh-baseline migration', () => {
  it('creates the complete schema inline without pgcrypto or legacy-data diagnostics', async () => {
    const migration = new InitialSchema1710000000000();
    const upQueries: string[] = [];
    const runner = {
      query: jest.fn(async (sql: string) => {
        upQueries.push(sql.replace(/\s+/g, ' ').trim());
        return [];
      }),
    } as unknown as QueryRunner;

    await migration.up(runner);

    const ddl = upQueries.join(' ');
    expect(ddl).not.toContain('pgcrypto');
    expect(ddl).toContain('CREATE TYPE "task_priority_enum"');
    expect(ddl).toContain('"version" integer NOT NULL DEFAULT 1');
    expect(ddl).toContain(
      'GENERATED ALWAYS AS (CASE WHEN "archived_at" IS NULL THEN "position" END) STORED'
    );
    expect(ddl).toContain(
      '"uq_tasks_state_active_position" UNIQUE ("state_id", "active_position") DEFERRABLE INITIALLY DEFERRED'
    );
    expect(ddl).toContain(
      '"uq_workflow_states_position" UNIQUE ("position") DEFERRABLE INITIALLY DEFERRED'
    );
    // Fresh installs carry no legacy rows to diagnose: zero SELECT probes run.
    expect(upQueries.some(sql => sql.startsWith('SELECT'))).toBe(false);
  });
});
