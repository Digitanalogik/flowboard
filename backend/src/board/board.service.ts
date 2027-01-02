import { createHash, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
  PreconditionFailedException,
} from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { lockAllWorkflowStates } from '../common';
import { Assignee, Task, WorkflowState } from '../database/entities';
import { MAX_ACTIVE_TASKS_PER_COLUMN } from '../tasks/tasks.service';
import { BoardBackupDto, BoardFileDto, BoardTaskDto } from './board.dto';

/** So that the column has room for the edits after the import. */
const MAX_IMPORTED_VERSION = 1_000_000_000;

type Board = Pick<BoardFileDto, 'states' | 'assignees' | 'tasks'>;

/**
 * Older ones are deleted. One can be as large as the whole board. The app names
 * this amount in `ManageServerBoard.tsx`.
 */
const KEPT_BACKUPS = 10;

function uniqueIds(rows: readonly { id: string }[], list: string): Set<string> {
  const ids = new Set(rows.map(row => row.id));
  if (ids.size < rows.length) {
    throw new BadRequestException(`Two rows in ${list} have the same id`);
  }
  return ids;
}

/** Checks what one row cannot show. */
function checkBoard({ states, assignees, tasks }: Board): void {
  const stateIds = uniqueIds(states, 'states');
  const assigneeIds = uniqueIds(assignees, 'assignees');
  uniqueIds(tasks, 'tasks');
  if (new Set(states.map(s => s.name.toLowerCase())).size < states.length) {
    throw new BadRequestException('Two columns have the same name');
  }
  for (const { stateId, assigneeId } of tasks) {
    if (!stateIds.has(stateId)) {
      throw new BadRequestException('Workflow state does not exist');
    }
    if (assigneeId !== null && !assigneeIds.has(assigneeId)) {
      throw new BadRequestException('Assignee does not exist');
    }
  }
  for (const column of activeColumns(tasks)) {
    if (column.length > MAX_ACTIVE_TASKS_PER_COLUMN) {
      throw new BadRequestException(
        `A workflow state cannot hold more than ${MAX_ACTIVE_TASKS_PER_COLUMN} active tasks`
      );
    }
  }
}

function activeColumns(tasks: readonly BoardTaskDto[]): BoardTaskDto[][] {
  const columns = new Map<string, BoardTaskDto[]>();
  for (const task of tasks) {
    if (task.archivedAt !== null) continue;
    const column = columns.get(task.stateId);
    if (column) column.push(task);
    else columns.set(task.stateId, [task]);
  }
  return [...columns.values()];
}

/** Numbers the rows from 0 without gaps, in the order of their positions. */
function ranks(rows: readonly { id: string; position: number }[]) {
  return [...rows]
    .sort((a, b) => a.position - b.position)
    .map((row, index): [string, number] => [row.id, index]);
}

/**
 * New ids for every row. A page that was open before the import knows only the
 * old ones, so its drag, form or delete cannot hit anything on the new board.
 */
function newIds(rows: readonly { id: string }[]): Map<string, string> {
  return new Map(rows.map(row => [row.id, randomUUID()]));
}

const byId = (a: { id: string }, b: { id: string }) =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0;

/** Field by field, so a new internal column never ends up in a file. */
async function readBoard(
  manager: EntityManager,
  locked: boolean
): Promise<Board> {
  const options = {
    order: { id: 'ASC' as const },
    ...(locked ? { lock: { mode: 'pessimistic_write' as const } } : {}),
  };
  const states = await manager.find(WorkflowState, options);
  const assignees = await manager.find(Assignee, options);
  const tasks = await manager.find(Task, {
    ...options,
    loadEagerRelations: false,
  });
  return {
    states: states
      .map(state => ({
        id: state.id,
        name: state.name,
        color: state.color,
        position: state.position,
        isCompletionState: state.isCompletionState,
        createdAt: state.createdAt.toISOString(),
        updatedAt: state.updatedAt.toISOString(),
      }))
      .sort((a, b) => a.position - b.position),
    assignees: assignees
      .map(person => ({
        id: person.id,
        name: person.name,
        avatarColor: person.avatarColor,
        createdAt: person.createdAt.toISOString(),
        updatedAt: person.updatedAt.toISOString(),
      }))
      .sort(
        (a, b) =>
          Date.parse(a.createdAt) - Date.parse(b.createdAt) || byId(a, b)
      ),
    tasks: tasks
      .map(task => ({
        id: task.id,
        title: task.title,
        description: task.description,
        stateId: task.stateId,
        assigneeId: task.assigneeId,
        priority: task.priority,
        dueDate: task.dueDate,
        position: task.position,
        version: task.version,
        archivedAt: task.archivedAt?.toISOString() ?? null,
        createdAt: task.createdAt.toISOString(),
        updatedAt: task.updatedAt.toISOString(),
      }))
      .sort(
        (a, b) =>
          byId({ id: a.stateId }, { id: b.stateId }) ||
          a.position - b.position ||
          byId(a, b)
      ),
  };
}

const toFile = ({ states, assignees, tasks }: Board): BoardFileDto => ({
  format: 'flowboard',
  version: 1,
  exportedAt: new Date().toISOString(),
  states,
  assignees,
  tasks,
});

/** Changes when anything that an import would delete changes. */
function revisionOf({ states, assignees, tasks }: Board): string {
  return createHash('sha256')
    .update(JSON.stringify([states, assignees, tasks]))
    .digest('base64url');
}

@Injectable()
export class BoardService {
  constructor(private readonly dataSource: DataSource) {}

  /** The three reads see one moment, so no task points to a missing column. */
  export(): Promise<{ file: BoardFileDto; revision: string }> {
    return this.dataSource.transaction('REPEATABLE READ', async manager => {
      const board = await readBoard(manager, false);
      return { file: toFile(board), revision: revisionOf(board) };
    });
  }

  async import(file: BoardFileDto, revision: string): Promise<void> {
    checkBoard(file);
    await this.replace(revision, async () => file);
  }

  async backups(): Promise<BoardBackupDto[]> {
    const rows = (await this.dataSource.query(
      `SELECT "id", "number", "created_at" AS "createdAt",
         "states", "assignees", "tasks"
       FROM "board_backups" ORDER BY "number" DESC`
    )) as (Omit<BoardBackupDto, 'number' | 'createdAt'> & {
      /** The driver gives a bigint as text. */
      number: string;
      createdAt: Date;
    })[];
    return rows.map(row => ({
      ...row,
      number: Number(row.number),
      createdAt: row.createdAt.toISOString(),
    }));
  }

  /** The copy came from the database, so no limit for files applies to it. */
  restore(id: string, revision: string): Promise<void> {
    return this.replace(revision, async manager => {
      const [backup] = (await manager.query(
        `SELECT "board" FROM "board_backups" WHERE "id" = $1`,
        [id]
      )) as { board: BoardFileDto }[];
      if (!backup) throw new NotFoundException('Saved board not found');
      return backup.board;
    });
  }

  /**
   * Replaces every column, person and task in one transaction, and keeps a copy
   * of them. After an error the old board is still there.
   */
  private async replace(
    revision: string,
    next: (manager: EntityManager) => Promise<Board>
  ): Promise<void> {
    await this.dataSource.transaction(async manager => {
      // The usual order: columns, people, tasks. Other writes wait for the
      // columns, and then find that theirs is gone.
      await lockAllWorkflowStates(manager, 'FOR UPDATE');
      const current = await readBoard(manager, true);
      if (revisionOf(current) !== revision) {
        throw new PreconditionFailedException(
          'The board has changed. Look at it again before you replace it.'
        );
      }
      const board = await next(manager);
      await manager.query(
        `INSERT INTO "board_backups" ("states", "assignees", "tasks", "board")
         VALUES ($1, $2, $3, $4)`,
        [
          current.states.length,
          current.assignees.length,
          current.tasks.length,
          JSON.stringify(toFile(current)),
        ]
      );
      await manager.query(
        `DELETE FROM "board_backups" WHERE "number" NOT IN (
           SELECT "number" FROM "board_backups"
           ORDER BY "number" DESC LIMIT $1)`,
        [KEPT_BACKUPS]
      );
      // Only what is in the copy. New people need no lock, so one can appear
      // after the read, and then stays.
      await manager.query(`DELETE FROM "tasks" WHERE "id" = ANY($1::uuid[])`, [
        current.tasks.map(task => task.id),
      ]);
      await manager.query(
        `DELETE FROM "assignees" WHERE "id" = ANY($1::uuid[])`,
        [current.assignees.map(person => person.id)]
      );
      await manager.query(
        `DELETE FROM "workflow_states" WHERE "id" = ANY($1::uuid[])`,
        [current.states.map(state => state.id)]
      );
      await insertBoard(manager, board);
    });
  }
}

async function insertBoard(
  manager: EntityManager,
  { states, assignees, tasks }: Board
): Promise<void> {
  const stateIds = newIds(states);
  const assigneeIds = newIds(assignees);
  const statePositions = new Map(ranks(states));
  const taskPositions = new Map(activeColumns(tasks).flatMap(ranks));

  await manager.query(
    `INSERT INTO "workflow_states"
       ("id", "name", "color", "position", "is_completion_state", "created_at", "updated_at")
     SELECT * FROM unnest($1::uuid[], $2::text[], $3::text[], $4::integer[],
       $5::boolean[], $6::timestamptz[], $7::timestamptz[])`,
    [
      states.map(state => stateIds.get(state.id)),
      states.map(state => state.name),
      states.map(state => state.color),
      states.map(state => statePositions.get(state.id)),
      states.map(state => state.isCompletionState),
      states.map(state => state.createdAt),
      states.map(state => state.updatedAt),
    ]
  );
  await manager.query(
    `INSERT INTO "assignees"
       ("id", "name", "avatar_color", "created_at", "updated_at")
     SELECT * FROM unnest($1::uuid[], $2::text[], $3::text[],
       $4::timestamptz[], $5::timestamptz[])`,
    [
      assignees.map(person => assigneeIds.get(person.id)),
      assignees.map(person => person.name),
      assignees.map(person => person.avatarColor),
      assignees.map(person => person.createdAt),
      assignees.map(person => person.updatedAt),
    ]
  );
  await manager.query(
    `INSERT INTO "tasks"
       ("title", "description", "state_id", "assignee_id", "priority",
        "due_date", "position", "version", "archived_at", "created_at", "updated_at")
     SELECT * FROM unnest($1::text[], $2::text[], $3::uuid[],
       $4::uuid[], $5::task_priority_enum[], $6::date[], $7::integer[],
       $8::integer[], $9::timestamptz[], $10::timestamptz[], $11::timestamptz[])`,
    [
      tasks.map(task => task.title),
      tasks.map(task => task.description),
      tasks.map(task => stateIds.get(task.stateId)),
      tasks.map(task =>
        task.assigneeId === null ? null : assigneeIds.get(task.assigneeId)
      ),
      tasks.map(task => task.priority),
      tasks.map(task => task.dueDate),
      tasks.map(task => taskPositions.get(task.id) ?? task.position),
      tasks.map(task => Math.min(task.version, MAX_IMPORTED_VERSION)),
      tasks.map(task => task.archivedAt),
      tasks.map(task => task.createdAt),
      tasks.map(task => task.updatedAt),
    ]
  );
}
