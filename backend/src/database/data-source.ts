import 'reflect-metadata';
import { DataSource } from 'typeorm';
import { Assignee, Task, WorkflowState } from './entities';
import { InitialSchema1710000000000 } from './migrations/1710000000000-InitialSchema';
import { OrderingConstraintsAndTaskVersion1740000000000 } from './migrations/1740000000000-OrderingConstraintsAndTaskVersion';

const ssl =
  process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false;

export const AppDataSource = new DataSource({
  type: 'postgres',
  host: process.env.DB_HOST ?? 'localhost',
  port: Number(process.env.DB_PORT ?? 5432),
  username: process.env.DB_USER ?? 'flowboard',
  password: process.env.DB_PASSWORD ?? 'flowboard',
  database: process.env.DB_NAME ?? 'flowboard',
  ssl,
  entities: [WorkflowState, Assignee, Task],
  migrations: [
    InitialSchema1710000000000,
    OrderingConstraintsAndTaskVersion1740000000000,
  ],
  synchronize: false,
  migrationsRun: false,
  logging: process.env.DB_LOGGING === 'true',
});
