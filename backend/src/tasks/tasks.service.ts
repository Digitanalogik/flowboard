import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { isUUID } from 'class-validator';
import { Brackets, DataSource, EntityManager, Repository } from 'typeorm';
import {
  lockAllWorkflowStates,
  lockWorkflowStates,
  normalizeUuid,
  sortUniqueIds,
} from '../common';
import { Task } from '../database/entities';
import {
  CreateTaskDto,
  MoveTaskDto,
  TaskQueryDto,
  TaskResponseDto,
  UpdateTaskDto,
} from './tasks.dto';

interface LockedTaskRow {
  id: string;
  state_id: string;
  position: number;
  archived_at: Date | string | null;
  version: number;
}

const MAX_STATE_LOCK_RETRIES = 5;

/**
 * BL-22 · Active-task ceiling per column (`AUD-17`, `AUD-37`).
 *
 * The bound is only enforceable race-free against the lock every task write
 * already takes on its target `workflow_states` row (`FOR NO KEY UPDATE`), so
 * it is scoped per column rather than per workspace: a workspace-wide total
 * would need `lockAllWorkflowStates` on every create. `MAX_ACTIVE_TASKS_PER_COLUMN`
 * times the `MAX_WORKFLOW_STATES` column ceiling caps a workspace at 50,000
 * active tasks, which covers the widest board the scale benchmark measures.
 */
export const MAX_ACTIVE_TASKS_PER_COLUMN = 1000;

@Injectable()
export class TasksService {
  constructor(
    @InjectRepository(Task) private readonly tasks: Repository<Task>,
    private readonly dataSource: DataSource
  ) {}

  async findAll(query: TaskQueryDto): Promise<Task[]> {
    const archived = query.archived === 'true';
    const qb = this.tasks
      .createQueryBuilder('task')
      .leftJoinAndSelect('task.state', 'state')
      .leftJoinAndSelect('task.assignee', 'assignee')
      .where(
        archived ? 'task.archived_at IS NOT NULL' : 'task.archived_at IS NULL'
      );
    if (query.stateId)
      qb.andWhere('task.state_id = :stateId', { stateId: query.stateId });
    if (query.assigneeId === 'unassigned')
      qb.andWhere('task.assignee_id IS NULL');
    else if (query.assigneeId !== undefined) {
      // class-validator's isUUID() is the same predicate behind @IsUUID() and
      // shares ParseUUIDPipe's default "all" acceptance, so an empty filter
      // value is rejected rather than silently skipping the filter.
      if (!isUUID(query.assigneeId)) {
        throw new BadRequestException(
          'assigneeId must be a UUID or unassigned'
        );
      }
      qb.andWhere('task.assignee_id = :assigneeId', {
        assigneeId: query.assigneeId,
      });
    }
    if (query.priority)
      qb.andWhere('task.priority = :priority', { priority: query.priority });
    const search = query.search?.trim();
    if (search) {
      // Escape LIKE metacharacters so the search is literal, matching the
      // client-side filterTasks semantics. The explicit ESCAPE clause is
      // required on every LIKE expression.
      const escaped = search.replace(/[\\%_]/g, '\\$&');
      qb.andWhere(
        new Brackets(inner =>
          inner
            .where("task.title ILIKE :search ESCAPE '\\'", {
              search: `%${escaped}%`,
            })
            .orWhere("task.description ILIKE :search ESCAPE '\\'", {
              search: `%${escaped}%`,
            })
        )
      );
    }
    return qb
      .orderBy(
        archived ? 'task.archived_at' : 'state.position',
        archived ? 'DESC' : 'ASC'
      )
      .addOrderBy('task.position', 'ASC')
      .addOrderBy('task.created_at', 'ASC')
      .getMany();
  }

  async findOne(id: string): Promise<Task> {
    const task = await this.tasks.findOne({ where: { id: normalizeUuid(id) } });
    if (!task) throw new NotFoundException('Task not found');
    return task;
  }

  async create(dto: CreateTaskDto): Promise<Task> {
    const stateId = normalizeUuid(dto.stateId);
    const assigneeId = dto.assigneeId ? normalizeUuid(dto.assigneeId) : null;

    return this.dataSource.transaction(async manager => {
      const lockedStateIds = await lockWorkflowStates(
        manager,
        [stateId],
        'FOR NO KEY UPDATE'
      );
      if (!lockedStateIds.has(stateId)) {
        throw new BadRequestException('Workflow state does not exist');
      }
      if (assigneeId) {
        await this.lockAssigneeExists(manager, assigneeId);
      }
      const { activeCount, nextPosition: position } = await this.columnCapacity(
        manager,
        stateId
      );
      if (activeCount >= MAX_ACTIVE_TASKS_PER_COLUMN) {
        throw new ConflictException(
          `A workflow state cannot hold more than ${MAX_ACTIVE_TASKS_PER_COLUMN} active tasks`
        );
      }
      const inserted = (await manager.query(
        `INSERT INTO "tasks" (
           "title",
           "description",
           "state_id",
           "assignee_id",
           "priority",
           "due_date",
           "position",
           "archived_at",
           "version"
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, NULL, 1)
         RETURNING "id"`,
        [
          dto.title,
          dto.description ?? '',
          stateId,
          assigneeId,
          dto.priority,
          dto.dueDate ?? null,
          position,
        ]
      )) as Array<{ id: string }>;
      // BL-80: read the row back before the commit. Reading it afterwards can
      // hit a wait limit — and the task would be saved while the client is
      // told `503`, so a retry would duplicate it.
      return this.findOneInManager(manager, inserted[0].id);
    });
  }

  async update(id: string, dto: UpdateTaskDto): Promise<Task> {
    if ((dto.stateId as unknown) === null) {
      throw new BadRequestException('stateId must be a valid UUID');
    }

    const taskId = normalizeUuid(id);
    const dtoStateId =
      dto.stateId !== undefined ? normalizeUuid(dto.stateId) : undefined;
    const dtoAssigneeId =
      typeof dto.assigneeId === 'string'
        ? normalizeUuid(dto.assigneeId)
        : dto.assigneeId;

    return this.dataSource.transaction(async manager => {
      const extraStateIds = dtoStateId !== undefined ? [dtoStateId] : [];
      const { task, lockedStateIds } = await this.lockTaskAndStates(
        manager,
        taskId,
        extraStateIds,
        dtoAssigneeId ?? undefined
      );
      if (task.archived_at !== null) {
        throw new BadRequestException('Archived tasks cannot be updated');
      }
      const targetStateId = dtoStateId ?? task.state_id;
      if (!lockedStateIds.has(targetStateId)) {
        throw new BadRequestException('Workflow state does not exist');
      }

      if (
        dto.expectedVersion !== undefined &&
        Number(task.version) !== dto.expectedVersion
      ) {
        const currentTask = await this.findOneInManager(manager, taskId);
        throw new ConflictException({
          statusCode: 409,
          error: 'Conflict',
          message:
            'This task was updated by another session. Review the latest changes before saving.',
          currentTask: TaskResponseDto.from(currentTask),
        });
      }

      const oldStateId = task.state_id;
      const stateChanged =
        task.archived_at === null && targetStateId !== oldStateId;

      const columnMap: ReadonlyArray<[keyof UpdateTaskDto, string]> = [
        ['title', 'title'],
        ['description', 'description'],
        ['stateId', 'state_id'],
        ['assigneeId', 'assignee_id'],
        ['priority', 'priority'],
        ['dueDate', 'due_date'],
      ];
      const normalizedValues: Partial<Record<keyof UpdateTaskDto, unknown>> = {
        title: dto.title,
        description: dto.description,
        stateId: dtoStateId,
        assigneeId: dtoAssigneeId,
        priority: dto.priority,
        dueDate: dto.dueDate,
      };

      const setClauses: string[] = [];
      const distinctClauses: string[] = [];
      const params: unknown[] = [];

      for (const [dtoKey, column] of columnMap) {
        if (dto[dtoKey] !== undefined) {
          params.push(normalizedValues[dtoKey]);
          const placeholder = `$${params.length}`;
          setClauses.push(`"${column}" = ${placeholder}`);
          distinctClauses.push(`"${column}" IS DISTINCT FROM ${placeholder}`);
        }
      }

      if (stateChanged) {
        await this.assertColumnCapacity(manager, targetStateId);
        const position = await this.nextActivePosition(manager, targetStateId);
        params.push(position);
        setClauses.push(`"position" = $${params.length}`);
      }

      if (setClauses.length > 0) {
        setClauses.push('"version" = "version" + 1', '"updated_at" = now()');
        params.push(taskId);
        const idPlaceholder = `$${params.length}`;
        let versionClause = '';
        if (dto.expectedVersion !== undefined) {
          params.push(dto.expectedVersion);
          versionClause = ` AND "version" = $${params.length}`;
        }
        await manager.query(
          `UPDATE "tasks"
           SET ${setClauses.join(', ')}
           WHERE "id" = ${idPlaceholder}${versionClause}
             AND (${distinctClauses.join(' OR ')})`,
          params
        );
      }

      if (stateChanged) {
        await this.renumber(manager, oldStateId);
      }

      return this.findOneInManager(manager, taskId);
    });
  }

  async move(id: string, dto: MoveTaskDto): Promise<Task> {
    const taskId = normalizeUuid(id);
    const destinationStateId = normalizeUuid(dto.stateId);

    return this.dataSource.transaction(async manager => {
      const { task, lockedStateIds } = await this.lockTaskAndStates(
        manager,
        taskId,
        [destinationStateId]
      );
      if (task.archived_at !== null) {
        throw new BadRequestException('Archived tasks cannot be moved');
      }
      if (!lockedStateIds.has(destinationStateId)) {
        throw new BadRequestException(
          'Destination workflow state does not exist'
        );
      }

      const sourceStateId = task.state_id;
      if (sourceStateId !== destinationStateId) {
        await this.assertColumnCapacity(manager, destinationStateId);
      }
      const destinationNeighbors = (await manager.query(
        `SELECT "id", "position"
         FROM "tasks"
         WHERE "state_id" = $1 AND "archived_at" IS NULL AND "id" <> $2
         ORDER BY "position" ASC, "created_at" ASC, "id" ASC`,
        [destinationStateId, taskId]
      )) as Array<{ id: string; position: number }>;

      if (
        dto.targetIndex < 0 ||
        dto.targetIndex > destinationNeighbors.length
      ) {
        throw new BadRequestException(
          'targetIndex is outside the destination column'
        );
      }

      const shiftedIds: string[] = [];
      const shiftedPositions: number[] = [];
      for (const [index, neighbor] of destinationNeighbors.entries()) {
        const nextPosition = index < dto.targetIndex ? index : index + 1;
        if (Number(neighbor.position) !== nextPosition) {
          shiftedIds.push(neighbor.id);
          shiftedPositions.push(nextPosition);
        }
      }

      if (shiftedIds.length > 0) {
        await manager.query(
          `UPDATE "tasks" AS t
           SET "position" = v."new_position"
           FROM unnest($1::uuid[], $2::integer[]) AS v("id", "new_position")
           WHERE t."id" = v."id"`,
          [shiftedIds, shiftedPositions]
        );
      }

      if (sourceStateId !== destinationStateId) {
        await manager.query(
          `UPDATE "tasks"
           SET "state_id" = $1,
               "position" = $2,
               "version" = "version" + 1,
               "updated_at" = now()
           WHERE "id" = $3`,
          [destinationStateId, dto.targetIndex, taskId]
        );
        await this.renumber(manager, sourceStateId);
      } else if (Number(task.position) !== dto.targetIndex) {
        await manager.query(
          `UPDATE "tasks"
           SET "position" = $1,
               "updated_at" = now()
           WHERE "id" = $2`,
          [dto.targetIndex, taskId]
        );
      }

      // BL-80: the read-back belongs to the same transaction, so a wait limit
      // here rolls the move back instead of reporting a saved move as failed.
      return this.findOneInManager(manager, taskId);
    });
  }

  async archive(id: string): Promise<Task> {
    const taskId = normalizeUuid(id);
    return this.dataSource.transaction(async manager => {
      const { task } = await this.lockTaskAndStates(manager, taskId);
      if (task.archived_at === null) {
        await manager.query(
          `UPDATE "tasks"
           SET "archived_at" = now(),
               "version" = "version" + 1,
               "updated_at" = now()
           WHERE "id" = $1`,
          [taskId]
        );
        await this.renumber(manager, task.state_id);
      }
      return this.findOneInManager(manager, taskId);
    });
  }

  async restore(id: string): Promise<Task> {
    const taskId = normalizeUuid(id);
    return this.dataSource.transaction(async manager => {
      let { task, lockedStateIds } = await this.lockTaskAndStates(
        manager,
        taskId
      );
      if (task.archived_at === null) {
        return this.findOneInManager(manager, taskId);
      }

      let targetStateId = task.state_id;
      if (!lockedStateIds.has(targetStateId)) {
        const allStates = await lockAllWorkflowStates(
          manager,
          'FOR NO KEY UPDATE'
        );
        const orderedStates = [...allStates].sort((a, b) => {
          const posDiff = Number(a.position) - Number(b.position);
          if (posDiff !== 0) return posDiff;
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        });
        if (orderedStates.length === 0) {
          throw new BadRequestException(
            'No workflow state is available for restore'
          );
        }
        const refreshedRows = (await manager.query(
          `SELECT "id", "state_id", "position", "archived_at", "version"
           FROM "tasks"
           WHERE "id" = $1
           FOR UPDATE`,
          [taskId]
        )) as LockedTaskRow[];
        if (refreshedRows.length === 0) {
          throw new NotFoundException('Task not found');
        }
        task = {
          ...refreshedRows[0],
          id: normalizeUuid(refreshedRows[0].id),
          state_id: normalizeUuid(refreshedRows[0].state_id),
        };
        if (task.archived_at === null) {
          return this.findOneInManager(manager, taskId);
        }
        lockedStateIds = new Set(orderedStates.map(state => state.id));
        targetStateId = lockedStateIds.has(task.state_id)
          ? task.state_id
          : orderedStates[0].id;
      }

      await this.assertColumnCapacity(manager, targetStateId);
      const position = await this.nextActivePosition(manager, targetStateId);
      await manager.query(
        `UPDATE "tasks"
         SET "state_id" = $1,
             "position" = $2,
             "archived_at" = NULL,
             "version" = "version" + 1,
             "updated_at" = now()
         WHERE "id" = $3`,
        [targetStateId, position, taskId]
      );
      return this.findOneInManager(manager, taskId);
    });
  }

  async remove(id: string): Promise<void> {
    const taskId = normalizeUuid(id);
    await this.dataSource.transaction(async manager => {
      const { task } = await this.lockTaskAndStates(manager, taskId);
      await manager.query(`DELETE FROM "tasks" WHERE "id" = $1`, [taskId]);
      if (task.archived_at === null) {
        await this.renumber(manager, task.state_id);
      }
    });
  }

  private async findOneInManager(
    manager: EntityManager,
    id: string
  ): Promise<Task> {
    const task = await manager.findOne(Task, {
      where: { id: normalizeUuid(id) },
    });
    if (!task) throw new NotFoundException('Task not found');
    return task;
  }

  private async lockTaskAndStates(
    manager: EntityManager,
    taskId: string,
    extraStateIds: readonly string[] = [],
    assigneeId?: string
  ): Promise<{ task: LockedTaskRow; lockedStateIds: Set<string> }> {
    for (let attempt = 0; attempt < MAX_STATE_LOCK_RETRIES; attempt++) {
      const initialRows = (await manager.query(
        `SELECT "state_id" FROM "tasks" WHERE "id" = $1`,
        [taskId]
      )) as Array<{ state_id: string }>;
      if (initialRows.length === 0) {
        throw new NotFoundException('Task not found');
      }

      const initialStateId = normalizeUuid(initialRows[0].state_id);
      const targetStateIds = sortUniqueIds([initialStateId, ...extraStateIds]);

      await manager.query(`SAVEPOINT "lock_task_states"`);
      const lockedStateIds = await lockWorkflowStates(
        manager,
        targetStateIds,
        'FOR NO KEY UPDATE'
      );

      // Preserve lock hierarchy: workflow_states -> assignees -> tasks
      if (assigneeId) {
        await this.lockAssigneeExists(manager, assigneeId);
      }

      const taskRows = (await manager.query(
        `SELECT "id", "state_id", "position", "archived_at", "version"
         FROM "tasks"
         WHERE "id" = $1
         FOR UPDATE`,
        [taskId]
      )) as LockedTaskRow[];

      if (taskRows.length === 0) {
        await manager.query(`RELEASE SAVEPOINT "lock_task_states"`);
        throw new NotFoundException('Task not found');
      }

      const task: LockedTaskRow = {
        ...taskRows[0],
        id: normalizeUuid(taskRows[0].id),
        state_id: normalizeUuid(taskRows[0].state_id),
      };
      if (lockedStateIds.has(task.state_id)) {
        await manager.query(`RELEASE SAVEPOINT "lock_task_states"`);
        return { task, lockedStateIds };
      }

      await manager.query(`ROLLBACK TO SAVEPOINT "lock_task_states"`);
      await manager.query(`RELEASE SAVEPOINT "lock_task_states"`);

      if (task.state_id === initialStateId) {
        return { task, lockedStateIds: new Set<string>() };
      }
    }

    throw new ConflictException(
      'Task state changed concurrently; please retry'
    );
  }

  private async lockAssigneeExists(
    manager: EntityManager,
    assigneeId: string
  ): Promise<void> {
    const rows = (await manager.query(
      `SELECT "id" FROM "assignees" WHERE "id" = $1 FOR KEY SHARE`,
      [assigneeId]
    )) as Array<{ id: string }>;
    if (rows.length === 0) {
      throw new BadRequestException('Assignee does not exist');
    }
  }

  private async nextActivePosition(
    manager: EntityManager,
    stateId: string
  ): Promise<number> {
    const rows = (await manager.query(
      `SELECT COALESCE(MAX("position") + 1, 0)::integer AS "next_position"
       FROM "tasks"
       WHERE "state_id" = $1 AND "archived_at" IS NULL`,
      [stateId]
    )) as Array<{ next_position: number }>;
    return Number(rows[0]?.next_position ?? 0);
  }

  /**
   * BL-22: reads the active-task count and the next position of a column in a
   * single statement, inside the caller's existing `workflow_states` row lock.
   */
  private async columnCapacity(
    manager: EntityManager,
    stateId: string
  ): Promise<{ activeCount: number; nextPosition: number }> {
    const rows = (await manager.query(
      `SELECT count(*)::integer AS "count",
              COALESCE(MAX("position") + 1, 0)::integer AS "next_position"
       FROM "tasks"
       WHERE "state_id" = $1 AND "archived_at" IS NULL`,
      [stateId]
    )) as Array<{ count: number; next_position: number }>;
    return {
      activeCount: Number(rows[0]?.count ?? 0),
      nextPosition: Number(rows[0]?.next_position ?? 0),
    };
  }

  private async assertColumnCapacity(
    manager: EntityManager,
    stateId: string
  ): Promise<void> {
    const { activeCount } = await this.columnCapacity(manager, stateId);
    if (activeCount >= MAX_ACTIVE_TASKS_PER_COLUMN) {
      throw new ConflictException(
        `A workflow state cannot hold more than ${MAX_ACTIVE_TASKS_PER_COLUMN} active tasks`
      );
    }
  }

  private async renumber(
    manager: EntityManager,
    stateId: string
  ): Promise<void> {
    await manager.query(
      `WITH ranked AS (
         SELECT
           "id",
           (ROW_NUMBER() OVER (ORDER BY "position" ASC, "created_at" ASC, "id" ASC) - 1)::integer AS "new_position"
         FROM "tasks"
         WHERE "state_id" = $1 AND "archived_at" IS NULL
       )
       UPDATE "tasks" AS t
       SET "position" = ranked."new_position"
       FROM ranked
       WHERE t."id" = ranked."id"
         AND t."position" IS DISTINCT FROM ranked."new_position"`,
      [stateId]
    );
  }
}
