import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Single fresh-baseline schema (BL-33): no legacy installation exists, so
 * ordering constraints, `version`, and the `active_position` generated
 * column ship inline in the initial CREATE TABLE instead of a second
 * migration, and the redundant `pgcrypto` extension is gone (native
 * `gen_random_uuid()` is PostgreSQL 13+).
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
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS "tasks"');
    await queryRunner.query('DROP TABLE IF EXISTS "assignees"');
    await queryRunner.query('DROP TABLE IF EXISTS "workflow_states"');
    await queryRunner.query('DROP TYPE IF EXISTS "task_priority_enum"');
  }
}
