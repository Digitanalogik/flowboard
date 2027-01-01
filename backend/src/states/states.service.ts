import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import {
  LockedWorkflowStateRow,
  lockAllWorkflowStates,
  normalizeUuid,
  rethrowDatabaseConflict,
} from '../common';
import { WorkflowState } from '../database/entities';
import { MAX_ACTIVE_TASKS_PER_COLUMN } from '../tasks/tasks.service';
import {
  CreateStateDto,
  DeleteStateDto,
  MAX_WORKFLOW_STATES,
  ReorderStatesDto,
  UpdateStateDto,
} from './states.dto';

function orderStatesByPosition(
  states: readonly LockedWorkflowStateRow[]
): LockedWorkflowStateRow[] {
  return [...states].sort((a, b) => {
    const positionDiff = Number(a.position) - Number(b.position);
    if (positionDiff !== 0) return positionDiff;
    const createdA = a.created_at ? new Date(a.created_at).getTime() : 0;
    const createdB = b.created_at ? new Date(b.created_at).getTime() : 0;
    if (createdA !== createdB) return createdA - createdB;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

@Injectable()
export class StatesService {
  constructor(
    @InjectRepository(WorkflowState)
    private readonly states: Repository<WorkflowState>,
    private readonly dataSource: DataSource
  ) {}

  findAll(): Promise<WorkflowState[]> {
    return this.states.find({ order: { position: 'ASC' } });
  }

  async create(dto: CreateStateDto): Promise<WorkflowState> {
    try {
      return await this.dataSource.transaction(async manager => {
        const lockedStates = await lockAllWorkflowStates(manager, 'FOR UPDATE');
        // BL-22: the ceiling is checked under the same lock that computes the
        // next position, so concurrent creates cannot both pass it.
        if (lockedStates.length >= MAX_WORKFLOW_STATES) {
          throw new ConflictException(
            `A workspace cannot have more than ${MAX_WORKFLOW_STATES} workflow states`
          );
        }
        const position =
          lockedStates.reduce(
            (max, row) => Math.max(max, Number(row.position)),
            -1
          ) + 1;

        const inserted = (await manager.query(
          `INSERT INTO "workflow_states" ("name", "color", "position", "is_completion_state")
           VALUES ($1, $2, $3, $4)
           RETURNING "id"`,
          [dto.name, dto.color, position, dto.isCompletionState ?? false]
        )) as Array<{ id: string }>;
        // BL-80: read the row back inside the transaction, as `update` does, so
        // a wait limit cannot report a saved column as failed.
        const created = await manager.findOneBy(WorkflowState, {
          id: inserted[0].id,
        });
        if (!created) throw new NotFoundException('Workflow state not found');
        return created;
      });
    } catch (error) {
      rethrowDatabaseConflict(
        error,
        'A workflow state with this name already exists',
        'uq_workflow_states_lower_name'
      );
    }
  }

  async update(id: string, dto: UpdateStateDto): Promise<WorkflowState> {
    const stateId = normalizeUuid(id);
    try {
      return await this.dataSource.transaction(async manager => {
        const existing = (await manager.query(
          `SELECT "id" FROM "workflow_states" WHERE "id" = $1 FOR UPDATE`,
          [stateId]
        )) as Array<{ id: string }>;
        if (existing.length === 0) {
          throw new NotFoundException('Workflow state not found');
        }

        const setClauses: string[] = [];
        const distinctClauses: string[] = [];
        const params: unknown[] = [];

        if (dto.name !== undefined) {
          params.push(dto.name);
          const placeholder = `$${params.length}`;
          setClauses.push(`"name" = ${placeholder}`);
          distinctClauses.push(`"name" IS DISTINCT FROM ${placeholder}`);
        }
        if (dto.color !== undefined) {
          params.push(dto.color);
          const placeholder = `$${params.length}`;
          setClauses.push(`"color" = ${placeholder}`);
          distinctClauses.push(`"color" IS DISTINCT FROM ${placeholder}`);
        }
        if (dto.isCompletionState !== undefined) {
          params.push(dto.isCompletionState);
          const placeholder = `$${params.length}`;
          setClauses.push(`"is_completion_state" = ${placeholder}`);
          distinctClauses.push(
            `"is_completion_state" IS DISTINCT FROM ${placeholder}`
          );
        }

        if (setClauses.length > 0) {
          setClauses.push('"updated_at" = now()');
          params.push(stateId);
          await manager.query(
            `UPDATE "workflow_states"
             SET ${setClauses.join(', ')}
             WHERE "id" = $${params.length}
               AND (${distinctClauses.join(' OR ')})`,
            params
          );
        }

        const state = await manager.findOneBy(WorkflowState, { id: stateId });
        if (!state) throw new NotFoundException('Workflow state not found');
        return state;
      });
    } catch (error) {
      rethrowDatabaseConflict(
        error,
        'A workflow state with this name already exists',
        'uq_workflow_states_lower_name'
      );
    }
  }

  async reorder(dto: ReorderStatesDto): Promise<WorkflowState[]> {
    const requestedIds = dto.stateIds.map(normalizeUuid);
    return this.dataSource.transaction(async manager => {
      const current = await lockAllWorkflowStates(manager, 'FOR UPDATE');
      if (
        new Set(requestedIds).size !== requestedIds.length ||
        requestedIds.length !== current.length ||
        current.some(state => !requestedIds.includes(state.id))
      ) {
        throw new BadRequestException(
          'stateIds must contain every workflow state exactly once'
        );
      }

      const positions = requestedIds.map((_, position) => position);
      await manager.query(
        `UPDATE "workflow_states" AS s
         SET "position" = v."new_position"
         FROM unnest($1::uuid[], $2::integer[]) AS v("id", "new_position")
         WHERE s."id" = v."id"
           AND s."position" IS DISTINCT FROM v."new_position"`,
        [requestedIds, positions]
      );

      return manager
        .getRepository(WorkflowState)
        .find({ order: { position: 'ASC' } });
    });
  }

  async remove(id: string, dto: DeleteStateDto): Promise<void> {
    const stateId = normalizeUuid(id);
    const moveToStateId = dto.moveTasksToStateId
      ? normalizeUuid(dto.moveTasksToStateId)
      : undefined;

    await this.dataSource.transaction(async manager => {
      const lockedStates = await lockAllWorkflowStates(manager, 'FOR UPDATE');
      const states = orderStatesByPosition(lockedStates);
      const source = states.find(state => state.id === stateId);
      if (!source) throw new NotFoundException('Workflow state not found');
      if (states.length === 1) {
        throw new ConflictException(
          'The final workflow state cannot be deleted'
        );
      }

      const activeCountRows = (await manager.query(
        `SELECT count(*)::integer AS "count"
         FROM "tasks"
         WHERE "state_id" = $1 AND "archived_at" IS NULL`,
        [stateId]
      )) as Array<{ count: number }>;
      const activeCount = Number(activeCountRows[0]?.count ?? 0);

      let destination: LockedWorkflowStateRow | undefined;
      if (moveToStateId) {
        if (moveToStateId === stateId) {
          throw new BadRequestException(
            'Destination state must differ from source'
          );
        }
        destination = states.find(state => state.id === moveToStateId);
        if (!destination) {
          throw new BadRequestException(
            'Destination workflow state does not exist'
          );
        }
      }
      if (activeCount > 0 && !destination) {
        throw new ConflictException(
          'This state contains active tasks; a destination state is required'
        );
      }

      // Archived tasks are migrated too. If no destination was selected for an
      // otherwise empty column, the first remaining column is deterministic.
      destination ??= states.find(state => state.id !== stateId);
      if (!destination) {
        throw new ConflictException(
          'The final workflow state cannot be deleted'
        );
      }

      if (activeCount > 0) {
        // BL-22: migrating active tasks must not push the destination over the
        // per-column ceiling, or a bounded board could be grown past its limit.
        const destinationCountRows = (await manager.query(
          `SELECT count(*)::integer AS "count"
           FROM "tasks"
           WHERE "state_id" = $1 AND "archived_at" IS NULL`,
          [destination.id]
        )) as Array<{ count: number }>;
        const destinationActive = Number(destinationCountRows[0]?.count ?? 0);
        if (destinationActive + activeCount > MAX_ACTIVE_TASKS_PER_COLUMN) {
          throw new ConflictException(
            `A workflow state cannot hold more than ${MAX_ACTIVE_TASKS_PER_COLUMN} active tasks`
          );
        }
        await manager.query(
          `WITH dest_offset AS (
             SELECT COALESCE(MAX("position") + 1, 0)::integer AS "base"
             FROM "tasks"
             WHERE "state_id" = $2 AND "archived_at" IS NULL
           ),
           ranked AS (
             SELECT
               "id",
               (ROW_NUMBER() OVER (ORDER BY "position" ASC, "created_at" ASC, "id" ASC) - 1)::integer AS "offset"
             FROM "tasks"
             WHERE "state_id" = $1 AND "archived_at" IS NULL
           )
           UPDATE "tasks" AS t
           SET
             "state_id" = $2,
             "position" = dest_offset."base" + ranked."offset",
             "version" = t."version" + 1,
             "updated_at" = now()
           FROM ranked, dest_offset
           WHERE t."id" = ranked."id"`,
          [stateId, destination.id]
        );
      }

      await manager.query(
        `UPDATE "tasks"
         SET "state_id" = $2,
             "version" = "version" + 1,
             "updated_at" = now()
         WHERE "state_id" = $1 AND "archived_at" IS NOT NULL`,
        [stateId, destination.id]
      );

      await manager.query(`DELETE FROM "workflow_states" WHERE "id" = $1`, [
        stateId,
      ]);

      await manager.query(
        `WITH ranked AS (
           SELECT
             "id",
             (ROW_NUMBER() OVER (ORDER BY "position" ASC, "created_at" ASC, "id" ASC) - 1)::integer AS "new_position"
           FROM "workflow_states"
         )
         UPDATE "workflow_states" AS s
         SET "position" = ranked."new_position"
         FROM ranked
         WHERE s."id" = ranked."id"
           AND s."position" IS DISTINCT FROM ranked."new_position"`
      );
    });
  }
}
