import { MigrationInterface, QueryRunner } from 'typeorm';

/** The boards that an import replaced, so that an admin can bring one back. */
export class BoardBackups1710000002000 implements MigrationInterface {
  name = 'BoardBackups1710000002000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE "board_backups" (
        "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        "created_at" timestamptz NOT NULL DEFAULT clock_timestamp(),
        "states" integer NOT NULL,
        "assignees" integer NOT NULL,
        "tasks" integer NOT NULL,
        "board" json NOT NULL
      )
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP TABLE IF EXISTS "board_backups"');
  }
}
