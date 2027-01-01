import { expect, test } from '@playwright/test';
import type { Assignee } from '../src/types';
import {
  boardGeometry,
  bounds,
  fixtureTask,
  pickUp,
  scrollGateTasks,
  states,
  workspace,
} from './fixtures';

const deviceViewports = [
  { name: 'small smartphone', width: 320, height: 568 },
  { name: 'modern smartphone', width: 390, height: 844 },
  { name: 'palmbook', width: 1024, height: 600 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'ultrabook', width: 1366, height: 768 },
  { name: 'desktop', width: 1920, height: 1080 },
] as const;

for (const device of deviceViewports) {
  test(`multi-device usability and accessibility checks on ${device.name} (${device.width}x${device.height})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: device.width, height: device.height });
    const lightAssignee: Assignee = {
      id: 'light',
      name: 'Sunny Yellow',
      avatarColor: '#facc15',
      createdAt: '2026-10-01T00:00:00Z',
      updatedAt: '2026-10-01T00:00:00Z',
    };
    const darkAssignee: Assignee = {
      id: 'dark',
      name: 'Deep Blue',
      avatarColor: '#1d4ed8',
      createdAt: '2026-10-01T00:00:00Z',
      updatedAt: '2026-10-01T00:00:00Z',
    };
    const taskWithLight = {
      ...fixtureTask('a', states[0], 0, 'With light avatar and due date.'),
      assigneeId: lightAssignee.id,
      assignee: lightAssignee,
      dueDate: '2026-12-31',
    };
    const taskWithDark = {
      ...fixtureTask('b', states[0], 1, 'With dark avatar.'),
      assigneeId: darkAssignee.id,
      assignee: darkAssignee,
    };
    await workspace(page, false, false, false, {
      customTasks: [taskWithLight, taskWithDark],
      assignees: [lightAssignee, darkAssignee],
    });

    // Header actions retain accessible names across all breakpoints.
    await expect(
      page.getByRole('button', { name: 'Assignees', exact: true })
    ).toBeVisible();
    const workflowButton = page.getByRole('button', {
      name: 'Workflow',
      exact: true,
    });
    await expect(workflowButton).toBeVisible();

    // Drag handle meets WCAG 2.5.8 minimum target size (24x24px).
    const handleBox = await bounds(
      page.locator('[data-task-id="a"] .drag-handle')
    );
    expect(handleBox.width).toBeGreaterThanOrEqual(24);
    expect(handleBox.height).toBeGreaterThanOrEqual(24);
    const titleBox = await bounds(
      page.locator('[data-task-id="a"] .card-title')
    );
    expect(titleBox.width).toBeGreaterThanOrEqual(24);
    expect(titleBox.height).toBeGreaterThanOrEqual(24);

    // Columns stretch to matching full height.
    const todoBox = await bounds(page.locator('[data-state-id="todo"]'));
    const doneBox = await bounds(page.locator('[data-state-id="done"]'));
    expect(Math.abs(todoBox.height - doneBox.height)).toBeLessThanOrEqual(2);

    // Board typography stays readable even when space is tight.
    const fontSizes = await page.evaluate(() => {
      const read = (selector: string) =>
        parseFloat(
          getComputedStyle(document.querySelector(selector)!).fontSize
        );
      return {
        heading: read('.column-header h2'),
        title: read('[data-task-id="a"] .card-title'),
        description: read('[data-task-id="a"] .description-preview'),
        priority: read('[data-task-id="a"] .priority'),
        avatar: read('[data-task-id="a"] .avatar'),
        dueDate: read('[data-task-id="a"] .due-date'),
        assigneeSelect: read('[data-task-id="a"] .quick-assignee select'),
      };
    });
    expect(fontSizes.heading).toBeGreaterThanOrEqual(14);
    expect(fontSizes.title).toBeGreaterThanOrEqual(14);
    expect(fontSizes.description).toBeGreaterThanOrEqual(13);
    expect(fontSizes.priority).toBeGreaterThanOrEqual(12);
    expect(fontSizes.avatar).toBeGreaterThanOrEqual(11);
    expect(fontSizes.dueDate).toBeGreaterThanOrEqual(13);
    expect(fontSizes.assigneeSelect).toBeGreaterThanOrEqual(13);

    // Avatar text adapts to background luminance.
    await expect(page.locator('[data-task-id="a"] .avatar')).toHaveCSS(
      'color',
      'rgb(17, 24, 39)'
    );
    await expect(page.locator('[data-task-id="b"] .avatar')).toHaveCSS(
      'color',
      'rgb(255, 255, 255)'
    );

    // Workflow modal fits within viewport and .state-row does not crush or overflow.
    await workflowButton.click();
    const modal = page.locator('.modal');
    await expect(modal).toBeVisible();
    const modalBox = (await modal.boundingBox())!;
    expect(modalBox.height).toBeLessThanOrEqual(device.height);

    const stateRowMetrics = await page.evaluate(() => {
      const modalEl = document.querySelector<HTMLElement>('.modal')!;
      const modalRight = modalEl.getBoundingClientRect().right;
      const row = document.querySelector<HTMLElement>('.state-row')!;
      const saveBtn = row.querySelector<HTMLElement>('.button.small')!;
      return {
        rowRight: row.getBoundingClientRect().right,
        modalRight,
        saveWidth: saveBtn.getBoundingClientRect().width,
        rowScrollOverflow: row.scrollWidth - row.clientWidth,
      };
    });
    expect(stateRowMetrics.saveWidth).toBeGreaterThanOrEqual(40);
    expect(stateRowMetrics.rowScrollOverflow).toBeLessThanOrEqual(1);
    expect(stateRowMetrics.rowRight).toBeLessThanOrEqual(
      stateRowMetrics.modalRight + 1
    );
  });
}

test('BL-54 aligns titles, descriptions and metadata beside different priorities', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const person: Assignee = {
    id: 'long',
    name: 'LongName'.repeat(8),
    avatarColor: '#1d4ed8',
    createdAt: states[0].createdAt,
    updatedAt: states[0].updatedAt,
  };
  await workspace(page, false, false, false, {
    assignees: [person],
    customTasks: [
      { ...fixtureTask('a', states[0], 0, 'Short task'), priority: 'LOW' },
      {
        ...fixtureTask('b', states[0], 1, 'Description'.repeat(20)),
        title: 'Unbroken'.repeat(20),
        priority: 'CRITICAL',
        assigneeId: person.id,
        assignee: person,
        dueDate: '2030-12-31',
      },
    ],
  });
  const firstTitle = page.locator('[data-task-id="a"] .card-title');
  const inset = (await bounds(firstTitle)).x;
  for (const id of ['a', 'b']) {
    const card = page.locator(`[data-task-id="${id}"]`);
    const title = await bounds(card.locator('.card-title'));
    const badge = await bounds(card.locator('.priority'));
    const description = await bounds(card.locator('.description-preview'));
    const meta = await bounds(card.locator('.card-meta'));
    expect(title.x).toBe(inset);
    expect(title.x).toBe(description.x);
    expect(title.x).toBe(meta.x);
    expect(title.x + title.width).toBeLessThanOrEqual(badge.x);
    expect(badge.x + badge.width).toBeCloseTo(meta.x + meta.width, 0);
    expect(await card.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  }
  await pickUp(page);
  const preview = page.locator('.drag-overlay-card');
  const title = await bounds(preview.locator('.card-title'));
  const badge = await bounds(preview.locator('.priority'));
  expect(title.x + title.width).toBeLessThanOrEqual(badge.x);
  await page.keyboard.press('Escape');
  await page.mouse.up();
});

test('BL-54 shares desktop space and keeps crowded columns scrollable inside the board', async ({
  page,
}) => {
  await workspace(page, false, false, false, {
    columns: [
      ...states,
      { ...states[0], id: 'extra', name: 'LongState'.repeat(6), position: 3 },
    ],
  });
  const board = page.locator('.board');
  const lanes = board.locator('.kanban-column');
  await expect(lanes).toHaveCount(4);
  for (const width of [1440, 1280, 1920, 1024, 320]) {
    await page.setViewportSize({ width, height: 600 });
    const widths = await lanes.evaluateAll(elements =>
      elements.map(el => el.getBoundingClientRect().width)
    );
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThan(1);
    expect(widths[0]).toBeGreaterThanOrEqual(285);
    expect(widths[0]).toBeLessThanOrEqual(400);
    const overflow = await board.evaluate(
      el => el.scrollWidth - el.clientWidth
    );
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(width);
    if (width >= 1280) {
      expect(overflow).toBe(0);
      if (width <= 1440) {
        const first = await bounds(lanes.first());
        const last = await bounds(lanes.last());
        expect(width - last.x - last.width).toBeCloseTo(first.x, 0);
      }
    } else {
      expect(overflow).toBeGreaterThan(0);
      // On phones the lane can extend below the fold. Check its full width.
      const first = await bounds(lanes.first());
      expect(first.x).toBeGreaterThanOrEqual(0);
      expect(first.x + first.width).toBeLessThanOrEqual(width);
      await board.evaluate(el => {
        el.scrollLeft = el.scrollWidth;
      });
      const last = await bounds(lanes.last());
      expect(last.x).toBeGreaterThanOrEqual(0);
      expect(last.x + last.width).toBeLessThanOrEqual(width);
      await board.evaluate(el => {
        el.scrollLeft = 0;
      });
    }
  }
});

// ---------------------------------------------------------------------------
// BL-41 · viewport-locked column scroll gates. The 1024x600 palmbook is the
// size where the BL-40 page-level scroll posture left no drop lane fully on
// screen; these gates measure the locked shell at that size and re-check touch
// on a phone (page scroll retained) and a tablet (locked shell).
// ---------------------------------------------------------------------------

test('BL-41 sticky header and isolated column scroll on the 1024x600 palmbook', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 600 });
  await workspace(page, false, false, false, {
    customTasks: scrollGateTasks(),
  });
  const before = await boardGeometry(page);
  // The board is bounded by the viewport instead of extending the document.
  expect(before.documentScrollsVertically).toBe(false);
  expect(before.scrollY).toBe(0);
  expect(before.board.overflowX).toBe('scroll');
  expect(before.columns[0].listScrollHeight).toBeGreaterThan(
    before.columns[0].listClientHeight + 100
  );

  // A wheel gesture over the tall column scrolls that column only.
  const todoList = page.locator('[data-state-id="todo"] .task-list');
  const listBox = (await todoList.boundingBox())!;
  await page.mouse.move(listBox.x + listBox.width / 2, listBox.y + 60);
  await page.mouse.wheel(0, 240);
  await expect
    .poll(() => todoList.evaluate(element => element.scrollTop))
    .toBeGreaterThan(50);

  await todoList.evaluate(element => {
    element.scrollTop = 300;
  });
  await page.evaluate(() => new Promise(requestAnimationFrame));
  const after = await boardGeometry(page);
  expect(after.columns[0].listScrollTop).toBe(300);
  expect(
    after.columns.slice(1).every(column => column.listScrollTop === 0)
  ).toBe(true);
  // Column headers keep their offset inside the column and their viewport
  // position while the list below them scrolls.
  for (const [index, column] of after.columns.entries()) {
    expect(column.headerOffset).toBe(before.columns[index].headerOffset);
    expect(column.header.top).toBe(before.columns[index].header.top);
    expect(column.header.bottom).toBe(before.columns[index].header.bottom);
  }
  // The document itself never scrolled.
  expect(after.scrollY).toBe(0);
  expect(after.documentScrollsVertically).toBe(false);
  expect(after.board.scrollTop).toBe(0);
});

test('BL-41 every palmbook drop lane stays inside the viewport beside a tall column', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 600 });
  const { moves } = await workspace(page, false, false, false, {
    customTasks: scrollGateTasks(),
  });
  const geometry = await boardGeometry(page);
  expect(geometry.documentScrollsVertically).toBe(false);
  expect(geometry.board.overflowX).toBe('scroll');
  for (const column of geometry.columns) {
    expect(column.header.top).toBeGreaterThanOrEqual(0);
    expect(column.list.top).toBeGreaterThanOrEqual(0);
    expect(column.list.bottom).toBeLessThanOrEqual(
      geometry.viewport.height + 1
    );
    // BL-40 drop-lane minimum stays available under the locked shell.
    expect(column.list.height).toBeGreaterThanOrEqual(95);
  }
  // BL-40 property: columns still stretch to matching full height.
  const heights = geometry.columns.map(column => column.column.height);
  expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(2);

  // The empty column beside the tall one is fully on screen and still drops.
  await pickUp(page, 't1');
  const done = (await page.locator('[data-state-id="done"]').boundingBox())!;
  await page.mouse.move(done.x + done.width / 2, done.y + done.height / 2, {
    steps: 14,
  });
  await expect(
    page.locator('[data-state-id="done"] [data-task-id="t1"]')
  ).toHaveClass(/drag-placeholder/);
  await expect(page.locator('[data-state-id="done"]')).toHaveClass(
    /column-over/
  );
  const dragging = await boardGeometry(page);
  const doneColumn = dragging.columns.find(
    column => column.stateId === 'done'
  )!;
  expect(doneColumn.list.bottom).toBeLessThanOrEqual(
    dragging.viewport.height + 1
  );
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('.drag-overlay-card')).toHaveCount(0);
  expect(moves).toEqual([]);
});

for (const viewport of [
  { name: 'phone', width: 390, height: 844, lockedShell: false },
  { name: 'tablet', width: 768, height: 1024, lockedShell: true },
] as const)
  test(`BL-41 touch gate on the ${viewport.width}x${viewport.height} ${viewport.name}`, async ({
    browser,
  }) => {
    const context = await browser.newContext({
      hasTouch: true,
      viewport: { width: viewport.width, height: viewport.height },
    });
    try {
      const page = await context.newPage();
      const { moves } = await workspace(page, false, false, false, {
        customTasks: scrollGateTasks(),
      });
      const cdp = await context.newCDPSession(page);
      const todoList = page.locator('[data-state-id="todo"] .task-list');
      const listBox = (await todoList.boundingBox())!;
      const panStart = {
        x: Math.round(listBox.x + listBox.width / 2),
        y: Math.round(Math.min(listBox.y + 60, viewport.height - 80)),
      };
      const windowScrollBefore = await page.evaluate(() => window.scrollY);
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [panStart],
      });
      for (let step = 1; step <= 10; step++) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: panStart.x, y: panStart.y - step * 20 }],
        });
      }
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
      });
      await expect(page.locator('.drag-overlay-card')).toHaveCount(0);
      if (viewport.lockedShell) {
        // Locked shell: the pan is absorbed by the column, not the document.
        await expect
          .poll(() => todoList.evaluate(element => element.scrollTop))
          .toBeGreaterThan(50);
        expect(await page.evaluate(() => window.scrollY)).toBe(0);
      } else {
        // Phone posture keeps the BL-40 page-level scroll.
        await expect
          .poll(() => page.evaluate(() => window.scrollY))
          .toBeGreaterThan(windowScrollBefore + 50);
      }
      expect(moves).toEqual([]);

      const handle = page.getByRole('button', {
        name: 'Drag Task T1',
        exact: true,
      });
      // Momentum can outlive touchEnd. Reveal the handle inside a scrolling
      // lane or reset the phone page so the sticky header cannot cover it.
      if (viewport.lockedShell) await handle.scrollIntoViewIfNeeded();
      else await page.evaluate(() => window.scrollTo(0, 0));
      await handle.tap({ trial: true });
      const handleBox = (await handle.boundingBox())!;
      const start = {
        x: Math.round(handleBox.x + handleBox.width / 2),
        y: Math.round(handleBox.y + handleBox.height / 2),
      };
      const doing = (await page
        .locator('[data-state-id="doing"] .task-list')
        .boundingBox())!;
      const end = {
        x: Math.round(Math.min(doing.x + doing.width / 2, viewport.width - 40)),
        y: Math.round(doing.y + 60),
      };
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [start],
      });
      // TouchSensor requires holding for 180ms before moving to distinguish
      // drags from scrolling.
      await page.waitForTimeout(220);
      for (let step = 1; step <= 16; step++) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [
            {
              x: Math.round(start.x + ((end.x - start.x) * step) / 16),
              y: Math.round(start.y + ((end.y - start.y) * step) / 16),
            },
          ],
        });
      }
      await expect(
        page.locator('[data-state-id="doing"] [data-task-id="t1"]')
      ).toHaveClass(/drag-placeholder/);
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
      });
      await expect(page.locator('.drag-overlay-card')).toHaveCount(0);
      await expect
        .poll(() => moves)
        .toEqual([{ id: 't1', stateId: 'doing', targetIndex: 0 }]);
    } finally {
      await context.close();
    }
  });
