import { BadRequestException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { lockAllWorkflowStates, normalizeUuid } from '../common';
import { Assignee, Task, WorkflowState } from '../database/entities';
import { MAX_ACTIVE_TASKS_PER_COLUMN } from '../tasks/tasks.service';
import { BoardFileDto, BoardTaskDto } from './board.dto';

function uniqueIds(rows: readonly { id: string }[], list: string): Set<string> {
  const ids = new Set(rows.map(row => normalizeUuid(row.id)));
  if (ids.size < rows.length) {
    throw new BadRequestException(`Two rows in ${list} have the same id`);
  }
  return ids;
}

/** Numbers the rows from 0 without gaps, in the order of their positions. */
function ranks(rows: readonly { id: string; position: number }[]) {
  return new Map(
    [...rows]
      .sort((a, b) => a.position - b.position)
      .map((row, index) => [row.id, index])
  );
}

/** Checks what one row cannot show, and numbers the active cards again. */
function taskPositions({ states, assignees, tasks }: BoardFileDto) {
  const stateIds = uniqueIds(states, 'states');
  const assigneeIds = uniqueIds(assignees, 'assignees');
  uniqueIds(tasks, 'tasks');
  if (new Set(states.map(s => s.name.toLowerCase())).size < states.length) {
    throw new BadRequestException('Two columns have the same name');
  }

  const columns = new Map<string, BoardTaskDto[]>();
  for (const task of tasks) {
    const stateId = normalizeUuid(task.stateId);
    if (!stateIds.has(stateId)) {
      throw new BadRequestException('Workflow state does not exist');
    }
    if (
      task.assigneeId !== null &&
      !assigneeIds.has(normalizeUuid(task.assigneeId))
    ) {
      throw new BadRequestException('Assignee does not exist');
    }
    if (task.archivedAt === null) {
      const column = columns.get(stateId);
      if (column) column.push(task);
      else columns.set(stateId, [task]);
    }
  }

  const positions = new Map<string, number>();
  for (const column of columns.values()) {
    if (column.length > MAX_ACTIVE_TASKS_PER_COLUMN) {
      throw new BadRequestException(
        `A workflow state cannot hold more than ${MAX_ACTIVE_TASKS_PER_COLUMN} active tasks`
      );
    }
    for (const [id, position] of ranks(column)) positions.set(id, position);
  }
  return positions;
}

@Injectable()
export class BoardService {
  constructor(private readonly dataSource: DataSource) {}

  /** The three reads see one moment, so no task points to a missing column. */
  export(): Promise<BoardFileDto> {
    return this.dataSource.transaction('REPEATABLE READ', async manager => {
      const states = await manager.find(WorkflowState, {
        order: { position: 'ASC' },
      });
      const assignees = await manager.find(Assignee, {
        order: { createdAt: 'ASC', id: 'ASC' },
      });
      const tasks = await manager.find(Task, {
        loadEagerRelations: false,
        order: { stateId: 'ASC', position: 'ASC', id: 'ASC' },
      });
      // Field by field, so a new internal column never ends up in a file.
      return {
        format: 'flowboard',
        version: 1,
        exportedAt: new Date().toISOString(),
        states: states.map(state => ({
          id: state.id,
          name: state.name,
          color: state.color,
          position: state.position,
          isCompletionState: state.isCompletionState,
          createdAt: state.createdAt.toISOString(),
          updatedAt: state.updatedAt.toISOString(),
        })),
        assignees: assignees.map(person => ({
          id: person.id,
          name: person.name,
          avatarColor: person.avatarColor,
          createdAt: person.createdAt.toISOString(),
          updatedAt: person.updatedAt.toISOString(),
        })),
        tasks: tasks.map(task => ({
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
        })),
      };
    });
  }

  /**
   * Replaces every column, person and task in one transaction: after an error
   * the old board is still there.
   */
  async replace(file: BoardFileDto): Promise<void> {
    const { states, assignees, tasks } = file;
    const positions = taskPositions(file);
    const statePositions = ranks(states);

    await this.dataSource.transaction(async manager => {
      // The usual order: columns, people, tasks. Other writes wait for the
      // columns, and then find that theirs is gone.
      await lockAllWorkflowStates(manager, 'FOR UPDATE');
      await manager.query(
        `SELECT "id" FROM "assignees" ORDER BY "id" FOR UPDATE`
      );
      const present = (await manager.query(
        `SELECT "id", "version" FROM "tasks" WHERE "id" = ANY($1::uuid[]) ORDER BY "id" FOR UPDATE`,
        [tasks.map(task => task.id)]
      )) as { id: string; version: number }[];
      // A form that is open elsewhere knows the version of today's task. The
      // one from the file needs a higher number, or that form could save over
      // it without a conflict.
      const versions = new Map(present.map(row => [row.id, row.version + 1]));

      await manager.query(`DELETE FROM "tasks"`);
      await manager.query(`DELETE FROM "assignees"`);
      await manager.query(`DELETE FROM "workflow_states"`);

      await manager.query(
        `INSERT INTO "workflow_states"
           ("id", "name", "color", "position", "is_completion_state", "created_at", "updated_at")
         SELECT * FROM unnest($1::uuid[], $2::text[], $3::text[], $4::integer[],
           $5::boolean[], $6::timestamptz[], $7::timestamptz[])`,
        [
          states.map(state => state.id),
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
          assignees.map(person => person.id),
          assignees.map(person => person.name),
          assignees.map(person => person.avatarColor),
          assignees.map(person => person.createdAt),
          assignees.map(person => person.updatedAt),
        ]
      );
      await manager.query(
        `INSERT INTO "tasks"
           ("id", "title", "description", "state_id", "assignee_id", "priority",
            "due_date", "position", "version", "archived_at", "created_at", "updated_at")
         SELECT * FROM unnest($1::uuid[], $2::text[], $3::text[], $4::uuid[],
           $5::uuid[], $6::task_priority_enum[], $7::date[], $8::integer[],
           $9::integer[], $10::timestamptz[], $11::timestamptz[], $12::timestamptz[])`,
        [
          tasks.map(task => task.id),
          tasks.map(task => task.title),
          tasks.map(task => task.description),
          tasks.map(task => task.stateId),
          tasks.map(task => task.assigneeId),
          tasks.map(task => task.priority),
          tasks.map(task => task.dueDate),
          tasks.map(task => positions.get(task.id) ?? task.position),
          tasks.map(task =>
            Math.max(task.version, versions.get(normalizeUuid(task.id)) ?? 1)
          ),
          tasks.map(task => task.archivedAt),
          tasks.map(task => task.createdAt),
          tasks.map(task => task.updatedAt),
        ]
      );
    });
  }
}
