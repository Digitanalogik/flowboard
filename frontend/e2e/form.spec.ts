import { expect, test } from '@playwright/test';
import type { Assignee, Task, WorkflowState } from '../src/types';
import { bounds, fixtureTask, states, workspace } from './fixtures';

/** WCAG contrast ratio of a computed colour pair such as `rgb(220, 38, 38)`. */
function contrastRatio(foreground: string, background: string): number {
  const channels = (value: string) => {
    const parsed = (value.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
    const [red, green, blue] = parsed;
    if (red === undefined || green === undefined || blue === undefined) {
      throw new Error(`Unexpected colour: ${value}`);
    }
    return [red, green, blue] as const;
  };
  const luminance = (value: string) => {
    const linear = (channel: number) => {
      const srgb = channel / 255;
      return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    };
    const [red, green, blue] = channels(value);
    return (
      0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
    );
  };
  const [high, low] = [luminance(foreground), luminance(background)].sort(
    (left, right) => right - left
  );
  return (high + 0.05) / (low + 0.05);
}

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

// BL-57: the task form is the most used form, so its fields read at 16 px on a
// phone, its labels stay small, and its actions are ranked. Only HTTP is
// stubbed in this file; fonts and layout are Chromium's.
for (const viewport of [
  { width: 390, height: 844, fieldSize: 16 },
  { width: 1366, height: 768, fieldSize: 14 },
]) {
  test(`task form fields compute to ${viewport.fieldSize} px at ${viewport.width}x${viewport.height} and labels stay small (BL-57)`, async ({
    page,
  }) => {
    await page.setViewportSize({
      width: viewport.width,
      height: viewport.height,
    });
    await workspace(page);
    await page.getByRole('button', { name: 'Task A', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit task' });
    await expect(dialog).toBeVisible();

    const metrics = await dialog.evaluate(element => {
      const sizeOf = (node: Element) =>
        parseFloat(getComputedStyle(node).fontSize);
      return {
        fieldSizes: Array.from(
          element.querySelectorAll('input, select, textarea')
        ).map(sizeOf),
        labelSizes: Array.from(element.querySelectorAll('label')).map(sizeOf),
      };
    });

    expect(metrics.fieldSizes).toHaveLength(6);
    for (const size of metrics.fieldSizes) {
      expect(size).toBe(viewport.fieldSize);
    }
    expect(metrics.labelSizes).toHaveLength(6);
    for (const size of metrics.labelSizes) {
      expect(size).toBeGreaterThanOrEqual(12);
      expect(size).toBeLessThanOrEqual(13);
    }
  });
}

test('required marks stay on the label line and both form columns share a top edge at 1366x768 (BL-57)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await workspace(page);
  await page.getByRole('button', { name: 'Task A', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit task' });
  await expect(dialog).toBeVisible();

  const rows = await dialog.evaluate(element => {
    const rect = (node: Element) => {
      const box = node.getBoundingClientRect();
      return {
        top: +box.top.toFixed(1),
        bottom: +box.bottom.toFixed(1),
        height: +box.height.toFixed(1),
      };
    };
    const read = (caption: string) => {
      const label = Array.from(element.querySelectorAll('label')).find(node =>
        (node.textContent ?? '').trim().startsWith(caption)
      );
      if (!label) return null;
      const captionLine = label.querySelector('.field-label');
      const field = label.querySelector('input, select, textarea');
      if (!captionLine || !field) return null;
      const mark = captionLine.querySelector('[aria-hidden="true"]');
      return {
        caption: rect(captionLine),
        mark: mark ? rect(mark) : null,
        field: rect(field),
      };
    };
    return {
      title: read('Title'),
      state: read('Workflow state'),
      assignee: read('Assignee'),
      priority: read('Priority'),
      dueDate: read('Due date'),
    };
  });

  // The asterisk sits on the caption line instead of on a line of its own.
  const title = rows.title;
  const titleMark = title?.mark ?? null;
  expect(title).not.toBeNull();
  expect(titleMark).not.toBeNull();
  if (!title || !titleMark) return;
  expect(title.caption.height).toBeLessThanOrEqual(20);
  expect(titleMark.top).toBeGreaterThanOrEqual(title.caption.top);
  expect(titleMark.bottom).toBeLessThanOrEqual(title.caption.bottom);

  // Row one: workflow state beside assignee. Row two: priority beside due date.
  const { state, assignee, priority, dueDate } = rows;
  for (const row of [state, assignee, priority, dueDate]) {
    expect(row).not.toBeNull();
  }
  if (!state || !assignee || !priority || !dueDate) return;
  expect(
    Math.abs(state.caption.height - assignee.caption.height)
  ).toBeLessThanOrEqual(1);
  expect(Math.abs(state.field.top - assignee.field.top)).toBeLessThanOrEqual(1);
  expect(Math.abs(priority.field.top - dueDate.field.top)).toBeLessThanOrEqual(
    1
  );

  // The field is still announced as required, and the visible mark stays out of
  // its accessible name.
  await expect(dialog.getByRole('textbox', { name: 'Title' })).toHaveAttribute(
    'required',
    ''
  );
  await expect(dialog.getByLabel(/Workflow state/)).toHaveAttribute(
    'required',
    ''
  );
  await expect(dialog.getByLabel(/Priority/)).toHaveAttribute('required', '');
});

test('opening an existing task on a touch device keeps focus in the dialog without focusing the title (BL-57)', async ({
  browser,
}) => {
  const context = await browser.newContext({
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  });
  try {
    const page = await context.newPage();
    await workspace(page);
    await page.getByRole('button', { name: 'Task A', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Edit task' });
    await expect(dialog).toBeVisible();

    // No on-screen keyboard: the title does not take focus...
    await expect(dialog.getByLabel(/Title/)).not.toBeFocused();
    // ...but focus lands inside the dialog, so Tab stays trapped there.
    expect(
      await dialog.evaluate(node => node.contains(document.activeElement))
    ).toBe(true);
    await page.keyboard.press('Tab');
    expect(
      await dialog.evaluate(node => node.contains(document.activeElement))
    ).toBe(true);

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    // A new task is opened in order to type, so the title still takes focus.
    await page.getByRole('button', { name: 'Add task', exact: true }).click();
    const create = page.getByRole('dialog', { name: 'Create task' });
    await expect(create).toBeVisible();
    await expect(create.getByLabel(/Title/)).toBeFocused();
  } finally {
    await context.close();
  }
});

test('permanent delete is a quieter text control and the confirmations are unchanged (BL-57)', async ({
  page,
}) => {
  await workspace(page);
  await page.getByRole('button', { name: 'Task A', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit task' });
  const archiveButton = dialog.getByRole('button', {
    name: 'Archive',
    exact: true,
  });
  const deleteButton = dialog.getByRole('button', {
    name: 'Delete permanently',
  });
  await expect(deleteButton).toBeVisible();

  // Permanent delete gave up its solid red fill for a text-style button, while
  // archive keeps its own button surface.
  await expect(deleteButton).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(deleteButton).toHaveCSS('text-decoration-line', 'underline');
  await expect(archiveButton).not.toHaveCSS(
    'background-color',
    'rgba(0, 0, 0, 0)'
  );
  const deleteBox = await bounds(deleteButton);
  expect(deleteBox.width).toBeGreaterThanOrEqual(24);
  expect(deleteBox.height).toBeGreaterThanOrEqual(24);

  // Hover keeps the label readable: --danger on --danger-soft alone is 4.40:1
  // in the light theme, so the text deepens while the tint appears.
  await deleteButton.hover();
  const hoverColors = await deleteButton.evaluate(node => {
    const style = getComputedStyle(node);
    return { color: style.color, background: style.backgroundColor };
  });
  expect(
    contrastRatio(hoverColors.color, hoverColors.background)
  ).toBeGreaterThanOrEqual(4.5);

  await archiveButton.click();
  const archiveConfirm = page.getByRole('alertdialog', {
    name: 'Archive task',
  });
  await expect(archiveConfirm).toBeVisible();
  await expect(archiveConfirm).toContainText(
    'Archive this task? You can restore it later.'
  );
  await archiveConfirm.getByRole('button', { name: 'Cancel' }).click();
  await expect(archiveConfirm).toBeHidden();

  await deleteButton.click();
  const deleteConfirm = page.getByRole('alertdialog', {
    name: 'Delete task permanently',
  });
  await expect(deleteConfirm).toBeVisible();
  await expect(deleteConfirm).toContainText(
    'Permanently delete this task? This cannot be undone.'
  );
  await expect(
    deleteConfirm.getByRole('button', { name: 'Delete permanently' })
  ).toBeVisible();
  await expect(
    deleteConfirm.getByRole('button', { name: 'Cancel' })
  ).toBeVisible();
});
