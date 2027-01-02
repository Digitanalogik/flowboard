import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The single squashed baseline for the 0-day prototype: no external
 * installation exists, so ordering constraints, `version`, the
 * `active_position` generated column, its `typeorm_metadata` row and the
 * `board_backups` table all ship here instead of separate migrations, and
 * the redundant `pgcrypto` extension is gone (native `gen_random_uuid()`
 * is PostgreSQL 13+). Keep it one migration until the first official
 * external release.
 */
export class InitialSchema1710000000000 implements MigrationInterface {
  name = 'InitialSchema1710000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "task_priority_enum" AS ENUM ('LOW','MEDIUM','HIGH','CRITICAL')`
    );
    await queryRunner.query(`
      CREATE TABLE "workflow_states" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "name" varchar(100) NOT NULL,
        "color" varchar(20) NOT NULL DEFAULT '#64748b',
        "position" integer NOT NULL,
        "is_completion_state" boolean NOT NULL DEFAULT false,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "chk_workflow_states_position_non_negative" CHECK ("position" >= 0),
        CONSTRAINT "uq_workflow_states_position" UNIQUE ("position") DEFERRABLE INITIALLY DEFERRED
      )
    `);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "uq_workflow_states_lower_name" ON "workflow_states" (lower("name"))`
    );
    await queryRunner.query(
      `CREATE INDEX "idx_workflow_states_position" ON "workflow_states" ("position")`
    );
    await queryRunner.query(`
      CREATE TABLE "assignees" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "name" varchar(120) NOT NULL,
        "avatar_color" varchar(20) NOT NULL DEFAULT '#6366f1',
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await queryRunner.query(`
      CREATE TABLE "tasks" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "title" varchar(200) NOT NULL,
        "description" text NOT NULL DEFAULT '',
        "state_id" uuid NOT NULL REFERENCES "workflow_states"("id") ON DELETE RESTRICT,
        "assignee_id" uuid REFERENCES "assignees"("id") ON DELETE SET NULL,
        "priority" "task_priority_enum" NOT NULL DEFAULT 'MEDIUM',
        "due_date" date,
        "position" integer NOT NULL,
        "version" integer NOT NULL DEFAULT 1,
        "archived_at" timestamptz,
        "active_position" integer GENERATED ALWAYS AS (CASE WHEN "archived_at" IS NULL THEN "position" END) STORED,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "chk_tasks_position_non_negative" CHECK ("position" >= 0),
        CONSTRAINT "chk_tasks_version_positive" CHECK ("version" >= 1),
        CONSTRAINT "uq_tasks_state_active_position" UNIQUE ("state_id", "active_position") DEFERRABLE INITIALLY DEFERRED
      )
    `);
    await queryRunner.query(
      `CREATE INDEX "idx_tasks_state" ON "tasks" ("state_id")`
    );
    await queryRunner.query(
      `CREATE INDEX "idx_tasks_assignee" ON "tasks" ("assignee_id")`
    );
    await queryRunner.query(
      `CREATE INDEX "idx_tasks_archived" ON "tasks" ("archived_at")`
    );
    await queryRunner.query(
      `CREATE INDEX "idx_tasks_state_archive_position" ON "tasks" ("state_id", "archived_at", "position")`
    );
    await queryRunner.query(`
      INSERT INTO "workflow_states" ("name", "color", "position", "is_completion_state") VALUES
        ('ToDo', '#64748b', 0, false),
        ('In Progress', '#3b82f6', 1, false),
        ('Testing', '#a855f7', 2, false),
        ('Done', '#22c55e', 3, true)
    `);
    // The boards that an import replaced, so that an admin can bring one
    // back. `number` is their order, because a clock can be set back.
    await queryRunner.query(`
      CREATE TABLE "board_backups" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "number" bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
        "created_at" timestamptz NOT NULL DEFAULT clock_timestamp(),
        "states" integer NOT NULL,
        "assignees" integer NOT NULL,
        "tasks" integer NOT NULL,
        "board" json NOT NULL
      )
    `);
    // TypeORM 1.1 can create this table before running pending migrations.
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "typeorm_metadata" (
        "type" varchar NOT NULL,
        "database" varchar,
        "schema" varchar,
        "table" varchar,
        "name" varchar,
        "value" text
      )
    `);
    // The PostgreSQL driver compares the original expression text from this
    // row. PostgreSQL's own deparsed expression includes an implicit ELSE.
    await queryRunner.query(`
      INSERT INTO "typeorm_metadata" ("type", "database", "schema", "table", "name", "value")
      VALUES ('GENERATED_COLUMN', current_database(), current_schema(), 'tasks',
              'active_position', 'CASE WHEN "archived_at" IS NULL THEN "position" END')
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS "board_backups"');
    await queryRunner.query('DROP TABLE IF EXISTS "tasks"');
    await queryRunner.query('DROP TABLE IF EXISTS "assignees"');
    await queryRunner.query('DROP TABLE IF EXISTS "workflow_states"');
    await queryRunner.query('DROP TYPE IF EXISTS "task_priority_enum"');
    await queryRunner.query(`
      DELETE FROM "typeorm_metadata"
      WHERE "type" = 'GENERATED_COLUMN' AND "database" = current_database()
        AND "schema" = current_schema() AND "table" = 'tasks'
        AND "name" = 'active_position'
    `);
    // Preserve unrelated metadata if other objects share the table.
    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT FROM "typeorm_metadata") THEN
          DROP TABLE "typeorm_metadata";
        END IF;
      END $$
    `);
  }
}
