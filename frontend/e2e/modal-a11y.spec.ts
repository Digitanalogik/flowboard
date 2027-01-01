import { expect, test, type Locator, type Page } from '@playwright/test';
import type { Assignee, Task, WorkflowState } from '../src/types';

// Only HTTP is stubbed. Components, dnd-kit, sensors, focus handling, layout
// and animations run in Chromium. This suite does not exercise PostgreSQL
// persistence.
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
    id: 'empty-one',
    name: 'Empty One',
    position: 2,
    color: '#f59e0b',
    isCompletionState: false,
    ...stamp,
  },
];

const ada: Assignee = {
  id: 'p1',
  name: 'Ada',
  avatarColor: '#6366f1',
  ...stamp,
};
const bea: Assignee = {
  id: 'p2',
  name: 'Bea',
  avatarColor: '#16a34a',
  ...stamp,
};

// Longer than the 80-character preview so TaskForm renders the
// "View full server description" disclosure inside the conflict banner.
const LONG_SERVER_DESCRIPTION = 'Server-side rewrite of the description. '
  .repeat(6)
  .trim();

function fixtureTask(id: string, state: WorkflowState, position: number): Task {
  return {
    id,
    title: `Task ${id.toUpperCase()}`,
    description: '',
    stateId: state.id,
    state,
    position,
    assigneeId: null,
    assignee: null,
    priority: 'MEDIUM',
    dueDate: null,
    version: 1,
    archivedAt: null,
    ...stamp,
  };
}

type WorkspaceOptions = {
  patch?: 'ok' | 'conflict' | 'fail';
  archive?: 'ok' | 'fail';
  holdDelete?: boolean;
  archivedTitle?: string;
};

async function workspace(page: Page, options: WorkspaceOptions = {}) {
  let tasks = [fixtureTask('a', states[0], 0), fixtureTask('b', states[0], 1)];
  const archived: Task[] = [
    {
      ...fixtureTask('z', states[0], 0),
      title: options.archivedTitle ?? 'Archived Z',
      archivedAt: '2026-10-02T00:00:00Z',
    },
  ];
  let people = [ada, bea];
  let liveStates = states;
  const calls: string[] = [];
  let releaseDelete = () => {};
  let releasePatch = () => {};
  const deleteGate = new Promise<void>(resolve => {
    releaseDelete = resolve;
  });
  const patchGate = new Promise<void>(resolve => {
    releasePatch = resolve;
  });

  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const path = url.pathname;
    if (method !== 'GET') calls.push(`${method} ${path}`);
    if (method === 'GET' && path === '/api/states') {
      return route.fulfill({ json: liveStates });
    }
    if (method === 'GET' && path === '/api/assignees') {
      return route.fulfill({ json: people });
    }
    if (method === 'GET' && path === '/api/tasks') {
      const archivedOnly = url.searchParams.get('archived') === 'true';
      return route.fulfill({ json: archivedOnly ? archived : tasks });
    }
    if (method === 'PATCH' && path === '/api/tasks/a') {
      if (options.patch === 'fail') {
        await patchGate;
        return route.fulfill({
          status: 500,
          json: { statusCode: 500, message: 'Save failed' },
        });
      }
      if (options.patch === 'conflict') {
        return route.fulfill({
          status: 409,
          json: {
            statusCode: 409,
            error: 'Conflict',
            message: 'This task was updated by another session.',
            currentTask: {
              ...tasks[0],
              description: LONG_SERVER_DESCRIPTION,
              version: 2,
            },
          },
        });
      }
      const body = route.request().postDataJSON() as Record<string, unknown>;
      tasks = tasks.map(task =>
        task.id === 'a'
          ? {
              ...task,
              ...body,
              state:
                states.find(state => state.id === body.stateId) ?? task.state,
              version: task.version + 1,
            }
          : task
      );
      return route.fulfill({ json: tasks[0] });
    }
    if (method === 'POST' && path.endsWith('/archive')) {
      if (options.archive === 'fail') {
        return route.fulfill({
          status: 500,
          json: { statusCode: 500, message: 'Archive failed' },
        });
      }
      const [archivedTask, ...rest] = tasks;
      tasks = rest;
      return route.fulfill({
        json: { ...archivedTask, archivedAt: '2026-10-02T00:00:00Z' },
      });
    }
    if (method === 'DELETE') {
      const deleteCalls = calls.filter(call => call.startsWith('DELETE'));
      if (options.holdDelete && deleteCalls.length === 1) await deleteGate;
      const id = path.split('/')[3];
      people = people.filter(person => person.id !== id);
      liveStates = liveStates.filter(state => state.id !== id);
      tasks = tasks.filter(task => task.id !== id);
      for (let index = archived.length - 1; index >= 0; index -= 1) {
        if (archived[index].id === id) archived.splice(index, 1);
      }
      return route.fulfill({ status: 204, body: '' });
    }
    return route.fulfill({
      status: 404,
      json: { message: 'Unknown test route' },
    });
  });
  await page.goto('/board');
  await expect(page.locator('[data-task-id="a"]')).toBeVisible();
  return { calls, releaseDelete, releasePatch };
}

/** True when keyboard focus is on `locator` or one of its descendants. */
async function containerHasFocus(locator: Locator): Promise<boolean> {
  return locator.evaluate(node => node.contains(document.activeElement));
}

/** Accessible label of the focused element, or `BODY` when focus was lost. */
async function activeElementLabel(page: Page): Promise<string> {
  return page.evaluate(() => {
    const active = document.activeElement as HTMLElement | null;
    if (!active || active === document.body) return 'BODY';
    const label =
      active.getAttribute('aria-label') ??
      (active as HTMLInputElement).labels?.[0]?.textContent ??
      active.textContent ??
      '';
    return label.replace(/\s+/g, ' ').trim() || active.tagName.toLowerCase();
  });
}

async function openTaskEditor(page: Page) {
  const trigger = page.getByRole('button', { name: 'Task A', exact: true });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const editor = page.getByRole('dialog', { name: 'Edit task' });
  await expect(editor).toBeVisible();
  return editor;
}

async function dialogStacking(page: Page) {
  return page.evaluate(() => ({
    confirm: Number(
      getComputedStyle(
        document.querySelector<HTMLElement>('.confirm-backdrop')!
      ).zIndex
    ),
    modal: Number(
      getComputedStyle(document.querySelector<HTMLElement>('.modal-backdrop')!)
        .zIndex
    ),
  }));
}

test('keyboard-only task editor traps Tab and restores focus on close', async ({
  page,
}) => {
  await workspace(page);
  const trigger = page.getByRole('button', { name: 'Task A', exact: true });
  await trigger.focus();
  await page.keyboard.press('Enter');

  const editor = page.getByRole('dialog', { name: 'Edit task' });
  await expect(editor).toBeVisible();
  await expect(editor).toHaveAttribute('aria-modal', 'true');
  await expect(editor.getByLabel(/Title/)).toBeFocused();

  // Tab from the last focusable control wraps to the dialog close button.
  const save = editor.getByRole('button', { name: 'Save changes' });
  await save.focus();
  await page.keyboard.press('Tab');
  await expect(
    editor.getByRole('button', { name: 'Close dialog' })
  ).toBeFocused();

  // Shift+Tab from the close button wraps back to the last control.
  await page.keyboard.press('Shift+Tab');
  await expect(save).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(editor).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('archive confirmation stacks above the task editor, and the archived card hands focus to the board', async ({
  page,
}) => {
  const { calls } = await workspace(page);
  const editor = await openTaskEditor(page);
  const archive = editor.getByRole('button', { name: 'Archive', exact: true });
  await archive.focus();
  await page.keyboard.press('Enter');

  const confirm = page.getByRole('alertdialog', { name: 'Archive task' });
  await expect(confirm).toBeVisible();
  await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
  const stacking = await dialogStacking(page);
  expect(stacking.confirm).toBeGreaterThan(stacking.modal);

  // Escape dismisses only the confirmation and returns focus to the editor.
  await page.keyboard.press('Escape');
  await expect(confirm).toBeHidden();
  await expect(editor).toBeVisible();
  await expect(archive).toBeFocused();
  expect(calls).toEqual([]);

  // Enter on the confirm button archives exactly once and closes both dialogs.
  await page.keyboard.press('Enter');
  await expect(confirm).toBeVisible();
  await page.keyboard.press('Tab');
  const confirmButton = confirm.getByRole('button', { name: 'Archive task' });
  await expect(confirmButton).toBeFocused();
  await page.keyboard.press('Enter');

  await expect.poll(() => calls).toEqual(['POST /api/tasks/a/archive']);
  await expect(confirm).toBeHidden();
  await expect(editor).toBeHidden();
  // The card really left the board, so the trigger is gone and focus falls back
  // to the board region instead of being lost to <body>.
  await expect(page.locator('[data-task-id="a"]')).toHaveCount(0);
  await expect(page.locator('.board')).toBeFocused();
});

test('saving a column change moves the card and hands focus to the board', async ({
  page,
}) => {
  const { calls } = await workspace(page, { patch: 'ok' });
  const editor = await openTaskEditor(page);
  await editor.getByLabel(/Workflow state/).selectOption('doing');
  await editor.getByLabel(/Title/).focus();
  await page.keyboard.press('Enter');

  await expect(editor).toBeHidden();
  await expect.poll(() => calls).toEqual(['PATCH /api/tasks/a']);
  // The card is remounted in the destination column, so the trigger node is
  // gone and focus falls back to the board region.
  await expect(
    page.locator('[data-state-id="doing"] [data-task-id="a"]')
  ).toBeVisible();
  await expect(page.locator('.board')).toBeFocused();
});

test('reaching every recovery control by keyboard after a 409 conflict', async ({
  page,
}) => {
  await workspace(page, { patch: 'conflict' });
  const editor = await openTaskEditor(page);

  await editor.getByLabel(/Title/).fill('Edited title');
  await page.keyboard.press('Enter');
  await expect(editor.locator('.conflict-banner')).toBeVisible();
  await expect(editor.locator('.conflict-banner')).toContainText(
    'View full server description'
  );

  const close = editor.getByRole('button', { name: 'Close dialog' });
  await close.focus();
  const labels: string[] = [];
  let wrappedBackToClose = false;
  for (let index = 0; index < 20 && !wrappedBackToClose; index += 1) {
    await page.keyboard.press('Tab');
    // Every stop stays inside the open dialog. Containment is checked on the
    // DOM because a date input keeps focus in its shadow tree.
    expect(await containerHasFocus(editor)).toBe(true);
    const label = await activeElementLabel(page);
    labels.push(label);
    wrappedBackToClose = label === 'Close dialog';
  }

  expect(wrappedBackToClose).toBe(true);
  expect(labels).toContain('View full server description');
  expect(labels).toContain('Keep my edits');
  expect(labels).toContain('Load latest version');
  expect(labels.some(label => label.startsWith('Title'))).toBe(true);
  expect(labels).toContain('Cancel');
});

test('a failed save from the Save button keeps Tab inside the editor', async ({
  page,
}) => {
  const { releasePatch } = await workspace(page, { patch: 'fail' });
  const editor = await openTaskEditor(page);

  await editor.getByLabel(/Title/).fill('Edited title');
  const save = editor.locator('.form-actions .button.primary');
  await save.focus();
  await page.keyboard.press('Enter');

  // The pending save disables the focused button, which drops focus to <body>
  // without any keypress inside the dialog.
  await expect(save).toHaveText('Saving…');
  await expect(save).toBeDisabled();
  await expect
    .poll(() => page.evaluate(() => document.activeElement === document.body))
    .toBe(true);

  releasePatch();
  await expect(editor.locator('.inline-error')).toBeVisible();
  expect(await activeElementLabel(page)).toBe('BODY');

  for (let index = 0; index < 4; index += 1) {
    await page.keyboard.press('Tab');
    expect(await containerHasFocus(editor)).toBe(true);
  }
  await page.keyboard.press('Shift+Tab');
  expect(await containerHasFocus(editor)).toBe(true);
});

test('a backdrop click closes only the topmost dialog and returns focus to its trigger', async ({
  page,
}) => {
  await workspace(page);
  const editor = await openTaskEditor(page);
  const archive = editor.getByRole('button', { name: 'Archive', exact: true });
  await archive.focus();
  await page.keyboard.press('Enter');
  const confirm = page.getByRole('alertdialog', { name: 'Archive task' });
  await expect(confirm).toBeVisible();

  // Clicking the backdrop dismisses the confirmation without confirming, and
  // focus returns to the button inside the still-open editor.
  await page.mouse.click(4, 4);
  await expect(confirm).toBeHidden();
  await expect(editor).toBeVisible();
  await expect(archive).toBeFocused();

  await page.mouse.click(4, 4);
  await expect(editor).toBeHidden();
  await expect(
    page.getByRole('button', { name: 'Task A', exact: true })
  ).toBeFocused();
});

test('a second assignee deletion is sent while the first is still pending', async ({
  page,
}) => {
  const { calls, releaseDelete } = await workspace(page, { holdDelete: true });
  await page.getByRole('button', { name: 'Assignees' }).click();
  const manager = page.getByRole('dialog', { name: 'Manage assignees' });
  await expect(manager).toBeVisible();
  const confirm = page.getByRole('alertdialog', { name: 'Delete assignee' });

  // Escape dismisses only the confirmation and returns focus to the row.
  const adaRow = manager.getByRole('button', { name: 'Delete Ada' });
  await adaRow.focus();
  await page.keyboard.press('Enter');
  await expect(confirm).toBeVisible();
  await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(confirm).toBeHidden();
  await expect(manager).toBeVisible();
  await expect(adaRow).toBeFocused();
  expect(calls).toEqual([]);

  for (const name of ['Ada', 'Bea']) {
    await manager.getByRole('button', { name: `Delete ${name}` }).click();
    await expect(confirm).toBeVisible();
    await expect(confirm).toContainText(
      `Delete ${name}? 0 assigned tasks will become Unassigned.`
    );
    await confirm.getByRole('button', { name: 'Delete assignee' }).click();
    await expect(confirm).toBeHidden();
  }

  await expect
    .poll(() => calls.filter(call => call.startsWith('DELETE')))
    .toEqual(['DELETE /api/assignees/p1', 'DELETE /api/assignees/p2']);
  await expect(confirm).toHaveCount(0);

  releaseDelete();
  await expect(manager.getByRole('button', { name: 'Delete Ada' })).toHaveCount(
    0
  );
  await expect(manager.getByRole('button', { name: 'Delete Bea' })).toHaveCount(
    0
  );
  // Removing the focused row drops focus to <body>; the next Tab lands back in
  // the manager dialog instead of the page behind it.
  await expect
    .poll(() => page.evaluate(() => document.activeElement === document.body))
    .toBe(true);
  await page.keyboard.press('Tab');
  await expect(manager.locator(':focus')).toHaveCount(1);
});

for (const viewport of [
  { width: 320, height: 568 },
  { width: 1280, height: 900 },
])
  test(`archived-task confirmation wraps a long unbroken title at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const { calls } = await workspace(page, {
      archivedTitle: `https://example.test/${'a'.repeat(120)}`,
    });
    await page.goto('/archive');
    const deleteButton = page.getByRole('button', { name: 'Delete forever' });
    await deleteButton.click();

    const confirm = page.getByRole('alertdialog', {
      name: 'Delete archived task',
    });
    await expect(confirm).toBeVisible();
    const overflow = await confirm.evaluate(element => ({
      clientWidth: element.clientWidth,
      scrollWidth: element.scrollWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);
    const box = (await confirm.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);

    await page.keyboard.press('Escape');
    await expect(confirm).toBeHidden();
    expect(calls).toEqual([]);

    await deleteButton.click();
    await confirm.getByRole('button', { name: 'Delete forever' }).click();
    await expect(confirm).toBeHidden();
    await expect.poll(() => calls).toEqual(['DELETE /api/tasks/z']);
    await expect(page.locator('.archive-card')).toHaveCount(0);
  });

const managerColumns: WorkflowState[] = Array.from(
  { length: 6 },
  (_, index) => ({
    id: `col-${index + 1}`,
    name: `Column ${index + 1}`,
    position: index,
    color: '#2563eb',
    isCompletionState: false,
    ...stamp,
  })
);

async function stateManagerWorkspace(page: Page) {
  const tasks = [fixtureTask('m1', managerColumns[0], 0)];
  const deletes: { path: string; body: unknown }[] = [];
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (method === 'GET' && url.pathname === '/api/states') {
      return route.fulfill({ json: managerColumns });
    }
    if (method === 'GET' && url.pathname === '/api/assignees') {
      return route.fulfill({ json: [] });
    }
    if (method === 'GET' && url.pathname === '/api/tasks') {
      const archivedOnly = url.searchParams.get('archived') === 'true';
      return route.fulfill({ json: archivedOnly ? [] : tasks });
    }
    if (method === 'DELETE' && url.pathname.startsWith('/api/states/')) {
      deletes.push({
        path: url.pathname,
        body: route.request().postDataJSON(),
      });
      return route.fulfill({ status: 204, body: '' });
    }
    return route.fulfill({
      status: 404,
      json: { message: 'Unknown test route' },
    });
  });
  await page.goto('/board');
  await expect(page.locator('[data-task-id="m1"]')).toBeVisible();
  return { deletes };
}

for (const viewport of [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
  { width: 1024, height: 600 },
])
  test(`destination dialog for the top column stays in the viewport, takes focus and returns it on Escape at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const { deletes } = await stateManagerWorkspace(page);
    await page.getByRole('button', { name: 'Workflow' }).click();
    const manager = page.getByRole('dialog', { name: 'Manage workflow' });
    await expect(manager).toBeVisible();

    const trigger = manager.getByRole('button', { name: 'Delete Column 1' });
    await trigger.focus();
    await page.keyboard.press('Enter');

    const dialog = page.getByRole('alertdialog', {
      name: 'Choose task destination',
    });
    await expect(dialog).toBeVisible();
    await expect(dialog).toBeFocused();
    const box = (await dialog.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(manager).toBeVisible();
    await expect(trigger).toBeFocused();

    // Reopen and move the task into a destination that is not the first
    // remaining column, confirming through the dialog only.
    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
    await dialog
      .getByRole('combobox', { name: 'Destination state' })
      .selectOption('col-3');
    await dialog.getByRole('button', { name: 'Move tasks & delete' }).click();
    await expect(dialog).toBeHidden();
    await expect
      .poll(() => deletes)
      .toEqual([
        {
          path: '/api/states/col-1',
          body: { moveTasksToStateId: 'col-3' },
        },
      ]);
  });

for (const viewport of [
  { width: 320, height: 568 },
  { width: 1024, height: 600 },
  { width: 1280, height: 900 },
])
  test(`task editor and archive confirmation fit the ${viewport.width}x${viewport.height} viewport`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await workspace(page);
    await page.getByRole('button', { name: 'Task A', exact: true }).click();

    const editor = page.getByRole('dialog', { name: 'Edit task' });
    await expect(editor).toBeVisible();
    const editorBox = (await editor.boundingBox())!;
    expect(editorBox.height).toBeLessThanOrEqual(viewport.height);

    await editor.getByRole('button', { name: 'Archive', exact: true }).click();
    const confirm = page.getByRole('alertdialog', { name: 'Archive task' });
    await expect(confirm).toBeVisible();

    const confirmBox = (await confirm.boundingBox())!;
    expect(confirmBox.x).toBeGreaterThanOrEqual(0);
    expect(confirmBox.y).toBeGreaterThanOrEqual(0);
    expect(confirmBox.x + confirmBox.width).toBeLessThanOrEqual(
      viewport.width + 1
    );
    expect(confirmBox.y + confirmBox.height).toBeLessThanOrEqual(
      viewport.height + 1
    );

    for (const label of ['Cancel', 'Archive task']) {
      const button = confirm.getByRole('button', { name: label, exact: true });
      const box = (await button.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
    }
  });
