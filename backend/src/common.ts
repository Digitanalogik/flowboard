import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ConflictException,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { EntityManager, QueryFailedError } from 'typeorm';
import { getRequestContext } from './common/request-context';
import { sanitizeErrorCode } from './common/structured-logger';
import { QUERY_READ_TIMEOUT_MESSAGE } from './database/pg-client';

export interface PostgresDriverError {
  code?: string;
  constraint?: string;
  detail?: string;
}

/**
 * Response surface both filters write to. `setHeader` is needed for the
 * `Retry-After` on a `503` (BL-80).
 */
export interface ErrorResponse {
  status: (statusCode: number) => { json: (body: unknown) => void };
  setHeader: (name: string, value: string) => void;
  /** Set once an `@Res()` handler (the OIDC redirects) has replied. */
  headersSent?: boolean;
  end?: () => void;
}

/** Writes a JSON error unless the response has already started. */
function writeJson(
  response: ErrorResponse,
  statusCode: number,
  body: unknown
): void {
  if (response.headersSent) {
    response.end?.();
    return;
  }
  response.status(statusCode).json(body);
}

/**
 * Seconds a client should wait before retrying a `503` from a wait limit
 * (BL-80). A lost connection carries no such header: its body asks for a
 * reload, and a delay would invite the retry the body warns against.
 */
export const RETRY_AFTER_SECONDS = 5;

/**
 * SQLSTATEs that mean "the database could not answer in time", not "the
 * request was wrong". The statement never ran, or the server rolled it back,
 * so retrying is safe.
 */
const BUSY_DATABASE_CODES = new Set([
  '57014', // query_canceled, raised by statement_timeout
  '55P03', // lock_not_available, raised by lock_timeout
  '25P03', // idle_in_transaction_session_timeout ended the session
  '53300', // too_many_connections
]);

/**
 * The connection went away. A write may have committed before the client
 * lost it, so these never tell a client to simply retry.
 */
const LOST_CONNECTION_CODES = new Set([
  '57P01', // admin_shutdown
  '57P02', // crash_shutdown
  '57P03', // cannot_connect_now
]);

/**
 * `22021` is `character_not_in_repertoire`: PostgreSQL cannot store a NUL
 * character, and a client that sends one deserves `400`, not `500`.
 */
const UNSTORABLE_TEXT_CODE = '22021';

/** Socket-level failures of the pool or of the connection underneath it. */
const LOST_SOCKET_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ECONNABORTED',
  'ETIMEDOUT',
  'EPIPE',
  'ENOTFOUND',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EAI_AGAIN',
]);

/**
 * `pg` and `pg-pool` raise these as plain `Error`s. TypeORM only wraps what
 * happens inside `QueryRunner.query`, and it awaits `connect()` before the
 * `try`, so a saturated pool or a dead server never becomes a
 * `QueryFailedError`. A kill does reach the filter wrapped, however, with no
 * SQLSTATE at all: `QueryFailedError` carries only the driver's message.
 */
const BUSY_ERROR_MESSAGES = new Set([
  'timeout exceeded when trying to connect',
  'Cannot use a pool after calling end on the pool',
]);

const LOST_CONNECTION_MESSAGES = new Set([
  'Connection terminated due to connection timeout',
  'Connection terminated unexpectedly',
  'Connection terminated',
  QUERY_READ_TIMEOUT_MESSAGE,
  'Client has encountered a connection error and is not queryable',
  'Client was closed and is not queryable',
]);

export interface LockedWorkflowStateRow {
  id: string;
  position: number;
  created_at?: Date | string;
}

export type WorkflowStateLockMode = 'FOR NO KEY UPDATE' | 'FOR UPDATE';

const WORKFLOW_STATES_LOCK_NS = 0x46425753; // 'FBWS'
const WORKFLOW_STATES_LOCK_KEY = 1;

export function getPostgresDriverError(
  error: unknown
): PostgresDriverError | null {
  if (!(error instanceof QueryFailedError)) return null;
  const driverError = error.driverError as PostgresDriverError | undefined;
  return driverError ?? null;
}

export function rethrowDatabaseConflict(
  error: unknown,
  message: string,
  constraint?: string
): never {
  const driverError = getPostgresDriverError(error);
  if (
    driverError?.code === '23505' &&
    (!constraint ||
      !driverError.constraint ||
      driverError.constraint === constraint)
  ) {
    throw new ConflictException(message);
  }
  throw error;
}

export function translateDatabaseError(
  error: QueryFailedError
): HttpException | null {
  const driverError = error.driverError as PostgresDriverError | undefined;
  switch (driverError?.code) {
    case '23505': {
      switch (driverError.constraint) {
        case 'uq_workflow_states_lower_name':
          return new ConflictException(
            'A workflow state with this name already exists'
          );
        case 'uq_workflow_states_position':
          return new ConflictException(
            'Workflow state ordering conflict; please retry'
          );
        case 'uq_tasks_state_active_position':
          return new ConflictException('Task ordering conflict; please retry');
        default:
          return new ConflictException('Resource conflict');
      }
    }
    case '23503': {
      if (driverError.detail?.includes('still referenced')) {
        return new ConflictException(
          'Resource cannot be deleted because it is still referenced'
        );
      }
      return new BadRequestException('Referenced resource does not exist');
    }
    case '23514':
    // A text that is too long. Emoji variants count once in the DTO check.
    case '22001':
      return new BadRequestException(
        'Invalid value violates database constraint'
      );
    case UNSTORABLE_TEXT_CODE:
      return new BadRequestException(
        'Text contains characters the database cannot store'
      );
    case '40001':
    case '40P01':
      return new ConflictException(
        'Concurrent modification conflict; please retry'
      );
    case '57014':
    case '55P03':
    case '25P03':
    case '53300':
      return new ServiceUnavailableException(DATABASE_BUSY_MESSAGE);
    case '57P01':
    case '57P02':
    case '57P03':
      return new ServiceUnavailableException(DATABASE_CONNECTION_LOST_MESSAGE);
    default:
      return null;
  }
}

/** SQLSTATE of a `QueryFailedError` or of a bare driver error, if any. */
function driverCode(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const wrapped = error instanceof QueryFailedError ? error.driverError : error;
  if (typeof wrapped !== 'object' || wrapped === null) return null;
  const code = (wrapped as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

/**
 * BL-80: the sanitized label for a log line. Only a SQLSTATE, a socket code
 * or a generic marker — never SQL, a driver message, a host or a parameter.
 */
export function databaseErrorLabel(error: unknown): string {
  const code = driverCode(error);
  if (code === null) return 'DB_UNAVAILABLE';
  if (/^[0-9A-Z]{5}$/.test(code)) return `DB_${code}`;
  return LOST_SOCKET_CODES.has(code) ? code : 'DB_UNAVAILABLE';
}

/** What a `503` tells the client: try again, or check what was saved first. */
export type UnavailableKind = 'busy' | 'connection';

function unavailableKind(error: unknown): UnavailableKind | null {
  const code = driverCode(error);
  if (code !== null) {
    if (BUSY_DATABASE_CODES.has(code)) return 'busy';
    if (LOST_CONNECTION_CODES.has(code) || LOST_SOCKET_CODES.has(code)) {
      return 'connection';
    }
    return null;
  }
  if (typeof error !== 'object' || error === null) return null;
  const message = (error as { message?: unknown }).message;
  if (typeof message !== 'string') return null;
  if (BUSY_ERROR_MESSAGES.has(message)) return 'busy';
  if (LOST_CONNECTION_MESSAGES.has(message)) return 'connection';
  return null;
}

/**
 * BL-80: a database that timed out, is saturated or is unreachable. These
 * arrive either wrapped in a `QueryFailedError` (a kill has no SQLSTATE) or as
 * a plain `Error` from `pg`/`pg-pool`; all of them answer `503`, with
 * `Retry-After` only when retrying is safe.
 */
export function isDatabaseUnavailableError(error: unknown): boolean {
  return unavailableKind(error) !== null;
}

/** The 503 message for a wait limit or a saturated pool. */
export const DATABASE_BUSY_MESSAGE = 'The database is busy; please retry';

/**
 * The 503 message when the connection went away: a write may have committed
 * before the client noticed, so the client must not simply retry.
 */
export const DATABASE_CONNECTION_LOST_MESSAGE =
  'The database connection was lost; reload the board to see what was saved';

/**
 * Records a sanitized code for the access log. A `DB_<sqlstate>` recorded by
 * the error-code interceptor is kept; anything else becomes `DB_UNAVAILABLE`.
 */
function recordUnavailableCode(): void {
  const context = getRequestContext();
  if (context && !context.errorCode?.startsWith('DB_')) {
    context.errorCode = 'DB_UNAVAILABLE';
  }
}

/**
 * Writes the one `503` shape both filters use: a generic body, plus
 * `Retry-After` when retrying is the right answer.
 */
export function respondDatabaseUnavailable(
  response: ErrorResponse,
  kind: UnavailableKind = 'busy'
): void {
  recordUnavailableCode();
  // BL-80 review: only a wait limit is worth retrying. A lost connection may
  // have committed the write, so its body asks for a reload and a delay here
  // would invite exactly the retry that message warns against.
  if (kind === 'busy' && !response.headersSent) {
    response.setHeader('Retry-After', String(RETRY_AFTER_SECONDS));
  }
  writeJson(response, HttpStatus.SERVICE_UNAVAILABLE, {
    statusCode: HttpStatus.SERVICE_UNAVAILABLE,
    message:
      kind === 'busy'
        ? DATABASE_BUSY_MESSAGE
        : DATABASE_CONNECTION_LOST_MESSAGE,
  });
}

@Catch(QueryFailedError)
export class DatabaseExceptionFilter implements ExceptionFilter<QueryFailedError> {
  private readonly logger = new Logger(DatabaseExceptionFilter.name);

  catch(exception: QueryFailedError, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<ErrorResponse>();

    const mapped = translateDatabaseError(exception);
    if (mapped) {
      if (mapped.getStatus() === HttpStatus.SERVICE_UNAVAILABLE) {
        // BL-80: a wait limit or a server that went away. Only a wait limit
        // carries `Retry-After`; only the sanitized code is logged.
        respondDatabaseUnavailable(
          response,
          unavailableKind(exception) ?? 'busy'
        );
        this.logger.error(
          `Database wait limit reached (code=${databaseErrorLabel(
            exception
          )}, requestId=${getRequestContext()?.requestId ?? 'none'})`
        );
        return;
      }
      writeJson(response, mapped.getStatus(), mapped.getResponse());
      return;
    }

    // BL-80 review: a killed server arrives here as a `QueryFailedError` with
    // no SQLSTATE — "Connection terminated unexpectedly" — so the code switch
    // above never sees it.
    if (isDatabaseUnavailableError(exception)) {
      respondDatabaseUnavailable(
        response,
        unavailableKind(exception) ?? 'busy'
      );
      this.logger.error(
        `Database connection lost (code=${databaseErrorLabel(
          exception
        )}, requestId=${getRequestContext()?.requestId ?? 'none'})`
      );
      return;
    }

    const driverError = exception.driverError as
      PostgresDriverError | undefined;
    this.logger.error(
      `Unhandled database error (code=${
        driverError?.code ?? 'unknown'
      }, requestId=${getRequestContext()?.requestId ?? 'none'})`,
      exception.stack
    );
    writeJson(response, HttpStatus.INTERNAL_SERVER_ERROR, {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Internal server error',
    });
  }
}

/**
 * BL-80: Nest reverses the global filter list before matching and `@Catch()`
 * matches everything, so `DatabaseExceptionFilter` has to be registered last
 * in `app.module.ts` to be tried first. This filter then answers `503` — with
 * `Retry-After` when a retry is safe — for the plain `Error`s that `pg` and
 * `pg-pool` raise without TypeORM wrapping them — a saturated pool, a dead
 * server, an ended pool — and otherwise keeps the default behaviour for
 * `HttpException` (`400`, `401`, `403`, `404`, `409`, `429`, …) and for unknown
 * errors (`500`).
 */
@Catch()
export class DatabaseUnavailableExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(DatabaseUnavailableExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<ErrorResponse>();

    if (isDatabaseUnavailableError(exception)) {
      respondDatabaseUnavailable(
        response,
        unavailableKind(exception) ?? 'busy'
      );
      this.logger.error(
        `Database unavailable (code=${databaseErrorLabel(
          exception
        )}, requestId=${getRequestContext()?.requestId ?? 'none'})`
      );
      return;
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      writeJson(
        response,
        status,
        typeof body === 'object' && body !== null
          ? body
          : { statusCode: status, message: body }
      );
      return;
    }

    this.logger.error(
      `Unhandled error (code=${sanitizeErrorCode(exception)}, requestId=${
        getRequestContext()?.requestId ?? 'none'
      })`,
      exception instanceof Error ? exception.stack : undefined
    );
    writeJson(response, HttpStatus.INTERNAL_SERVER_ERROR, {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: 'Internal server error',
    });
  }
}

export function normalizeUuid(id: string): string {
  return id.toLowerCase();
}

export function sortUniqueIds(ids: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const id of ids) {
    unique.add(normalizeUuid(id));
  }
  return [...unique].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

export async function lockWorkflowStates(
  manager: EntityManager,
  stateIds: readonly string[],
  mode: WorkflowStateLockMode = 'FOR NO KEY UPDATE'
): Promise<Set<string>> {
  const sortedIds = sortUniqueIds(stateIds);
  if (sortedIds.length === 0) return new Set<string>();

  const rows = (await manager.query(
    `SELECT "id" FROM "workflow_states" WHERE "id" = ANY($1::uuid[]) ORDER BY "id" ASC ${mode}`,
    [sortedIds]
  )) as Array<{ id: string }>;

  return new Set(rows.map(row => normalizeUuid(row.id)));
}

export async function lockAllWorkflowStates(
  manager: EntityManager,
  mode: WorkflowStateLockMode = 'FOR UPDATE'
): Promise<LockedWorkflowStateRow[]> {
  if (mode === 'FOR UPDATE') {
    await manager.query(`SELECT pg_advisory_xact_lock($1, $2)`, [
      WORKFLOW_STATES_LOCK_NS,
      WORKFLOW_STATES_LOCK_KEY,
    ]);
  }

  const rows = (await manager.query(
    `SELECT "id", "position", "created_at" FROM "workflow_states" ORDER BY "id" ASC ${mode}`
  )) as LockedWorkflowStateRow[];

  return rows.map(row => ({
    ...row,
    id: normalizeUuid(row.id),
  }));
}
