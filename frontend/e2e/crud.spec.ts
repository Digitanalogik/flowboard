import { expect, test, type Page } from '@playwright/test';
import type { Priority, Task, TaskInput, WorkflowState } from '../src/types';

// Only HTTP is stubbed. The board, the task form, the dialogs and the toasts
// run in Chromium against a small in-memory API. This suite does not exercise
// PostgreSQL persistence.
const stamp = {
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
};

const states: WorkflowState[] = [
  {
    id: 'todo',
    name: 'To do',
    position: 0,
    color: '#2563eb',
    isCompletionState: false,
    ...stamp,
  },
  {
    id: 'doing',
    name: 'Doing',
    position: 1,
    color: '#d97706',
    isCompletionState: false,
    ...stamp,
  },
  {
    id: 'done',
    name: 'Done',
    position: 2,
    color: '#16a34a',
    isCompletionState: true,
    ...stamp,
  },
];

type LifeCycle = {
  /** Every non-GET request in order, as `<METHOD> <path>`. */
  calls: string[];
  /** Bodies of the `POST /api/tasks` requests, in order. */
  creates: TaskInput[];
  /** Bodies of the `PATCH /api/tasks/:id` requests, in order. */
  patches: Record<string, unknown>[];
};

/**
 * An empty board plus the three task endpoints a life cycle needs. Every write
 * is recorded, so a request that should not have been sent shows up in the
 * final sequence assertion even when the refusal itself is silent.
 */
async function lifeCycleWorkspace(page: Page): Promise<LifeCycle> {
  const columns = states.map(state => ({ ...state }));
  let tasks: Task[] = [];
  let archived: Task[] = [];
  let nextId = 1;
  const calls: string[] = [];
  const creates: TaskInput[] = [];
  const patches: Record<string, unknown>[] = [];

  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const path = url.pathname;
    if (method !== 'GET') calls.push(`${method} ${path}`);
    if (method === 'GET' && path === '/api/states') {
      return route.fulfill({ json: columns });
    }
    if (method === 'GET' && path === '/api/assignees') {
      return route.fulfill({ json: [] });
    }
    if (method === 'GET' && path === '/api/tasks') {
      const archivedOnly = url.searchParams.get('archived') === 'true';
      return route.fulfill({ json: archivedOnly ? archived : tasks });
    }
    if (method === 'POST' && path === '/api/tasks') {
      const input = route.request().postDataJSON() as TaskInput;
      creates.push(input);
      const state = columns.find(item => item.id === input.stateId);
      if (!state) throw new Error(`Unknown state ${input.stateId}`);
      const id = `t${nextId}`;
      nextId += 1;
      const task: Task = {
        id,
        title: input.title,
        description: input.description ?? '',
        stateId: input.stateId,
        state,
        assigneeId: input.assigneeId ?? null,
        assignee: null,
        priority: input.priority,
        dueDate: input.dueDate ?? null,
        position: tasks.filter(item => item.stateId === input.stateId).length,
        version: 1,
        archivedAt: null,
        ...stamp,
      };
      tasks = [...tasks, task];
      return route.fulfill({ json: task });
    }
    if (method === 'PATCH' && path.startsWith('/api/tasks/')) {
      const id = path.split('/')[3];
      const body = route.request().postDataJSON() as Record<string, unknown>;
      patches.push(body);
      const target = tasks.find(item => item.id === id);
      if (!target) throw new Error(`Unknown task ${id}`);
      const stateId =
        typeof body.stateId === 'string' ? body.stateId : target.stateId;
      const state = columns.find(item => item.id === stateId);
      if (!state) throw new Error(`Unknown state ${stateId}`);
      tasks = tasks.map(item =>
        item.id === id
          ? {
              ...item,
              ...(typeof body.title === 'string' ? { title: body.title } : {}),
              ...(typeof body.description === 'string'
                ? { description: body.description }
                : {}),
              ...(typeof body.priority === 'string'
                ? { priority: body.priority as Priority }
                : {}),
              stateId,
              state,
              version: item.version + 1,
            }
          : item
      );
      const updated = tasks.find(item => item.id === id);
      if (!updated) throw new Error(`Unknown task ${id}`);
      return route.fulfill({ json: updated });
    }
    if (method === 'POST' && path.endsWith('/archive')) {
      const id = path.split('/')[3];
      const target = tasks.find(item => item.id === id);
      if (!target) throw new Error(`Unknown task ${id}`);
      tasks = tasks.filter(item => item.id !== id);
      const archivedTask = { ...target, archivedAt: '2026-10-02T00:00:00Z' };
      archived = [...archived, archivedTask];
      return route.fulfill({ json: archivedTask });
    }
    return route.fulfill({
      status: 404,
      json: { message: 'Unknown test route' },
    });
  });

  await page.goto('/board');
  await expect(page.locator('.board')).toBeVisible();
  return { calls, creates, patches };
}

/** True while the create dialog's title field passes the browser's own check. */
async function titleAcceptedByBrowser(page: Page): Promise<boolean | null> {
  return page.evaluate(() => {
    const field = document.getElementById('task-title');
    return field instanceof HTMLInputElement ? field.checkValidity() : null;
  });
}

for (const viewport of [
  { width: 320, height: 568 },
  { width: 1024, height: 600 },
]) {
  test(`task life cycle refuses an empty title, then creates, edits and archives at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const { calls, creates, patches } = await lifeCycleWorkspace(page);

    // An empty title is refused by the form: the browser blocks the submit, the
    // dialog stays open and nothing is sent. The helper reports whether the
    // field passes the browser's own check, so a refusal is `false`.
    // A phone held upright has one Add button, and it adds to the first state.
    const phone = viewport.width <= 640;
    await page
      .getByRole('button', {
        name: phone ? 'Add task' : 'Add task to To do',
        exact: true,
      })
      .click();
    const create = page.getByRole('dialog', { name: 'Create task' });
    await expect(create).toBeVisible();
    const title = create.getByLabel(/Title/);
    await create.getByRole('button', { name: 'Create task' }).click();
    await expect.poll(() => titleAcceptedByBrowser(page)).toBe(false);
    await expect(create).toBeVisible();

    // A blank title passes the browser check and is refused by the form itself.
    await title.fill('   ');
    await create.getByRole('button', { name: 'Create task' }).click();
    await expect(create.getByRole('alert')).toHaveText('Title is required.');
    await expect(create).toBeVisible();

    // Create.
    await title.fill('Write the release notes');
    await create.getByLabel('Description').fill('Draft the January notes.');
    // A keyboard user submits from the field with Enter, without reaching the
    // button. The button is an implicit submit, so this takes the same path.
    await title.press('Enter');
    await expect(create).toBeHidden();
    await expect.poll(() => calls).toEqual(['POST /api/tasks']);
    expect(creates).toEqual([
      {
        title: 'Write the release notes',
        description: 'Draft the January notes.',
        stateId: 'todo',
        assigneeId: null,
        priority: 'MEDIUM',
        dueDate: null,
      },
    ]);
    await expect(
      page.locator('[data-state-id="todo"] [data-task-id="t1"]')
    ).toBeVisible();
    await expect(page.getByText('Task created.')).toBeVisible();

    // Edit: only the changed field travels, with the version it was read at.
    await page
      .getByRole('button', { name: 'Write the release notes', exact: true })
      .click();
    const edit = page.getByRole('dialog', { name: 'Edit task' });
    await expect(edit).toBeVisible();
    await edit.getByLabel(/Title/).fill('Write the release notes (v2)');
    await edit.getByRole('button', { name: 'Save changes' }).click();
    await expect(edit).toBeHidden();
    expect(patches).toEqual([
      { title: 'Write the release notes (v2)', expectedVersion: 1 },
    ]);
    await expect(
      page.getByRole('button', {
        name: 'Write the release notes (v2)',
        exact: true,
      })
    ).toBeVisible();
    await expect(page.getByText('Task updated.')).toBeVisible();

    // Archive: the confirmation is required, and the card leaves the board.
    await page
      .getByRole('button', {
        name: 'Write the release notes (v2)',
        exact: true,
      })
      .click();
    const archiveEditor = page.getByRole('dialog', { name: 'Edit task' });
    await expect(archiveEditor).toBeVisible();
    await archiveEditor
      .getByRole('button', { name: 'Archive', exact: true })
      .click();
    const confirm = page.getByRole('alertdialog', { name: 'Archive task' });
    await expect(confirm).toBeVisible();
    await confirm.getByRole('button', { name: 'Archive task' }).click();
    await expect
      .poll(() => calls)
      .toEqual([
        'POST /api/tasks',
        'PATCH /api/tasks/t1',
        'POST /api/tasks/t1/archive',
      ]);
    await expect(page.locator('.task-card')).toHaveCount(0);
    await expect(
      page.getByRole('button', {
        name: 'Write the release notes (v2)',
        exact: true,
      })
    ).toHaveCount(0);
    await expect(page.getByText('Task moved to Archive.')).toBeVisible();
  });
}
