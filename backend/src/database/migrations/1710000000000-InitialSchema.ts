import { MigrationInterface, QueryRunner } from 'typeorm';

export class InitialSchema1710000000000 implements MigrationInterface {
  name = 'InitialSchema1710000000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('CREATE EXTENSION IF NOT EXISTS "pgcrypto"');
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
        "updated_at" timestamptz NOT NULL DEFAULT now()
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
        "archived_at" timestamptz,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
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
      ON CONFLICT DO NOTHING
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS "tasks"');
    await queryRunner.query('DROP TABLE IF EXISTS "assignees"');
    await queryRunner.query('DROP TABLE IF EXISTS "workflow_states"');
    await queryRunner.query('DROP TYPE IF EXISTS "task_priority_enum"');
  }
}
