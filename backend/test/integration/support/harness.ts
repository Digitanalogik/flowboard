import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { resolveIntegrationConfig } from './config';
import {
  createAdminDataSource,
  createIntegrationDataSource,
  DisposableDatabase,
} from './database';
import { createIntegrationApp, requestJson } from './nest-app';
import type { IntegrationHttpResponse } from './nest-app';

export interface StateBody {
  id: string;
  name: string;
  color: string;
  position: number;
  isCompletionState: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AssigneeBody {
  id: string;
  name: string;
  avatarColor: string;
  createdAt: string;
  updatedAt: string;
}

export type TaskPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export interface TaskBody {
  id: string;
  title: string;
  description: string;
  stateId: string;
  state: StateBody;
  assigneeId: string | null;
  assignee: AssigneeBody | null;
  priority: TaskPriority;
  dueDate: string | null;
  position: number;
  version: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApiErrorBody {
  statusCode: number;
  message: unknown;
  error: string;
}

export interface TaskSeed {
  title: string;
  stateId: string;
  priority: TaskPriority;
  description?: string;
  assigneeId?: string | null;
  dueDate?: string | null;
}

export interface ResourceHarness {
  app: INestApplication;
  dataSource: DataSource;
  /** Runs direct SQL assertions against the disposable integration database. */
  query<T>(sql: string, params?: readonly unknown[]): Promise<T[]>;
  close(): Promise<void>;
}

/**
 * Provisions a fresh disposable `flowboard_it_*` database migrated with the
 * production entity/migration registries, boots the real `AppModule` behind
 * the `/api` prefix, and hands back a teardown handle. Each BL-37 resource
 * spec calls this once so every HTTP contract matrix asserts against an
 * isolated PostgreSQL 19 schema that this suite created and drops.
 */
export async function startResourceHarness(): Promise<ResourceHarness> {
  const config = resolveIntegrationConfig();
  const adminDataSource = createAdminDataSource(config);
  const integrationDataSource = createIntegrationDataSource(config);
  const disposable = new DisposableDatabase(adminDataSource, config.database);
  let app: INestApplication | undefined;
  try {
    await adminDataSource.initialize();
    await disposable.provision();
    await integrationDataSource.initialize();
    await integrationDataSource.runMigrations();
    app = await createIntegrationApp();
  } catch (error) {
    await teardown(app, integrationDataSource, disposable, adminDataSource);
    throw error;
  }
  const bootedApp = app;
  if (!bootedApp) {
    throw new Error('Integration harness did not boot the Nest application');
  }
  return {
    app: bootedApp,
    dataSource: integrationDataSource,
    query: ((sql: string, params: readonly unknown[] = []) =>
      integrationDataSource.query(sql, params.slice())) as <T>(
      sql: string,
      params?: readonly unknown[]
    ) => Promise<T[]>,
    close: () =>
      teardown(bootedApp, integrationDataSource, disposable, adminDataSource),
  };
}

async function teardown(
  app: INestApplication | undefined,
  integrationDataSource: DataSource,
  disposable: DisposableDatabase,
  adminDataSource: DataSource
): Promise<void> {
  try {
    await app?.close();
  } finally {
    try {
      if (integrationDataSource.isInitialized) {
        await integrationDataSource.destroy();
      }
    } finally {
      try {
        await disposable.dispose();
      } finally {
        if (adminDataSource.isInitialized) {
          await adminDataSource.destroy();
        }
      }
    }
  }
}

let uniqueCounter = 0;

/** Unique-per-run fixture name so seeded rows never collide with 409s. */
export function uniqueName(prefix: string): string {
  uniqueCounter += 1;
  return `${prefix} ${Date.now().toString(36)} ${uniqueCounter}`;
}

async function seed<T>(
  app: INestApplication,
  path: string,
  body: unknown,
  what: string
): Promise<T> {
  const response: IntegrationHttpResponse<T> = await requestJson<T>(
    app,
    'POST',
    path,
    body
  );
  if (response.status !== 201) {
    throw new Error(
      `Failed to seed ${what}: expected 201, got ${response.status} (${JSON.stringify(response.body)})`
    );
  }
  return response.body;
}

export function seedState(
  app: INestApplication,
  body: { name: string; color: string }
): Promise<StateBody> {
  return seed<StateBody>(app, '/api/states', body, 'state');
}

export function seedAssignee(
  app: INestApplication,
  body: { name: string; avatarColor?: string }
): Promise<AssigneeBody> {
  return seed<AssigneeBody>(app, '/api/assignees', body, 'assignee');
}

export function seedTask(
  app: INestApplication,
  body: TaskSeed
): Promise<TaskBody> {
  return seed<TaskBody>(app, '/api/tasks', body, 'task');
}
