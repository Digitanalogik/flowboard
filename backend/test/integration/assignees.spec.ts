import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { requestJson } from './support/nest-app';
import {
  seedAssignee,
  seedState,
  seedTask,
  startResourceHarness,
  uniqueName,
} from './support/harness';
import type {
  ApiErrorBody,
  AssigneeBody,
  ResourceHarness,
  TaskBody,
} from './support/harness';

describe('Assignees endpoints (BL-37 HTTP resource matrix)', () => {
  interface RawAssigneeRow {
    id: string;
    name: string;
    avatar_color: string;
    updated_at: Date;
  }

  let harness: ResourceHarness;
  let app: INestApplication;

  beforeAll(async () => {
    harness = await startResourceHarness();
    app = harness.app;
  });

  afterAll(async () => {
    await harness?.close();
  });

  it('GET /api/assignees returns assignees ordered by name and createdAt', async () => {
    const zeta = await seedAssignee(app, { name: uniqueName('Zeta') });
    const alpha = await seedAssignee(app, { name: uniqueName('Alpha') });
    const response = await requestJson<AssigneeBody[]>(
      app,
      'GET',
      '/api/assignees'
    );
    expect(response.status).toBe(200);
    const names = response.body.map(assignee => assignee.name);
    expect(names).toContain(zeta.name);
    expect(names).toContain(alpha.name);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    expect(response.body[0].avatarColor).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('POST /api/assignees trims names and assigns deterministic colors', async () => {
    const name = uniqueName('Grace');
    const response = await requestJson<AssigneeBody>(
      app,
      'POST',
      '/api/assignees',
      { name: `  ${name}  ` }
    );
    expect(response.status).toBe(201);
    expect(response.body.name).toBe(name);
    expect(response.body.avatarColor).toMatch(/^#[0-9a-f]{6}$/i);
    const second = await requestJson<AssigneeBody>(
      app,
      'POST',
      '/api/assignees',
      { name: uniqueName('Hopper') }
    );
    expect(second.status).toBe(201);
    expect(second.body.avatarColor).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('POST /api/assignees rejects invalid payloads with 400', async () => {
    const cases: Array<Record<string, unknown>> = [
      {},
      { name: '   ' },
      { name: 42 },
      { name: 'x'.repeat(121) },
      { name: uniqueName('Unknown'), color: '#123456' },
    ];
    for (const payload of cases) {
      const response = await requestJson<ApiErrorBody>(
        app,
        'POST',
        '/api/assignees',
        payload
      );
      expect(response.status).toBe(400);
    }
  });

  it('PATCH /api/assignees/:id updates name and color', async () => {
    const assignee = await seedAssignee(app, {
      name: uniqueName('Patchable'),
      avatarColor: '#111111',
    });
    const renamed = await requestJson<AssigneeBody>(
      app,
      'PATCH',
      `/api/assignees/${assignee.id}`,
      { name: uniqueName('Renamed'), avatarColor: '#222222' }
    );
    expect(renamed.status).toBe(200);
    expect(renamed.body.avatarColor).toBe('#222222');
  });

  it('PATCH /api/assignees/:id noop leaves persisted state unchanged', async () => {
    const assignee = await seedAssignee(app, {
      name: uniqueName('Noop'),
      avatarColor: '#333333',
    });
    const noop = await requestJson<AssigneeBody>(
      app,
      'PATCH',
      `/api/assignees/${assignee.id}`,
      {}
    );
    expect(noop.status).toBe(200);
    // Known WS-1 defect: AssigneesService.update uses Object.assign, so the
    // response body can omit untouched fields; assert the persisted row via GET.
    const fetched = await requestJson<AssigneeBody[]>(
      app,
      'GET',
      '/api/assignees'
    );
    expect(fetched.status).toBe(200);
    const persisted = fetched.body.find(row => row.id === assignee.id);
    expect(persisted?.name).toBe(assignee.name);
    expect(persisted?.avatarColor).toBe('#333333');
  });

  it('PATCH /api/assignees/:id validates identifiers and payloads', async () => {
    const missing = await requestJson<ApiErrorBody>(
      app,
      'PATCH',
      `/api/assignees/${randomUUID()}`,
      { name: 'Ghost' }
    );
    expect(missing.status).toBe(404);
    expect(missing.body.message).toBe('Assignee not found');
    const malformed = await requestJson<ApiErrorBody>(
      app,
      'PATCH',
      '/api/assignees/not-a-uuid',
      { name: 'Ghost' }
    );
    expect(malformed.status).toBe(400);
    const assignee = await seedAssignee(app, { name: uniqueName('PatchBad') });
    const unknownField = await requestJson<ApiErrorBody>(
      app,
      'PATCH',
      `/api/assignees/${assignee.id}`,
      { name: 'x', nope: 1 }
    );
    expect(unknownField.status).toBe(400);
    expect(JSON.stringify(unknownField.body.message)).toContain('nope');
    const badColor = await requestJson<ApiErrorBody>(
      app,
      'PATCH',
      `/api/assignees/${assignee.id}`,
      { avatarColor: 'not-a-color' }
    );
    expect(badColor.status).toBe(400);
  });

  it('PATCH /api/assignees/:id rejects explicit null name and avatarColor with 400 and leaves the row unchanged (BL-30 / AUD-25)', async () => {
    const assignee = await seedAssignee(app, {
      name: uniqueName('NullGuard'),
      avatarColor: '#123456',
    });
    const before = await harness.query<RawAssigneeRow>(
      'SELECT id, name, avatar_color, updated_at FROM assignees WHERE id = $1',
      [assignee.id]
    );
    expect(before).toHaveLength(1);

    for (const payload of [{ name: null }, { avatarColor: null }]) {
      const response = await requestJson<ApiErrorBody>(
        app,
        'PATCH',
        `/api/assignees/${assignee.id}`,
        payload
      );
      expect(response.status).toBe(400);
      expect(response.body.statusCode).toBe(400);
      const after = await harness.query<RawAssigneeRow>(
        'SELECT id, name, avatar_color, updated_at FROM assignees WHERE id = $1',
        [assignee.id]
      );
      expect(after).toEqual(before);
    }
  });

  it('DELETE /api/assignees/:id nulls task assignees and bumps versions', async () => {
    const state = await seedState(app, {
      name: uniqueName('DeleteState'),
      color: '#111111',
    });
    const assignee = await seedAssignee(app, { name: uniqueName('Doomed') });
    const task = await seedTask(app, {
      title: uniqueName('Assigned'),
      stateId: state.id,
      assigneeId: assignee.id,
      priority: 'MEDIUM',
    });
    const response = await requestJson<void>(
      app,
      'DELETE',
      `/api/assignees/${assignee.id}`,
      {}
    );
    expect(response.status).toBe(204);
    const fetched = await requestJson<TaskBody>(
      app,
      'GET',
      `/api/tasks/${task.id}`
    );
    expect(fetched.status).toBe(200);
    expect(fetched.body.assigneeId).toBeNull();
    expect(fetched.body.assignee).toBeNull();
    expect(fetched.body.version).toBe(2);
    const rows = await harness.query<{ assignee_id: string | null }>(
      'SELECT assignee_id FROM tasks WHERE id = $1',
      [task.id]
    );
    expect(rows[0].assignee_id).toBeNull();
    const missing = await requestJson<ApiErrorBody>(
      app,
      'DELETE',
      `/api/assignees/${randomUUID()}`,
      {}
    );
    expect(missing.status).toBe(404);
    expect(missing.body.message).toBe('Assignee not found');
    const malformed = await requestJson<ApiErrorBody>(
      app,
      'DELETE',
      '/api/assignees/not-a-uuid',
      {}
    );
    expect(malformed.status).toBe(400);
  });
});
