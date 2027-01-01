import { expect, test, type Page } from '@playwright/test';
import type { WorkflowState } from '../src/types';
import { bounds, fixtureTask, states, workspace } from './fixtures';

// A phone held upright: one state on screen, a tab for each, and a Move button
// in place of dragging.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

const tab = (page: Page, name: string) =>
  page
    .getByRole('navigation', { name: 'Columns' })
    .getByRole('button', { name: new RegExp(`^${name}, `) });

/** The state whose column fills the width of the screen. */
const onScreen = (page: Page) =>
  page.evaluate(() => {
    const filling = [
      ...document.querySelectorAll<HTMLElement>('.kanban-column'),
    ].filter(column => {
      const { left, right } = column.getBoundingClientRect();
      return Math.abs(left) < 1 && Math.abs(right - innerWidth) < 1;
    });
    return filling.map(column => column.dataset.stateId).join();
  });

async function expectState(page: Page, id: string, name: string) {
  await expect.poll(() => onScreen(page)).toBe(id);
  await expect(tab(page, name)).toHaveAttribute('aria-current', 'true');
}

async function swipe(page: Page, from: number, to: number, y = 600) {
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: string, x?: number) =>
    cdp.send('Input.dispatchTouchEvent', {
      type: type as 'touchStart',
      touchPoints: x === undefined ? [] : [{ x, y }],
    });
  await touch('touchStart', from);
  for (let step = 1; step <= 10; step++) {
    await touch('touchMove', from + ((to - from) * step) / 10);
    await page.waitForTimeout(16);
  }
  await touch('touchEnd');
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 360, height: 740 },
  { width: 320, height: 568 },
])
  test(`one state fills a ${viewport.width}x${viewport.height} phone`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await workspace(page);
    for (const state of states) {
      await tab(page, state.name).tap();
      await expectState(page, state.id, state.name);
      expect((await bounds(tab(page, state.name))).height).toBeGreaterThan(43);
      // The same height in every state, also in an empty one.
      const first = await bounds(
        page
          .locator(`[data-state-id="${state.id}"]`)
          .locator('.task-card, .column-empty')
          .first()
      );
      expect(first.y).toBeLessThanOrEqual(170);
    }
    await expect(page.locator('.drag-handle')).toHaveCount(0);
    expect(
      await page.evaluate(() => [
        document.documentElement.scrollWidth - innerWidth,
        document.documentElement.scrollHeight - innerHeight,
      ])
    ).toEqual([0, 0]);
  });

test('a swipe changes the state and the tab follows', async ({ page }) => {
  await workspace(page);
  await swipe(page, 330, 60);
  await expectState(page, 'doing', 'Doing');
  await swipe(page, 330, 60);
  await expectState(page, 'done', 'Done');
  await swipe(page, 60, 330);
  await expectState(page, 'doing', 'Doing');
});

test('the state survives a reload, the archive and an edit', async ({
  page,
}) => {
  await workspace(page);
  await tab(page, 'Doing').tap();
  await page.reload();
  await expectState(page, 'doing', 'Doing');

  await page.getByRole('link', { name: 'Archive' }).tap();
  await page.getByRole('link', { name: 'Board', exact: true }).tap();
  await expectState(page, 'doing', 'Doing');

  await page.getByRole('button', { name: 'Task C', exact: true }).tap();
  const editor = page.getByRole('dialog', { name: 'Edit task' });
  await editor.getByLabel('Description').fill('Changed');
  await editor.getByRole('button', { name: 'Save changes' }).tap();
  await expect(editor).toBeHidden();
  await expectState(page, 'doing', 'Doing');
});

test('seven states scroll in their row and the current one stays in view', async ({
  page,
}) => {
  const many: WorkflowState[] = Array.from({ length: 7 }, (_, position) => ({
    ...states[0],
    id: `s${position}`,
    name: `Column ${position + 1}`,
    position,
  }));
  await workspace(page, false, false, false, {
    columns: many,
    customTasks: [fixtureTask('a', many[0], 0)],
  });
  for (const { id, name } of many.slice(1)) {
    await swipe(page, 330, 60);
    await expectState(page, id, name);
  }
  const last = await bounds(tab(page, 'Column 7'));
  expect(last.x).toBeGreaterThanOrEqual(0);
  expect(last.x + last.width).toBeLessThanOrEqual(391);
});

test('a long state scrolls by itself and leaves the next one at its top', async ({
  page,
}) => {
  await workspace(page, false, false, false, {
    customTasks: [
      ...Array.from({ length: 25 }, (_, index) =>
        fixtureTask(`t${index}`, states[0], index, 'Some text')
      ),
      fixtureTask('short', states[1], 0),
    ],
  });
  const list = page.locator('[data-state-id="todo"] .task-list');
  await list.evaluate(element => {
    element.scrollTop = element.scrollHeight;
  });
  // The last card ends above the Add button.
  const last = await bounds(page.locator('[data-task-id="t24"]'));
  const add = await bounds(page.getByRole('button', { name: 'Add task' }));
  expect(last.y + last.height).toBeLessThanOrEqual(add.y);

  await swipe(page, 330, 60);
  await expectState(page, 'doing', 'Doing');
  await expect(page.locator('[data-task-id="short"]')).toBeInViewport();
  await tab(page, 'To do').tap();
  expect(await list.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
});

test('a search lists the hits of every state, and clearing it returns', async ({
  page,
}) => {
  await workspace(page);
  await tab(page, 'Doing').tap();
  const search = page.getByLabel('Search title and description');
  await search.fill('Task');
  await expect(page.getByRole('navigation', { name: 'Columns' })).toHaveCount(
    0
  );
  // The states with hits, under their own names.
  await expect(page.locator('.column-header h2')).toHaveText([
    'To do',
    'Doing',
  ]);
  for (const id of ['a', 'b', 'c', 'd'])
    await expect(page.locator(`[data-task-id="${id}"]`)).toBeInViewport();

  await search.fill('nothing like this');
  await expect(page.getByText('No task matches the search.')).toBeVisible();
  await search.fill('');
  await expectState(page, 'doing', 'Doing');
});

test('two taps move a card to any state, with and without a filter', async ({
  page,
}) => {
  const { patches } = await workspace(page);
  await page.getByRole('button', { name: 'Move Task A' }).tap();
  const menu = page.getByRole('dialog', { name: 'Move task' });
  await expect(menu.getByRole('button', { name: 'To do' })).toHaveCount(0);
  await menu.getByRole('button', { name: 'Done' }).tap();
  await expect(page.getByText('Moved to Done.')).toBeVisible();
  await expect(menu).toBeHidden();
  // The card is in another column now. Focus stays on the board.
  await expectState(page, 'todo', 'To do');
  await expect(page.locator('.board')).toBeFocused();
  await expect(tab(page, 'Done')).toHaveAccessibleName('Done, 1 task');

  await page.getByLabel('Search title and description').fill('Task B');
  await page.getByRole('button', { name: 'Move Task B' }).tap();
  // A partial list has no safe order, so only the states are offered.
  await expect(menu.getByRole('button', { name: 'Top' })).toHaveCount(0);
  await menu.getByRole('button', { name: 'Doing' }).tap();
  await expect(page.getByText('Moved to Doing.')).toBeVisible();
  expect(patches).toEqual([
    { id: 'a', stateId: 'done', expectedVersion: 1 },
    { id: 'b', stateId: 'doing', expectedVersion: 1 },
  ]);
});

test('the menu changes the order and gives focus back to the card', async ({
  page,
}) => {
  const { moves } = await workspace(page);
  const button = page.getByRole('button', { name: 'Move Task B' });
  await button.focus();
  await page.keyboard.press('Enter');
  const menu = page.getByRole('dialog', { name: 'Move task' });
  await expect(menu.getByText('Place 2 of 2 in To do')).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Down' })).toBeDisabled();
  await menu.getByRole('button', { name: 'Up' }).tap();
  // It stays open, so several steps need no second opening.
  await expect(menu.getByText('Place 1 of 2 in To do')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(button).toBeFocused();
  await expect(page.locator('[data-state-id="todo"] .task-card')).toHaveText([
    /Task B/,
    /Task A/,
  ]);
  expect(moves).toEqual([{ id: 'b', stateId: 'todo', targetIndex: 0 }]);
});

test('the layout stays while the keyboard takes most of the height', async ({
  page,
}) => {
  await workspace(page);
  await tab(page, 'Doing').tap();
  // Some browsers shrink the page for the keyboard, which makes it wider than
  // it is tall.
  await page.setViewportSize({ width: 360, height: 340 });
  await expectState(page, 'doing', 'Doing');
  await page.getByLabel('Search title and description').fill('Task D');
  await expect(page.locator('[data-task-id="d"]')).toBeInViewport();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel('Search title and description').fill('');
  await expectState(page, 'doing', 'Doing');
});

test('turning the phone brings the whole board back, with handles', async ({
  page,
}) => {
  await workspace(page);
  await tab(page, 'Doing').tap();
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.getByRole('navigation', { name: 'Columns' })).toHaveCount(
    0
  );
  await expect(
    page.getByRole('button', { name: 'Drag Task A' })
  ).toBeInViewport();
  await page.setViewportSize({ width: 390, height: 844 });
  await expectState(page, 'doing', 'Doing');
});
