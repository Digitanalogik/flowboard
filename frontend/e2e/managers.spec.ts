import { expect, test, type Locator, type Page } from '@playwright/test';
import type { Task, WorkflowState } from '../src/types';

// Only HTTP is stubbed. The workflow manager, the board behind it and the
// dialogs run in Chromium against a small in-memory API. This suite does not
// exercise PostgreSQL persistence.
const stamp = {
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
};

const columns: WorkflowState[] = [
  {
    id: 'backlog',
    name: 'Backlog',
    position: 0,
    color: '#2563eb',
    isCompletionState: false,
    ...stamp,
  },
  {
    id: 'in-progress',
    name: 'In progress',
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

/**
 * A board with one task in the first column, so deleting that column opens the
 * destination dialog. `PATCH /api/states/reorder` really reorders the columns
 * and renumbers their positions, so the board and the manager rows afterwards
 * are served by the same stub.
 */
async function workflowWorkspace(page: Page) {
  let liveStates = columns.map(state => ({ ...state }));
  const tasks = [fixtureTask('m1', columns[0], 0)];
  const reorders: string[][] = [];
  const deletes: { path: string; body: unknown }[] = [];

  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const path = url.pathname;
    if (method === 'GET' && path === '/api/states') {
      return route.fulfill({ json: liveStates });
    }
    if (method === 'GET' && path === '/api/assignees') {
      return route.fulfill({ json: [] });
    }
    if (method === 'GET' && path === '/api/tasks') {
      const archivedOnly = url.searchParams.get('archived') === 'true';
      return route.fulfill({ json: archivedOnly ? [] : tasks });
    }
    if (method === 'PATCH' && path === '/api/states/reorder') {
      const body = route.request().postDataJSON() as { stateIds: string[] };
      reorders.push(body.stateIds);
      const reordered: WorkflowState[] = [];
      for (const [index, id] of body.stateIds.entries()) {
        const state = liveStates.find(item => item.id === id);
        if (!state) throw new Error(`Unknown state ${id}`);
        reordered.push({ ...state, position: index });
      }
      liveStates = reordered;
      return route.fulfill({ json: liveStates });
    }
    if (method === 'DELETE' && path.startsWith('/api/states/')) {
      deletes.push({ path, body: route.request().postDataJSON() });
      const id = path.split('/')[3];
      liveStates = liveStates.filter(state => state.id !== id);
      return route.fulfill({ status: 204, body: '' });
    }
    return route.fulfill({
      status: 404,
      json: { message: 'Unknown test route' },
    });
  });

  await page.goto('/board');
  await expect(page.locator('.board')).toBeVisible();
  return { reorders, deletes };
}

/** Column ids in board order. */
async function columnOrder(page: Page): Promise<(string | null)[]> {
  return page
    .locator('.kanban-column')
    .evaluateAll(elements =>
      elements.map(element => element.getAttribute('data-state-id'))
    );
}

/** Column names in manager row order, read from the row name inputs. */
async function rowOrder(manager: Locator): Promise<(string | null)[]> {
  return manager.locator('.state-row').evaluateAll(rows =>
    rows.map(row => {
      const label =
        row.querySelector('input')?.getAttribute('aria-label') ?? '';
      return label.startsWith('Name for ')
        ? label.slice('Name for '.length)
        : null;
    })
  );
}

for (const viewport of [
  { width: 320, height: 568 },
  { width: 1024, height: 600 },
]) {
  test(`Move right and Move left send the swapped column order and the board follows at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const { reorders } = await workflowWorkspace(page);
    await page.getByRole('button', { name: 'Workflow' }).click();
    const manager = page.getByRole('dialog', { name: 'Manage workflow' });
    await expect(manager).toBeVisible();
    await expect(manager.locator('.state-row')).toHaveCount(3);

    // Both ends of the list cannot move past the board.
    await expect(
      manager.getByRole('button', { name: 'Move Backlog left' })
    ).toBeDisabled();
    await expect(
      manager.getByRole('button', { name: 'Move Done right' })
    ).toBeDisabled();
    await expect(
      manager.getByRole('button', { name: 'Move In progress left' })
    ).toBeEnabled();
    await expect(
      manager.getByRole('button', { name: 'Move In progress right' })
    ).toBeEnabled();

    await manager
      .getByRole('button', { name: 'Move In progress right' })
      .click();
    await expect
      .poll(() => reorders)
      .toEqual([['backlog', 'done', 'in-progress']]);
    await expect
      .poll(() => columnOrder(page))
      .toEqual(['backlog', 'done', 'in-progress']);
    await expect
      .poll(() => rowOrder(manager))
      .toEqual(['Backlog', 'Done', 'In progress']);

    await manager
      .getByRole('button', { name: 'Move In progress left' })
      .click();
    await expect
      .poll(() => reorders)
      .toEqual([
        ['backlog', 'done', 'in-progress'],
        ['backlog', 'in-progress', 'done'],
      ]);
    await expect
      .poll(() => columnOrder(page))
      .toEqual(['backlog', 'in-progress', 'done']);
    await expect
      .poll(() => rowOrder(manager))
      .toEqual(['Backlog', 'In progress', 'Done']);
  });

  test(`cancelling the destination choice sends no delete request at ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const { deletes } = await workflowWorkspace(page);
    await page.getByRole('button', { name: 'Workflow' }).click();
    const manager = page.getByRole('dialog', { name: 'Manage workflow' });
    await expect(manager).toBeVisible();

    await manager.getByRole('button', { name: 'Delete Backlog' }).click();
    const dialog = page.getByRole('alertdialog', {
      name: 'Choose task destination',
    });
    await expect(dialog).toBeVisible();
    await dialog
      .getByRole('combobox', { name: 'Destination state' })
      .selectOption('done');
    // Escape leaves the topmost dialog the keyboard way, and it must not
    // delete anything.
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    expect(deletes).toEqual([]);

    // The same dialog deletes when it is confirmed, so the empty list above is
    // about the cancelled path and not about a dialog that never worked.
    await manager.getByRole('button', { name: 'Delete Backlog' }).click();
    await expect(dialog).toBeVisible();
    await dialog
      .getByRole('combobox', { name: 'Destination state' })
      .selectOption('done');
    await dialog.getByRole('button', { name: 'Move tasks & delete' }).click();
    await expect(dialog).toBeHidden();
    await expect
      .poll(() => deletes)
      .toEqual([
        { path: '/api/states/backlog', body: { moveTasksToStateId: 'done' } },
      ]);
  });
}
