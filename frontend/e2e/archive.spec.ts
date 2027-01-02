import { expect, test, type Page } from '@playwright/test';
import type { Task, WorkflowState } from '../src/types';

// Only HTTP is stubbed. The archive page, the search field, the confirmation
// and the toasts run in Chromium against a small in-memory API. This suite does
// not exercise PostgreSQL persistence.
const stamp = {
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
};

const todo: WorkflowState = {
  id: 'todo',
  name: 'To do',
  position: 0,
  color: '#2563eb',
  isCompletionState: false,
  ...stamp,
};

function archivedFixture(id: string, title: string, description: string): Task {
  return {
    id,
    title,
    description,
    stateId: todo.id,
    state: todo,
    assigneeId: null,
    assignee: null,
    priority: 'MEDIUM',
    dueDate: null,
    position: 0,
    version: 1,
    archivedAt: '2026-10-02T00:00:00Z',
    ...stamp,
  };
}

/**
 * Three archived cards: one whose phrase only appears in its title, one whose
 * phrase only appears in its description, and one whose phrase appears in both.
 * The restore handler really moves the card to the active list, so the board
 * afterwards is served by the same stub.
 */
async function archiveWorkspace(page: Page) {
  const archived: Task[] = [
    archivedFixture(
      'task-a',
      'Invoice follow-up',
      'Chased the accounting team about the March invoice.'
    ),
    archivedFixture('task-b', 'Warehouse visit', ''),
    archivedFixture(
      'task-c',
      'Release notes draft',
      'Schedule the pallet pickup before the release.'
    ),
  ];
  let active: Task[] = [];
  const calls: string[] = [];

  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const path = url.pathname;
    if (method !== 'GET') calls.push(`${method} ${path}`);
    if (method === 'GET' && path === '/api/states') {
      return route.fulfill({ json: [todo] });
    }
    if (method === 'GET' && path === '/api/assignees') {
      return route.fulfill({ json: [] });
    }
    if (method === 'GET' && path === '/api/tasks') {
      const archivedOnly = url.searchParams.get('archived') === 'true';
      return route.fulfill({ json: archivedOnly ? archived : active });
    }
    if (method === 'POST' && path.endsWith('/restore')) {
      const id = path.split('/')[3];
      const index = archived.findIndex(task => task.id === id);
      if (index < 0) throw new Error(`Unknown archived task ${id}`);
      const [restored] = archived.splice(index, 1);
      const revived: Task = {
        ...restored,
        position: active.filter(task => task.stateId === restored.stateId)
          .length,
        archivedAt: null,
      };
      active = [...active, revived];
      return route.fulfill({ json: revived });
    }
    return route.fulfill({
      status: 404,
      json: { message: 'Unknown test route' },
    });
  });

  // Enter through the board, the way a user does. `main.tsx` keeps every query
  // fresh for 15 s, so the board's cached active list is still warm when the
  // archive opens: a restore that forgets to invalidate it leaves the card off
  // the board until the next poll, and only this route exposes that.
  await page.goto('/board');
  await expect(page.locator('.board')).toBeVisible();
  await page.getByRole('link', { name: 'Archive' }).click();
  await expect(page.locator('.archive-card')).toHaveCount(3);
  return { calls };
}

for (const viewport of [
  { width: 320, height: 568 },
  { width: 1024, height: 600 },
]) {
  test(`archive search reads title and description, clears, and a restored card reaches the board at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const { calls } = await archiveWorkspace(page);
    const search = page.getByLabel('Search archived tasks');
    const titles = page.locator('.archive-card h2');

    // One row high, also on a phone, where the field stands under the heading.
    const field = await page.locator('.archive-search').boundingBox();
    expect(field?.height).toBe(40);

    // A phrase from a title only.
    await search.fill('warehouse');
    await expect(titles).toHaveCount(1);
    await expect(titles.first()).toHaveText('Warehouse visit');

    // Phrases from descriptions only.
    await search.fill('accounting');
    await expect(titles).toHaveCount(1);
    await expect(titles.first()).toHaveText('Invoice follow-up');
    await search.fill('PICKUP');
    await expect(titles).toHaveCount(1);
    await expect(titles.first()).toHaveText('Release notes draft');

    // A phrase that matches nothing, then a cleared search.
    await search.fill('nothing like this');
    await expect(titles).toHaveCount(0);
    await expect(page.getByText('No archived tasks match.')).toBeVisible();
    await search.fill('');
    await expect(titles).toHaveCount(3);
    await expect(page.getByText('No archived tasks match.')).toHaveCount(0);

    // Restore the search match and follow it to the board.
    await search.fill('invoice');
    await expect(titles).toHaveCount(1);
    await page
      .locator('.archive-card')
      .first()
      .getByRole('button', { name: 'Restore' })
      .click();
    await expect.poll(() => calls).toEqual(['POST /api/tasks/task-a/restore']);
    await expect(page.getByText('Task restored to the board.')).toBeVisible();
    await expect(titles).toHaveCount(0);
    await expect(page.getByText('No archived tasks match.')).toBeVisible();

    await page.getByRole('link', { name: 'Board', exact: true }).click();
    await expect(
      page.locator('[data-state-id="todo"] [data-task-id="task-a"]')
    ).toBeVisible();
  });
}
