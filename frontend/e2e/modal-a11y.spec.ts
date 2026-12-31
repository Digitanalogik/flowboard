import { expect, test, type Page } from '@playwright/test';
import type { Task, WorkflowState } from '../src/types';

// Only HTTP is stubbed. Components, dnd-kit, sensors, focus handling, layout
// and animations run in Chromium. This suite does not exercise PostgreSQL
// persistence.
const states: WorkflowState[] = [
  {
    id: 'todo',
    name: 'To do',
    position: 0,
    color: '#2563eb',
    isCompletionState: false,
  },
  {
    id: 'doing',
    name: 'Doing',
    position: 1,
    color: '#d97706',
    isCompletionState: false,
  },
].map(state => ({
  ...state,
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
}));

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
    createdAt: '2026-09-30T00:00:00Z',
    updatedAt: '2026-09-30T00:00:00Z',
  };
}

async function workspace(page: Page) {
  const tasks = [
    fixtureTask('a', states[0], 0),
    fixtureTask('b', states[0], 1),
  ];
  const archiveRequests: string[] = [];
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (url.pathname === '/api/states') return route.fulfill({ json: states });
    if (url.pathname === '/api/assignees') return route.fulfill({ json: [] });
    if (url.pathname === '/api/tasks' && method === 'GET')
      return route.fulfill({ json: tasks });
    if (url.pathname.endsWith('/archive') && method === 'POST') {
      archiveRequests.push(url.pathname.split('/')[3]);
      // The stub keeps the task on the board so focus restoration back to its
      // card stays observable after the editor closes.
      return route.fulfill({
        json: { ...tasks[0], archivedAt: '2026-10-02T00:00:00Z' },
      });
    }
    return route.fulfill({
      status: 404,
      json: { message: 'Unknown test route' },
    });
  });
  await page.goto('/board');
  await expect(page.locator('[data-task-id="a"]')).toBeVisible();
  return { archiveRequests };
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

test('archive confirmation stacks above the task editor and Escape closes only the confirmation', async ({
  page,
}) => {
  const { archiveRequests } = await workspace(page);
  const trigger = page.getByRole('button', { name: 'Task A', exact: true });
  await trigger.focus();
  await page.keyboard.press('Enter');

  const editor = page.getByRole('dialog', { name: 'Edit task' });
  await expect(editor).toBeVisible();
  const archive = editor.getByRole('button', { name: 'Archive', exact: true });
  await archive.focus();
  await page.keyboard.press('Enter');

  const confirm = page.getByRole('alertdialog', { name: 'Archive task' });
  await expect(confirm).toBeVisible();
  await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();

  const stacking = await page.evaluate(() => ({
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
  expect(stacking.confirm).toBeGreaterThan(stacking.modal);

  // Escape dismisses only the confirmation and returns focus to the editor.
  await page.keyboard.press('Escape');
  await expect(confirm).toBeHidden();
  await expect(editor).toBeVisible();
  await expect(archive).toBeFocused();
  expect(archiveRequests).toEqual([]);

  // Enter on the confirm button archives exactly once and closes both dialogs.
  await page.keyboard.press('Enter');
  await expect(confirm).toBeVisible();
  await page.keyboard.press('Tab');
  const confirmButton = confirm.getByRole('button', { name: 'Archive task' });
  await expect(confirmButton).toBeFocused();
  await page.keyboard.press('Enter');

  await expect.poll(() => archiveRequests).toEqual(['a']);
  await expect(confirm).toBeHidden();
  await expect(editor).toBeHidden();
  await expect(trigger).toBeFocused();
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
