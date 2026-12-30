import { expect, test, type Page } from '@playwright/test';
import type { Assignee, Task, WorkflowState } from '../src/types';

// Only HTTP is stubbed. Components, dnd-kit, sensors, layout and animations run
// in Chromium. This suite does not exercise PostgreSQL persistence.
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
  {
    id: 'done',
    name: 'Done',
    position: 2,
    color: '#16a34a',
    isCompletionState: true,
  },
].map(state => ({
  ...state,
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
}));

function fixtureTask(
  id: string,
  state: WorkflowState,
  position: number,
  description = ''
): Task {
  return {
    id,
    title: `Task ${id.toUpperCase()}`,
    description,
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

async function workspace(
  page: Page,
  holdMove = false,
  failMove = false,
  tallCards = false,
  options?: {
    customTasks?: Task[];
    assignees?: Assignee[];
  }
) {
  let tasks = options?.customTasks
    ? options.customTasks.map(task => ({ ...task }))
    : [
        fixtureTask(
          'a',
          states[0],
          0,
          'A taller card with enough description to exercise unequal card heights.'
        ),
        fixtureTask('b', states[0], 1),
        fixtureTask('c', states[1], 0),
        fixtureTask('d', states[1], 1),
      ];
  const assignees = options?.assignees ?? [];
  if (tallCards && !options?.customTasks) {
    for (const index of [0, 3]) {
      tasks[index].title =
        'A long task title that wraps onto many lines inside this narrow Kanban card. '
          .repeat(3)
          .slice(0, 200);
      tasks[index].description =
        'A detailed description that fills all three preview lines and makes card heights different. '.repeat(
          4
        );
    }
  }
  const moves: { id: string; stateId: string; targetIndex: number }[] = [];
  let release!: () => void;
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/states') return route.fulfill({ json: states });
    if (url.pathname === '/api/assignees')
      return route.fulfill({ json: assignees });
    if (url.pathname.endsWith('/move')) {
      const input = route.request().postDataJSON();
      const id = url.pathname.split('/')[3];
      moves.push({ id, ...input });
      if (holdMove) await gate;
      if (failMove)
        return route.fulfill({
          status: 503,
          json: { message: 'Position save failed' },
        });
      const moving = tasks.find(task => task.id === id)!;
      const oldStateId = moving.stateId;
      const destination = tasks
        .filter(task => task.stateId === input.stateId && task.id !== id)
        .sort((a, b) => a.position - b.position);
      moving.stateId = input.stateId;
      moving.state = states.find(state => state.id === input.stateId)!;
      destination.splice(input.targetIndex, 0, moving);
      destination.forEach((task, index) => {
        task.position = index;
      });
      if (oldStateId !== input.stateId)
        tasks
          .filter(task => task.stateId === oldStateId)
          .sort((a, b) => a.position - b.position)
          .forEach((task, index) => {
            task.position = index;
          });
      return route.fulfill({ json: moving });
    }
    if (url.pathname === '/api/tasks') return route.fulfill({ json: tasks });
    return route.fulfill({
      status: 404,
      json: { message: 'Unknown test route' },
    });
  });
  await page.goto('/board');
  await expect(page.locator(`[data-task-id="${tasks[0].id}"]`)).toBeVisible();
  return { moves, release };
}

async function pickUp(page: Page, id = 'a') {
  const handle = page.getByRole('button', {
    name: `Drag Task ${id.toUpperCase()}`,
    exact: true,
  });
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 10, box.y + box.height / 2, {
    steps: 3,
  });
  await expect(page.locator('.drag-overlay-card')).toBeVisible();
}

async function hoverBeforeC(page: Page) {
  const box = (await page.locator('[data-task-id="c"]').boundingBox())!;
  const point = { x: box.x + box.width / 2, y: box.y + 8 };
  await page.mouse.move(point.x, point.y, { steps: 16 });
  await expect(
    page.locator('[data-state-id="doing"] [data-task-id="a"]')
  ).toHaveClass(/drag-placeholder/);
  return point;
}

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
  await page.setViewportSize({ width: 390, height: 844 });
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

for (const viewport of [
  { width: 320, height: 568 },
  { width: 390, height: 844 },
])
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

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
])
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
  await page.setViewportSize({ width: 390, height: 844 });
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
    viewport: { width: 390, height: 844 },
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
    const handleBox = (await page
      .locator('[data-task-id="a"] .drag-handle')
      .boundingBox())!;
    expect(handleBox.width).toBeGreaterThanOrEqual(24);
    expect(handleBox.height).toBeGreaterThanOrEqual(24);

    // Columns stretch to matching full height.
    const todoBox = (await page
      .locator('[data-state-id="todo"]')
      .boundingBox())!;
    const doneBox = (await page
      .locator('[data-state-id="done"]')
      .boundingBox())!;
    expect(Math.abs(todoBox.height - doneBox.height)).toBeLessThanOrEqual(2);

    // Micro-fonts lifted to readable minimums (>= 11px).
    const fontSizes = await page.evaluate(() => {
      const read = (selector: string) =>
        parseFloat(
          getComputedStyle(document.querySelector(selector)!).fontSize
        );
      return {
        priority: read('[data-task-id="a"] .priority'),
        avatar: read('[data-task-id="a"] .avatar'),
        dueDate: read('[data-task-id="a"] .due-date'),
        assigneeSelect: read('[data-task-id="a"] .quick-assignee select'),
      };
    });
    expect(fontSizes.priority).toBeGreaterThanOrEqual(11);
    expect(fontSizes.avatar).toBeGreaterThanOrEqual(11);
    expect(fontSizes.dueDate).toBeGreaterThanOrEqual(11);
    expect(fontSizes.assigneeSelect).toBeGreaterThanOrEqual(11);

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

const filterViewports = [
  { name: 'small smartphone', width: 320, height: 568 },
  { name: 'modern smartphone', width: 390, height: 844 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'palmbook', width: 1024, height: 600 },
  { name: 'single-row boundary', width: 1100, height: 768 },
  { name: 'wide desktop', width: 1366, height: 768 },
  { name: 'desktop', width: 1920, height: 1080 },
] as const;

for (const device of filterViewports) {
  test(`responsive filter bar on ${device.name} (${device.width}x${device.height})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: device.width, height: device.height });
    await workspace(page);

    // Activate a filter first: Clear filters + .filter-note only mount then,
    // and that is the worst-case width for the bar.
    const search = page.getByLabel('Search title and description');
    await search.fill('Task A');
    const clear = page.getByRole('button', { name: 'Clear filters' });
    await expect(clear).toBeVisible();
    await expect(page.locator('.filter-note')).toBeVisible();

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);

    const controls = [
      page.locator('.filter-bar .search-field'),
      page.getByLabel('Filter by state'),
      page.getByLabel('Filter by assignee'),
      page.getByLabel('Filter by priority'),
      clear,
      page.locator('.filter-bar .filter-result'),
    ];
    const boxes: { x: number; y: number; width: number; height: number }[] = [];
    for (const control of controls) {
      await expect(control).toBeVisible();
      boxes.push((await control.boundingBox())!);
    }
    for (const box of boxes) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(device.width + 1);
    }
    // No two controls overlap.
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i];
        const b = boxes[j];
        const overlap =
          a.x < b.x + b.width &&
          b.x < a.x + a.width &&
          a.y < b.y + b.height &&
          b.y < a.y + a.height;
        expect(overlap).toBe(false);
      }
    }

    if (device.width >= 1100) {
      // Single row: every control's vertical centre within 6px of the first.
      const firstCentre = boxes[0].y + boxes[0].height / 2;
      for (const box of boxes) {
        expect(
          Math.abs(box.y + box.height / 2 - firstCentre)
        ).toBeLessThanOrEqual(6);
        expect(box.x + box.width).toBeLessThanOrEqual(device.width);
      }
    }

    if (device.width <= 390) {
      // Horizontal column scrolling stays strictly inside .board.
      const board = await page.evaluate(() => {
        const el = document.querySelector<HTMLElement>('.board')!;
        return { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth };
      });
      expect(board.scrollWidth).toBeGreaterThan(board.clientWidth);
      expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
    }

    if (device.width < 1100) {
      // Selects are reachable and Clear resets every filter cleanly.
      await page.getByLabel('Filter by priority').selectOption('HIGH');
      await expect(page).toHaveURL(/priority=HIGH/);
      await clear.click();
      await expect(page).toHaveURL(/\/board$/);
      await expect(clear).toHaveCount(0);
      await expect(search).toHaveValue('');
      await expect(page.getByLabel('Filter by priority')).toHaveValue('');
    }
  });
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
