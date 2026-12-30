import { expect, test, type Page } from '@playwright/test';
import type { Task, WorkflowState } from '../src/types';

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
  tallCards = false
) {
  let tasks = [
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
  if (tallCards) {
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
    if (url.pathname === '/api/assignees') return route.fulfill({ json: [] });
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
  await expect(page.locator('[data-task-id="a"]')).toBeVisible();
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
  await expect(page.getByText('Position save failed')).toBeVisible();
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
    await expect(page.getByText('Position save failed')).toBeVisible();
    await expect(
      page.locator('[data-state-id="todo"] [data-task-id="a"]')
    ).toBeVisible();
    await expect(focusMovedElsewhere ? otherControl : handle).toBeFocused();
  });
