import { MigrationInterface, QueryRunner } from 'typeorm';

interface NegativeStateRow {
  id: string;
  name: string;
  position: number;
}

interface DuplicateStateRow {
  position: number;
  count: number;
  ids: string[];
}

interface NonContiguousStatesRow {
  count: number;
  min_position: number;
  max_position: number;
  distinct_positions: number;
  positions: number[];
}

interface NegativeTaskRow {
  id: string;
  state_id: string;
  position: number;
}

interface DuplicateTaskRow {
  state_id: string;
  position: number;
  count: number;
  ids: string[];
}

interface NonContiguousTasksRow {
  state_id: string;
  count: number;
  min_position: number;
  max_position: number;
  distinct_positions: number;
  positions: number[];
}

export class OrderingConstraintsAndTaskVersion1740000000000 implements MigrationInterface {
  name = 'OrderingConstraintsAndTaskVersion1740000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await this.diagnoseOrderingIntegrity(queryRunner);

    await queryRunner.query(`
      ALTER TABLE "workflow_states"
      ADD CONSTRAINT "chk_workflow_states_position_non_negative"
      CHECK ("position" >= 0)
    `);
    await queryRunner.query(`
      ALTER TABLE "workflow_states"
      ADD CONSTRAINT "uq_workflow_states_position"
      UNIQUE ("position") DEFERRABLE INITIALLY DEFERRED
    `);

    await queryRunner.query(`
      ALTER TABLE "tasks"
      ADD COLUMN "version" integer NOT NULL DEFAULT 1
    `);
    await queryRunner.query(`
      ALTER TABLE "tasks"
      ADD CONSTRAINT "chk_tasks_version_positive"
      CHECK ("version" >= 1)
    `);
    await queryRunner.query(`
      ALTER TABLE "tasks"
      ADD COLUMN "active_position" integer
      GENERATED ALWAYS AS (CASE WHEN "archived_at" IS NULL THEN "position" END) STORED
    `);
    await queryRunner.query(`
      ALTER TABLE "tasks"
      ADD CONSTRAINT "chk_tasks_position_non_negative"
      CHECK ("position" >= 0)
    `);
    await queryRunner.query(`
      ALTER TABLE "tasks"
      ADD CONSTRAINT "uq_tasks_state_active_position"
      UNIQUE ("state_id", "active_position") DEFERRABLE INITIALLY DEFERRED
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "tasks"
      DROP CONSTRAINT IF EXISTS "uq_tasks_state_active_position"
    `);
    await queryRunner.query(`
      ALTER TABLE "tasks"
      DROP CONSTRAINT IF EXISTS "chk_tasks_position_non_negative"
    `);
    await queryRunner.query(`
      ALTER TABLE "tasks"
      DROP COLUMN IF EXISTS "active_position"
    `);
    await queryRunner.query(`
      ALTER TABLE "tasks"
      DROP CONSTRAINT IF EXISTS "chk_tasks_version_positive"
    `);
    await queryRunner.query(`
      ALTER TABLE "tasks"
      DROP COLUMN IF EXISTS "version"
    `);
    await queryRunner.query(`
      ALTER TABLE "workflow_states"
      DROP CONSTRAINT IF EXISTS "uq_workflow_states_position"
    `);
    await queryRunner.query(`
      ALTER TABLE "workflow_states"
      DROP CONSTRAINT IF EXISTS "chk_workflow_states_position_non_negative"
    `);
  }

  private async diagnoseOrderingIntegrity(
    queryRunner: QueryRunner
  ): Promise<void> {
    const problems: string[] = [];

    const negativeStates = (await queryRunner.query(`
      SELECT "id", "name", "position"
      FROM "workflow_states"
      WHERE "position" < 0
      ORDER BY "position" ASC, "id" ASC
      LIMIT 10
    `)) as NegativeStateRow[];
    if (negativeStates.length > 0) {
      const sample = negativeStates
        .map(row => `${row.id} (${row.name}, position=${row.position})`)
        .join(', ');
      problems.push(
        `workflow_states contains rows with negative position: ${sample}`
      );
    }

    const duplicateStates = (await queryRunner.query(`
      SELECT "position", count(*)::integer AS "count", array_agg("id" ORDER BY "id") AS "ids"
      FROM "workflow_states"
      GROUP BY "position"
      HAVING count(*) > 1
      ORDER BY "position" ASC
      LIMIT 10
    `)) as DuplicateStateRow[];
    if (duplicateStates.length > 0) {
      const sample = duplicateStates
        .map(
          row =>
            `position=${row.position} (count=${row.count}, ids=${Array.isArray(row.ids) ? row.ids.join('|') : String(row.ids)})`
        )
        .join(', ');
      problems.push(`workflow_states contains duplicate positions: ${sample}`);
    }

    const nonContiguousStates = (await queryRunner.query(`
      SELECT
        count(*)::integer AS "count",
        min("position")::integer AS "min_position",
        max("position")::integer AS "max_position",
        count(DISTINCT "position")::integer AS "distinct_positions",
        (array_agg("position" ORDER BY "position" ASC, "id" ASC))[1:20] AS "positions"
      FROM "workflow_states"
      HAVING count(*) > 0
        AND (
          min("position") <> 0
          OR max("position") <> count(*) - 1
          OR count(DISTINCT "position") <> count(*)
        )
    `)) as NonContiguousStatesRow[];
    if (nonContiguousStates.length > 0) {
      const row = nonContiguousStates[0];
      const sample = Array.isArray(row.positions)
        ? `[${row.positions.join(', ')}]`
        : String(row.positions);
      problems.push(
        `workflow_states positions are noncontiguous (expected 0..${row.count - 1}): count=${row.count}, min=${row.min_position}, max=${row.max_position}, distinct=${row.distinct_positions}, sample=${sample}`
      );
    }

    const negativeTasks = (await queryRunner.query(`
      SELECT "id", "state_id", "position"
      FROM "tasks"
      WHERE "position" < 0
      ORDER BY "position" ASC, "id" ASC
      LIMIT 10
    `)) as NegativeTaskRow[];
    if (negativeTasks.length > 0) {
      const sample = negativeTasks
        .map(
          row =>
            `${row.id} (state_id=${row.state_id}, position=${row.position})`
        )
        .join(', ');
      problems.push(`tasks contains rows with negative position: ${sample}`);
    }

    const duplicateTasks = (await queryRunner.query(`
      SELECT "state_id", "position", count(*)::integer AS "count", array_agg("id" ORDER BY "id") AS "ids"
      FROM "tasks"
      WHERE "archived_at" IS NULL
      GROUP BY "state_id", "position"
      HAVING count(*) > 1
      ORDER BY "state_id" ASC, "position" ASC
      LIMIT 10
    `)) as DuplicateTaskRow[];
    if (duplicateTasks.length > 0) {
      const sample = duplicateTasks
        .map(
          row =>
            `state_id=${row.state_id} position=${row.position} (count=${row.count}, ids=${Array.isArray(row.ids) ? row.ids.join('|') : String(row.ids)})`
        )
        .join(', ');
      problems.push(
        `active tasks contain duplicate (state_id, position) pairs: ${sample}`
      );
    }

    const nonContiguousTasks = (await queryRunner.query(`
      SELECT
        "state_id",
        count(*)::integer AS "count",
        min("position")::integer AS "min_position",
        max("position")::integer AS "max_position",
        count(DISTINCT "position")::integer AS "distinct_positions",
        (array_agg("position" ORDER BY "position" ASC, "id" ASC))[1:20] AS "positions"
      FROM "tasks"
      WHERE "archived_at" IS NULL
      GROUP BY "state_id"
      HAVING min("position") <> 0
        OR max("position") <> count(*) - 1
        OR count(DISTINCT "position") <> count(*)
      ORDER BY "state_id" ASC
      LIMIT 10
    `)) as NonContiguousTasksRow[];
    if (nonContiguousTasks.length > 0) {
      const sample = nonContiguousTasks
        .map(row => {
          const positions = Array.isArray(row.positions)
            ? `[${row.positions.join(', ')}]`
            : String(row.positions);
          return `state_id=${row.state_id} (expected 0..${row.count - 1}, count=${row.count}, min=${row.min_position}, max=${row.max_position}, distinct=${row.distinct_positions}, sample=${positions})`;
        })
        .join(', ');
      problems.push(`active tasks have noncontiguous positions: ${sample}`);
    }

    if (problems.length > 0) {
      throw new Error(
        `Cannot apply ordering constraints due to existing invalid rows. Repair these violations and re-run migrations:\n- ${problems.join('\n- ')}`
      );
    }
  }
}
