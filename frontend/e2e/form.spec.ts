import { expect, test } from '@playwright/test';
import type { Assignee, Task, WorkflowState } from '../src/types';
import { fixtureTask, states } from './fixtures';

test('TaskForm sends only dirty fields and recovers non-destructively from a 409 version conflict (BL-36)', async ({
  page,
}) => {
  const initialTask = fixtureTask('a', states[0], 0, 'Original description');
  let serverTask: Task = { ...initialTask };
  const patchRequests: Record<string, unknown>[] = [];
  let simulateConflict = true;

  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (url.pathname === '/api/states') return route.fulfill({ json: states });
    if (url.pathname === '/api/assignees') return route.fulfill({ json: [] });
    if (url.pathname === '/api/tasks' && method === 'GET')
      return route.fulfill({ json: [serverTask] });
    if (url.pathname === `/api/tasks/${serverTask.id}` && method === 'PATCH') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      patchRequests.push(body);
      if (simulateConflict) {
        simulateConflict = false;
        serverTask = {
          ...serverTask,
          title: 'Teammate renamed title',
          priority: 'CRITICAL',
          version: 2,
        };
        return route.fulfill({
          status: 409,
          json: {
            statusCode: 409,
            error: 'Conflict',
            message:
              'This task was updated by another session. Review the latest changes before saving.',
            currentTask: serverTask,
          },
        });
      }
      serverTask = {
        ...serverTask,
        ...(typeof body.title === 'string' ? { title: body.title } : {}),
        ...(typeof body.description === 'string'
          ? { description: body.description }
          : {}),
        version: serverTask.version + 1,
      };
      return route.fulfill({ json: serverTask });
    }
    return route.fulfill({
      status: 404,
      json: { message: 'Unknown test route' },
    });
  });

  await page.goto('/board');
  await page.getByRole('button', { name: 'Task A', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();

  await dialog.getByLabel('Description').fill('My local draft description');
  await dialog.getByRole('button', { name: 'Save changes' }).click();

  // First PATCH contains only dirty field + expectedVersion: 1
  await expect(dialog.locator('.conflict-banner')).toBeVisible();
  expect(patchRequests).toEqual([
    { description: 'My local draft description', expectedVersion: 1 },
  ]);

  // Conflict banner lists server updates while preserving local draft
  await expect(dialog.locator('.conflict-banner')).toContainText(
    'Teammate renamed title'
  );
  await expect(dialog.getByLabel('Description')).toHaveValue(
    'My local draft description'
  );
  await expect(
    dialog.getByRole('button', { name: 'Save changes' })
  ).toBeDisabled();

  // Keep my edits merges server title/priority and advances expectedVersion to 2
  await dialog.getByRole('button', { name: 'Keep my edits' }).click();
  await expect(dialog.locator('.conflict-banner')).toBeHidden();
  await expect(dialog.getByLabel(/Title/)).toHaveValue(
    'Teammate renamed title'
  );
  await expect(dialog.getByLabel('Description')).toHaveValue(
    'My local draft description'
  );

  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).toBeHidden();
  expect(patchRequests).toEqual([
    { description: 'My local draft description', expectedVersion: 1 },
    { description: 'My local draft description', expectedVersion: 2 },
  ]);
  await expect(
    page.getByRole('button', { name: 'Teammate renamed title', exact: true })
  ).toBeVisible();
});

test('409 conflict focuses and scrolls recovery controls into view on 320x568 phone and syncs new state/assignee catalogs (BL-36)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  const initialTask = fixtureTask('a', states[0], 0, 'Original description');
  let serverTask: Task = { ...initialTask };
  let serverStates = [...states];
  let serverAssignees: Assignee[] = [];
  let statesFetchCount = 0;
  let assigneesFetchCount = 0;

  const newState: WorkflowState = {
    id: 'review',
    name: 'Review',
    position: 3,
    color: '#7c3aed',
    isCompletionState: false,
    createdAt: '2026-10-01T00:00:00Z',
    updatedAt: '2026-10-01T00:00:00Z',
  };
  const newAssignee: Assignee = {
    id: 'cara',
    name: 'Cara',
    avatarColor: '#db2777',
    createdAt: '2026-10-01T00:00:00Z',
    updatedAt: '2026-10-01T00:00:00Z',
  };

  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (url.pathname === '/api/states') {
      statesFetchCount += 1;
      return route.fulfill({ json: serverStates });
    }
    if (url.pathname === '/api/assignees') {
      assigneesFetchCount += 1;
      return route.fulfill({ json: serverAssignees });
    }
    if (url.pathname === '/api/tasks' && method === 'GET')
      return route.fulfill({ json: [serverTask] });
    if (url.pathname === `/api/tasks/${serverTask.id}` && method === 'PATCH') {
      serverStates = [...states, newState];
      serverAssignees = [newAssignee];
      serverTask = {
        ...serverTask,
        stateId: newState.id,
        state: newState,
        assigneeId: newAssignee.id,
        assignee: newAssignee,
        version: 2,
      };
      return route.fulfill({
        status: 409,
        json: {
          statusCode: 409,
          error: 'Conflict',
          message: 'This task was updated by another session.',
          currentTask: serverTask,
        },
      });
    }
    return route.fulfill({
      status: 404,
      json: { message: 'Unknown test route' },
    });
  });

  await page.goto('/board');
  await page.getByRole('button', { name: 'Task A', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();

  await dialog.getByLabel('Description').fill('Mobile draft edit');
  const saveButton = dialog.getByRole('button', { name: 'Save changes' });
  await saveButton.scrollIntoViewIfNeeded();
  await saveButton.click();

  const banner = dialog.locator('.conflict-banner');
  await expect(banner).toBeVisible();

  // Focus moved to the conflict banner (not document.body) and recovery buttons are visible inside 320x568 viewport
  await expect(banner).toBeFocused();
  const keepBtn = dialog.getByRole('button', { name: 'Keep my edits' });
  const loadBtn = dialog.getByRole('button', { name: 'Load latest version' });
  const keepBox = (await keepBtn.boundingBox())!;
  const loadBox = (await loadBtn.boundingBox())!;
  expect(keepBox.y).toBeGreaterThanOrEqual(0);
  expect(keepBox.y + keepBox.height).toBeLessThanOrEqual(568);
  expect(loadBox.y).toBeGreaterThanOrEqual(0);
  expect(loadBox.y + loadBox.height).toBeLessThanOrEqual(568);

  // Rebasing displays the newly created workflow state and assignee and refreshes both catalogs
  await keepBtn.click();
  await expect(dialog.getByLabel(/Workflow state/)).toHaveValue(newState.id);
  await expect(dialog.getByLabel('Assignee')).toHaveValue(newAssignee.id);
  await expect
    .poll(() => ({ statesFetchCount, assigneesFetchCount }))
    .toEqual({
      statesFetchCount: expect.any(Number),
      assigneesFetchCount: expect.any(Number),
    });
  expect(statesFetchCount).toBeGreaterThanOrEqual(2);
  expect(assigneesFetchCount).toBeGreaterThanOrEqual(2);
});
