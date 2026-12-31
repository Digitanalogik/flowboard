import { MigrationInterface, QueryRunner } from 'typeorm';

export class ActivePositionMetadata1710000001000 implements MigrationInterface {
  name = 'ActivePositionMetadata1710000001000';

  async up(queryRunner: QueryRunner): Promise<void> {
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
