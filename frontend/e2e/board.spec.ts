import { expect, test } from '@playwright/test';
import type { Assignee } from '../src/types';
import {
  boardGeometry,
  bounds,
  dragPlaceholderReport,
  fixtureTask,
  hoverBeforeC,
  pickUp,
  scrollGateTasks,
  states,
  workspace,
} from './fixtures';

// A phone held upright has no dragging (see phone.spec.ts). These two keep the
// narrow cases: columns that do not fit side by side, and a page that scrolls.
const narrowWindow = { width: 700, height: 900 };
const smallLandscapePhone = { width: 568, height: 320 };

test('pointer tracks across columns; release keeps the displayed slot through a delayed save and reload', async ({
  page,
}) => {
  const { moves, release } = await workspace(page, true);
  await pickUp(page);
  const before = (await page.locator('.task-drag-overlay').boundingBox())!;
  const point = await hoverBeforeC(page);
  const after = (await page.locator('.task-drag-overlay').boundingBox())!;
  expect(after.x).toBeGreaterThan(before.x + 200);
  const offset = { x: point.x - after.x, y: point.y - after.y };
  await page.mouse.move(point.x + 15, point.y + 10, { steps: 3 });
  const following = (await page.locator('.task-drag-overlay').boundingBox())!;
  expect(Math.abs(point.x + 15 - following.x - offset.x)).toBeLessThan(2);
  expect(Math.abs(point.y + 10 - following.y - offset.y)).toBeLessThan(2);
  const boardYBeforeRelease = (await page.locator('.board').boundingBox())!.y;
  await page.mouse.up();
  // Sample every animation frame immediately after release, while HTTP is held.
  const frames = await page.evaluate(async () => {
    const columnGeometry = () =>
      Array.from(document.querySelectorAll<HTMLElement>('.kanban-column')).map(
        column => {
          const rect = column.getBoundingClientRect();
          return {
            id: column.dataset.stateId,
            x: rect.x,
            y: rect.y,
            transform: getComputedStyle(column).transform,
          };
        }
      );
    const samples: {
      state: string | null;
      overlays: number;
      boardY: number | null;
      targetHighlighted: boolean;
      columns: ReturnType<typeof columnGeometry>;
    }[] = [];
    for (let i = 0; i < 20; i++) {
      await new Promise(requestAnimationFrame);
      samples.push({
        state:
          document
            .querySelector('[data-task-id="a"]')
            ?.closest('[data-state-id]')
            ?.getAttribute('data-state-id') ?? null,
        overlays: document.querySelectorAll('.drag-overlay-card').length,
        boardY:
          document.querySelector<HTMLElement>('.board')?.getBoundingClientRect()
            .y ?? null,
        targetHighlighted:
          document
            .querySelector('[data-state-id="doing"]')
            ?.classList.contains('column-over') ?? false,
        columns: columnGeometry(),
      });
    }
    return samples;
  });
  expect(
    frames.every(frame => frame.state === 'doing' && frame.overlays === 0)
  ).toBe(true);
  expect(frames.every(frame => frame.targetHighlighted)).toBe(true);
  expect(frames.every(frame => frame.boardY === boardYBeforeRelease)).toBe(
    true
  );
  const initialColumns = frames[0].columns;
  expect(
    frames.every(frame =>
      frame.columns.every(
        (column, index) =>
          column.x === initialColumns[index].x &&
          column.y === initialColumns[index].y &&
          column.transform === 'none'
      )
    )
  ).toBe(true);
  expect(moves).toEqual([{ id: 'a', stateId: 'doing', targetIndex: 0 }]);
  await expect(page.locator('[data-task-id="a"]')).not.toHaveClass(
    /drag-placeholder/
  );
  release();
  await expect(page.getByText('Saving task position…')).toHaveCount(0);
  await page.reload();
  await expect(
    page.locator('[data-state-id="doing"] .task-card').first()
  ).toHaveAttribute('data-task-id', 'a');
});

test('outside release and Escape cancel without saving', async ({ page }) => {
  const { moves } = await workspace(page);
  await pickUp(page);
  await hoverBeforeC(page);
  await page.mouse.move(1200, 40, { steps: 12 });
  await page.mouse.up();
  await expect(
    page.locator('[data-state-id="todo"] [data-task-id="a"]')
  ).toBeVisible();
  await pickUp(page);
  await hoverBeforeC(page);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(
    page.locator('[data-state-id="todo"] [data-task-id="a"]')
  ).toBeVisible();
  await expect(page.locator('.drag-overlay-card')).toHaveCount(0);
  expect(moves).toEqual([]);
});

test('keyboard moves between cards and into an empty column, restoring handle focus', async ({
  page,
}) => {
  const { moves } = await workspace(page);
  const handle = page.getByRole('button', { name: 'Drag Task A', exact: true });
  await handle.focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowRight');
  await expect(
    page.locator('[data-state-id="doing"] [data-task-id="a"]')
  ).toHaveClass(/drag-placeholder/);
  await expect(handle).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(
    page.locator('[data-state-id="doing"] .task-card').nth(1)
  ).toHaveAttribute('data-task-id', 'a');
  await expect(handle).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(
    page.locator('[data-state-id="done"] [data-task-id="a"]')
  ).toHaveClass(/drag-placeholder/);
  await expect(handle).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.drag-overlay-card')).toHaveCount(0);
  await expect(handle).toBeFocused();
  await expect
    .poll(() => moves)
    .toEqual([{ id: 'a', stateId: 'done', targetIndex: 0 }]);
});

test('keyboard Escape cancels a cross-column move and keeps handle focus in view', async ({
  page,
}) => {
  await page.setViewportSize(narrowWindow);
  const { moves } = await workspace(page);
  const handle = page.getByRole('button', { name: 'Drag Task A', exact: true });
  await handle.focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowRight');
  await expect(
    page.locator('[data-state-id="doing"] [data-task-id="a"]')
  ).toHaveClass(/drag-placeholder/);
  await expect(handle).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(
    page.locator('[data-state-id="todo"] [data-task-id="a"]')
  ).toBeVisible();
  await expect(page.locator('.drag-overlay-card')).toHaveCount(0);
  await expect(handle).toBeFocused();
  await expect(handle).toBeInViewport();
  expect(moves).toEqual([]);
});

test('keyboard Tab completes a drag and persists the target slot', async ({
  page,
}) => {
  const { moves } = await workspace(page);
  const handle = page.getByRole('button', { name: 'Drag Task A', exact: true });
  await handle.focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Tab');
  await expect(page.locator('.drag-overlay-card')).toHaveCount(0);
  await expect(handle).toBeFocused();
  await expect(
    page.locator('[data-state-id="doing"] .task-card').first()
  ).toHaveAttribute('data-task-id', 'a');
  await expect
    .poll(() => moves)
    .toEqual([{ id: 'a', stateId: 'doing', targetIndex: 0 }]);
});

for (const viewport of [smallLandscapePhone, narrowWindow])
  test(`keyboard single ArrowRight inserts at index 0 on ${viewport.width}x${viewport.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const { moves } = await workspace(page);
    const handle = page.getByRole('button', {
      name: 'Drag Task A',
      exact: true,
    });
    await handle.focus();
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowRight');
    await expect(
      page.locator('[data-state-id="doing"] .task-card').first()
    ).toHaveAttribute('data-task-id', 'a');
    await page.keyboard.press('Enter');
    await expect(handle).toBeFocused();
    await expect
      .poll(() => moves)
      .toEqual([{ id: 'a', stateId: 'doing', targetIndex: 0 }]);
  });

for (const viewport of [{ width: 1280, height: 900 }, narrowWindow])
  test(`keyboard rapid consecutive ArrowRight reaches Done without intermediate waits (${viewport.width}x${viewport.height})`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const { moves } = await workspace(page);
    const handle = page.getByRole('button', {
      name: 'Drag Task A',
      exact: true,
    });
    await handle.focus();
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(page.locator('.drag-overlay-card')).toHaveCount(0);
    await expect(
      page.locator('[data-state-id="done"] [data-task-id="a"]')
    ).toBeVisible();
    await expect(handle).toBeFocused();
    await expect
      .poll(() => moves)
      .toEqual([{ id: 'a', stateId: 'done', targetIndex: 0 }]);
  });

test('failed save restores the source and allows another drag', async ({
  page,
}) => {
  await workspace(page, false, true);
  await pickUp(page);
  await hoverBeforeC(page);
  await page.mouse.up();
  await expect(page.getByRole('alert')).toContainText('Position save failed');
  await expect(
    page.locator('[data-state-id="todo"] [data-task-id="a"]')
  ).toBeVisible();
  await expect(page.getByText('Saving task position…')).toHaveCount(0);
  await pickUp(page);
  await page.keyboard.press('Escape');
  await page.mouse.up();
});

test('same-column down/up uses the displayed insertion index', async ({
  page,
}) => {
  const { moves } = await workspace(page);
  await pickUp(page);
  const b = (await page.locator('[data-task-id="b"]').boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height - 6, { steps: 12 });
  await expect(
    page.locator('[data-state-id="todo"] .task-card').nth(1)
  ).toHaveAttribute('data-task-id', 'a');
  await page.mouse.up();
  await expect(page.getByText('Saving task position…')).toHaveCount(0);
  await expect.poll(() => moves.length).toBe(1);
  await pickUp(page);
  const first = (await page.locator('[data-task-id="b"]').boundingBox())!;
  await page.mouse.move(first.x + first.width / 2, first.y + 5, { steps: 10 });
  await expect(
    page.locator('[data-state-id="todo"] .task-card').first()
  ).toHaveAttribute('data-task-id', 'a');
  await page.mouse.up();
  await expect
    .poll(() => moves)
    .toEqual([
      { id: 'a', stateId: 'todo', targetIndex: 1 },
      { id: 'a', stateId: 'todo', targetIndex: 0 },
    ]);
});

test('touch handle can move to an empty column with dark theme and reduced motion', async ({
  page,
  context,
}) => {
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  const { moves } = await workspace(page);
  const cdp = await context.newCDPSession(page);
  const handle = (await page
    .getByRole('button', { name: 'Drag Task A', exact: true })
    .boundingBox())!;
  const target = (await page.locator('[data-state-id="done"]').boundingBox())!;
  const start = {
    x: handle.x + handle.width / 2,
    y: handle.y + handle.height / 2,
  };
  const end = { x: target.x + target.width / 2, y: target.y + 90 };
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [start],
  });
  // TouchSensor requires holding for 180ms before moving to distinguish drags from scrolling.
  await page.waitForTimeout(220);
  for (let step = 1; step <= 16; step++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [
        {
          x: start.x + ((end.x - start.x) * step) / 16,
          y: start.y + ((end.y - start.y) * step) / 16,
        },
      ],
    });
  }
  await expect(
    page.locator('[data-state-id="done"] [data-task-id="a"]')
  ).toHaveClass(/drag-placeholder/);
  await expect(page.locator('.task-drag-overlay')).toHaveCSS(
    'transition-duration',
    '0s'
  );
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
  });
  await expect(page.locator('.drag-overlay-card')).toHaveCount(0);
  await expect
    .poll(() => moves)
    .toEqual([{ id: 'a', stateId: 'done', targetIndex: 0 }]);
});

test('keyboard reaches an offscreen empty column on a narrow board', async ({
  page,
}) => {
  await page.setViewportSize(narrowWindow);
  const { moves } = await workspace(page);
  await page.getByRole('button', { name: 'Drag Task A', exact: true }).focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowRight');
  await expect(
    page.locator('[data-state-id="doing"] [data-task-id="a"]')
  ).toHaveClass(/drag-placeholder/);
  await page.keyboard.press('ArrowRight');
  await expect(
    page.locator('[data-state-id="done"] [data-task-id="a"]')
  ).toHaveClass(/drag-placeholder/);
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('button', { name: 'Drag Task A', exact: true })
  ).toBeFocused();
  await expect
    .poll(() => page.locator('.board').evaluate(element => element.scrollLeft))
    .toBeGreaterThan(0);
  await expect
    .poll(() => moves)
    .toEqual([{ id: 'a', stateId: 'done', targetIndex: 0 }]);
});

test('keyboard target is stable when a tall source enters a short first card', async ({
  page,
}) => {
  const { moves } = await workspace(page, false, false, true);
  const source = (await page.locator('[data-task-id="a"]').boundingBox())!;
  const short = (await page.locator('[data-task-id="c"]').boundingBox())!;
  expect(source.height).toBeGreaterThan(short.height * 2);
  await page.locator('[data-task-id="a"] .drag-handle').focus();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowRight');
  await expect(
    page.locator('[data-state-id="doing"] .task-card').first()
  ).toHaveAttribute('data-task-id', 'a');
  await page.keyboard.press('Enter');
  await expect
    .poll(() => moves)
    .toEqual([{ id: 'a', stateId: 'doing', targetIndex: 0 }]);
});

for (const focusMovedElsewhere of [false, true])
  test(`delayed keyboard rollback ${focusMovedElsewhere ? 'preserves a new focus choice' : 'restores focus to the source handle'}`, async ({
    page,
  }) => {
    const { release } = await workspace(page, true, true);
    const handle = page.getByRole('button', {
      name: 'Drag Task A',
      exact: true,
    });
    await handle.focus();
    await page.keyboard.press('Space');
    await page.keyboard.press('ArrowRight');
    await expect(
      page.locator('[data-state-id="doing"] [data-task-id="a"]')
    ).toHaveClass(/drag-placeholder/);
    await page.keyboard.press('Enter');
    await expect(handle).toBeFocused();
    await expect(page.getByText('Saving task position…')).toHaveCount(0);
    await expect(page.locator('.board')).toHaveAttribute('aria-busy', 'true');
    const otherControl = page.locator('.theme-toggle');
    if (focusMovedElsewhere) await otherControl.focus();
    release();
    await expect(page.getByRole('alert')).toContainText('Position save failed');
    await expect(
      page.locator('[data-state-id="todo"] [data-task-id="a"]')
    ).toBeVisible();
    await expect(focusMovedElsewhere ? otherControl : handle).toBeFocused();
  });

test('quick touch swipe on a drag handle scrolls natively without activating drag', async ({
  browser,
}) => {
  const context = await browser.newContext({
    hasTouch: true,
    viewport: narrowWindow,
  });
  try {
    const page = await context.newPage();
    const tallColumnTasks = Array.from({ length: 15 }, (_, index) =>
      fixtureTask(
        `t${index + 1}`,
        states[0],
        index,
        `Task ${index + 1} description for touch scroll test.`
      )
    );
    const { moves } = await workspace(page, false, false, false, {
      customTasks: tallColumnTasks,
    });
    const handleLocator = page.getByRole('button', {
      name: 'Drag Task T4',
      exact: true,
    });
    await expect(handleLocator).toHaveCSS('touch-action', 'manipulation');

    const handle = (await handleLocator.boundingBox())!;
    const cdp = await context.newCDPSession(page);
    const start = {
      x: Math.round(handle.x + handle.width / 2),
      y: Math.round(handle.y + handle.height / 2),
    };
    const scrollBefore = await page.evaluate(() => window.scrollY);
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [start],
    });
    for (let step = 1; step <= 10; step++) {
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: start.x, y: start.y - step * 20 }],
      });
    }
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [],
    });
    await expect
      .poll(() => page.evaluate(() => window.scrollY))
      .toBeGreaterThan(scrollBefore + 50);
    await expect(page.locator('.drag-overlay-card')).toHaveCount(0);
    await expect(
      page.locator('[data-state-id="todo"] [data-task-id="t4"]')
    ).toBeAttached();
    expect(moves).toEqual([]);
  } finally {
    await context.close();
  }
});

test('full-height columns accept horizontal drop from card #15 into an adjacent empty column', async ({
  page,
}) => {
  const tallColumnTasks = Array.from({ length: 15 }, (_, index) =>
    fixtureTask(
      `t${index + 1}`,
      states[0],
      index,
      `Task ${index + 1} in a tall column.`
    )
  );
  const { moves } = await workspace(page, false, false, false, {
    customTasks: tallColumnTasks,
  });

  const todoBox = (await page.locator('[data-state-id="todo"]').boundingBox())!;
  const doingBox = (await page
    .locator('[data-state-id="doing"]')
    .boundingBox())!;
  expect(Math.abs(todoBox.height - doingBox.height)).toBeLessThanOrEqual(2);

  const handle = page.getByRole('button', {
    name: 'Drag Task T15',
    exact: true,
  });
  await handle.scrollIntoViewIfNeeded();
  const handleBox = (await handle.boundingBox())!;
  const doingColumn = (await page
    .locator('[data-state-id="doing"]')
    .boundingBox())!;

  await page.mouse.move(
    handleBox.x + handleBox.width / 2,
    handleBox.y + handleBox.height / 2
  );
  await page.mouse.down();
  await page.mouse.move(
    handleBox.x + handleBox.width / 2 + 12,
    handleBox.y + handleBox.height / 2,
    { steps: 3 }
  );
  await expect(page.locator('.drag-overlay-card')).toBeVisible();

  await page.mouse.move(
    doingColumn.x + doingColumn.width / 2,
    handleBox.y + handleBox.height / 2,
    { steps: 14 }
  );
  await expect(
    page.locator('[data-state-id="doing"] [data-task-id="t15"]')
  ).toHaveClass(/drag-placeholder/);

  await page.mouse.up();
  await expect(page.locator('.drag-overlay-card')).toHaveCount(0);
  await expect
    .poll(() => moves)
    .toEqual([{ id: 't15', stateId: 'doing', targetIndex: 0 }]);
});

test('BL-41 keyboard drag keeps handle focus and scrolls the offscreen target into its column', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 600 });
  const { moves } = await workspace(page, false, false, false, {
    customTasks: scrollGateTasks(),
  });
  const handle = page.getByRole('button', {
    name: 'Drag Task T1',
    exact: true,
  });
  await handle.focus();
  await page.keyboard.press('Space');
  for (let press = 0; press < 8; press++) {
    await page.keyboard.press('ArrowDown');
  }
  await expect(handle).toBeFocused();
  await expect(
    page.locator('[data-state-id="todo"] .task-card').nth(8)
  ).toHaveAttribute('data-task-id', 't1');
  const afterDown = await dragPlaceholderReport(page);
  // The driven card left the first visible lane, the column scrolled to keep
  // it on screen, and the document never scrolled with it.
  expect(afterDown.stateId).toBe('todo');
  expect(afterDown.indexInColumn).toBe(8);
  expect(afterDown.listScrollTop).toBeGreaterThan(0);
  expect(afterDown.insideList).toBe(true);
  expect(afterDown.scrollY).toBe(0);
  expect(afterDown.documentScrollsVertically).toBe(false);

  // Cross-column remount keeps the focus on the active handle and inside the
  // destination column.
  await page.keyboard.press('ArrowRight');
  await expect(
    page.locator('[data-state-id="doing"] [data-task-id="t1"]')
  ).toHaveClass(/drag-placeholder/);
  await expect(handle).toBeFocused();
  const afterRight = await dragPlaceholderReport(page);
  expect(afterRight.stateId).toBe('doing');
  expect(afterRight.insideList).toBe(true);
  expect(afterRight.scrollY).toBe(0);
  await page.keyboard.press('Enter');
  await expect(handle).toBeFocused();
  await expect
    .poll(() => moves)
    .toEqual([{ id: 't1', stateId: 'doing', targetIndex: 0 }]);
});

test('BL-41 20-frame drag stability: placeholder follows the projection and no container scrolls while the pointer holds still', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 600 });
  await workspace(page, false, false, false, {
    customTasks: scrollGateTasks(),
  });
  await pickUp(page, 't1');
  // Moving the pointer down inside the source column moves the projected slot
  // down only: monotonic within a column, no jitter beyond 1px.
  const todoList = page.locator('[data-state-id="todo"] .task-list');
  const todoBox = (await todoList.boundingBox())!;
  const todoX = Math.round(todoBox.x + todoBox.width / 2);
  const tops: number[] = [];
  // Descend through the lane but stop short of the 20% bottom edge band where
  // dnd-kit's auto-scroll intentionally engages.
  for (const fraction of [0.1, 0.25, 0.4, 0.55, 0.7, 0.775]) {
    await page.mouse.move(
      todoX,
      Math.round(todoBox.y + todoBox.height * fraction),
      {
        steps: fraction === 0.1 ? 12 : 1,
      }
    );
    await page.evaluate(() => new Promise(requestAnimationFrame));
    await page.evaluate(() => new Promise(requestAnimationFrame));
    tops.push(
      await page.evaluate(() => {
        const placeholder = document.querySelector<HTMLElement>(
          '.drag-placeholder[data-task-id]'
        )!;
        return +placeholder.getBoundingClientRect().top.toFixed(1);
      })
    );
  }
  for (let index = 1; index < tops.length; index++) {
    expect(tops[index] - tops[index - 1]).toBeGreaterThanOrEqual(-1);
  }
  // Crossing the next card's midpoint moves the slot by one whole card height,
  // never by a partial or jittery amount.
  expect(tops[tops.length - 1] - tops[0]).toBeGreaterThan(100);

  // Then hold the pointer still in the middle of the neighbouring column.
  const doingBox = (await page
    .locator('[data-state-id="doing"] .task-list')
    .boundingBox())!;
  await page.mouse.move(
    Math.round(doingBox.x + doingBox.width / 2),
    Math.round(doingBox.y + doingBox.height / 2),
    { steps: 14 }
  );
  await expect(
    page.locator('[data-state-id="doing"] [data-task-id="t1"]')
  ).toHaveClass(/drag-placeholder/);

  const frames = await page.evaluate(async () => {
    const samples: {
      top: number;
      left: number;
      lists: number[];
      boardScroll: string;
      scrollY: number;
    }[] = [];
    for (let tick = 0; tick < 20; tick++) {
      await new Promise(requestAnimationFrame);
      const placeholder = document.querySelector<HTMLElement>(
        '.drag-placeholder[data-task-id]'
      )!;
      const rect = placeholder.getBoundingClientRect();
      const board = document.querySelector<HTMLElement>('.board')!;
      samples.push({
        top: +rect.top.toFixed(1),
        left: +rect.left.toFixed(1),
        lists: Array.from(
          document.querySelectorAll<HTMLElement>('.task-list')
        ).map(list => list.scrollTop),
        boardScroll: `${board.scrollLeft}:${board.scrollTop}`,
        scrollY: window.scrollY,
      });
    }
    return samples;
  });
  const first = frames[0];
  expect(
    frames.every(
      frame =>
        Math.abs(frame.top - first.top) <= 1 &&
        Math.abs(frame.left - first.left) <= 1
    )
  ).toBe(true);
  expect(
    frames.every(
      frame => JSON.stringify(frame.lists) === JSON.stringify(first.lists)
    )
  ).toBe(true);
  expect(frames.every(frame => frame.boardScroll === first.boardScroll)).toBe(
    true
  );
  expect(frames.every(frame => frame.scrollY === 0)).toBe(true);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('.drag-overlay-card')).toHaveCount(0);
});

test('BL-41 edge auto-scroll engages inside the dragged column only', async ({
  page,
}) => {
  await workspace(page, false, false, false, {
    customTasks: scrollGateTasks(15),
  });
  await pickUp(page, 't1');
  const todoList = page.locator('[data-state-id="todo"] .task-list');
  const box = (await todoList.boundingBox())!;
  await page.mouse.move(
    Math.round(box.x + box.width / 2),
    Math.round(box.y + box.height - 12),
    { steps: 14 }
  );
  await expect
    .poll(() => todoList.evaluate(element => element.scrollTop))
    .toBeGreaterThan(40);
  const others = await page.evaluate(() => ({
    scrollY: window.scrollY,
    listScrollTops: Array.from(
      document.querySelectorAll<HTMLElement>('.task-list')
    ).map(list => list.scrollTop),
  }));
  expect(others.scrollY).toBe(0);
  expect(others.listScrollTops.slice(1).every(top => top === 0)).toBe(true);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('.drag-overlay-card')).toHaveCount(0);
});

test('BL-54 aligns titles, descriptions and metadata beside different priorities', async ({
  page,
}) => {
  await page.setViewportSize(narrowWindow);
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
  { name: 'narrow window', ...narrowWindow, lockedShell: false },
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
        // Below tablet width the page itself scrolls (BL-40).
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
      // lane or reset the page so the sticky header cannot cover it.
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
