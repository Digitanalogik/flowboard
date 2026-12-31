import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ConflictException,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { EntityManager, QueryFailedError } from 'typeorm';
import { getRequestContext } from './common/request-context';

export interface PostgresDriverError {
  code?: string;
  constraint?: string;
  detail?: string;
}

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
      return new BadRequestException(
        'Invalid value violates database constraint'
      );
    case '40001':
    case '40P01':
      return new ConflictException(
        'Concurrent modification conflict; please retry'
      );
    default:
      return null;
  }
}

@Catch(QueryFailedError)
export class DatabaseExceptionFilter implements ExceptionFilter<QueryFailedError> {
  private readonly logger = new Logger(DatabaseExceptionFilter.name);

  catch(exception: QueryFailedError, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<{
      status: (statusCode: number) => { json: (body: unknown) => void };
    }>();

    const mapped = translateDatabaseError(exception);
    if (mapped) {
      response.status(mapped.getStatus()).json(mapped.getResponse());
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
    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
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
