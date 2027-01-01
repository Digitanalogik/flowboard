import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { bounds, workspace } from './fixtures';

// BL-58 · Below 1,100 px the bar is one row of search plus a Filters button
// that opens a panel with the selects, Clear and the shown count. From 1,100 px
// it is the original single row with every control on it and no button.
const COMPACT_BELOW = 1100;

const filterViewports = [
  { name: 'small smartphone', width: 320, height: 568 },
  { name: 'modern smartphone', width: 390, height: 844 },
  { name: 'landscape phone', width: 844, height: 390 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'palmbook', width: 1024, height: 600 },
  { name: 'single-row boundary', width: 1100, height: 768 },
  { name: 'wide desktop', width: 1366, height: 768 },
  { name: 'desktop', width: 1920, height: 1080 },
] as const;

/** The disclosure button. Its accessible name carries the active count. */
function filterToggle(page: Page) {
  return page.getByRole('button', { name: /^Filters(, \d+ active)?$/ });
}

/** How wide the board is, and how wide its content is. */
function boardWidths(page: Page) {
  return page.locator('.board').evaluate(el => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
  }));
}

for (const device of filterViewports) {
  test(`responsive filter bar on ${device.name} (${device.width}x${device.height})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: device.width, height: device.height });
    await workspace(page);

    // BL-58 · A compact bar starts shut: one short row, no selects on screen.
    const compact = device.width < COMPACT_BELOW;
    const search = page.getByLabel('Search title and description');
    const toggle = filterToggle(page);
    const selects = [
      page.getByLabel('Filter by state'),
      page.getByLabel('Filter by assignee'),
      page.getByLabel('Filter by priority'),
    ];
    const clear = page.getByRole('button', { name: 'Clear filters' });

    if (compact) {
      // With no active filter the bar is one short row, which is the
      // measurement this item is about.
      const closed = await bounds(page.locator('.filter-bar'));
      expect(closed.height).toBeLessThanOrEqual(64);
      await expect(toggle).toBeVisible();
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      for (const select of selects) await expect(select).toBeHidden();
      // No count badge while nothing is filtered.
      await expect(toggle.locator('.filter-count')).toHaveCount(0);
      // The button opens by keyboard, and Tab enters the panel only once it is
      // open, so a shut panel stays out of the tab order.
      await toggle.focus();
      await page.keyboard.press('Enter');
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await page.keyboard.press('Tab');
      await expect(selects[0]).toBeFocused();
    } else {
      // A wide desktop keeps the full bar and has no button to open.
      await expect(toggle).toBeHidden();
    }

    // Activate a filter: Clear filters + .filter-note only mount then,
    // and that is the worst-case width for the bar. The note is about dragging,
    // which a phone held upright does not have.
    await search.fill('Task A');
    await expect(page.locator('[data-task-id="b"]')).toHaveCount(0);
    await expect(page.locator('.filter-note')).toHaveCount(
      device.width <= 640 ? 0 : 1
    );
    if (compact) {
      await expect(toggle).toHaveAccessibleName('Filters, 1 active');
      // BL-58 · The count is painted on the button, not only in its name.
      await expect(toggle.locator('.filter-count')).toBeVisible();
      await expect(toggle.locator('.filter-count')).toHaveText('1');
    }

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);

    const controls = [
      page.locator('.filter-bar .search-field'),
      ...selects,
      clear,
      page.locator('.filter-bar .filter-result'),
    ];
    const boxes: { x: number; y: number; width: number; height: number }[] = [];
    for (const control of controls) {
      await expect(control).toBeVisible();
      boxes.push(await bounds(control));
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

    if (compact) {
      // BL-58 · Above 640 px the open panel puts the three selects on one row,
      // so it stays shorter than the bar it replaced. A phone keeps the stack,
      // where three selects across 320 px would each be narrower than their
      // own text.
      const [stateBox, assigneeBox, priorityBox] = [
        boxes[1],
        boxes[2],
        boxes[3],
      ];
      const oneRow =
        Math.abs(stateBox.y - assigneeBox.y) <= 1 &&
        Math.abs(stateBox.y - priorityBox.y) <= 1;
      expect(oneRow).toBe(device.width >= 641);
      if (device.width >= 641) {
        // A landscape phone still has a card on screen while the panel is open.
        const cardTop = (await bounds(page.locator('[data-task-id]').first()))
          .y;
        expect(cardTop).toBeLessThan(device.height);
      }
    }

    if (!compact) {
      // Single row: every control's vertical centre within 6px of the first.
      const firstCentre = boxes[0].y + boxes[0].height / 2;
      for (const box of boxes) {
        expect(
          Math.abs(box.y + box.height / 2 - firstCentre)
        ).toBeLessThanOrEqual(6);
        expect(box.x + box.width).toBeLessThanOrEqual(device.width);
      }
    }

    if (device.width <= 640) {
      // A phone held upright lists the hits below each other, so nothing is
      // left to scroll sideways while the search has text.
      const board = await boardWidths(page);
      expect(board.scrollWidth).toBe(board.clientWidth);
    }

    if (compact) {
      // Selects are reachable, the panel stays open while one is active, and
      // Clear resets every filter cleanly.
      await selects[2].selectOption('HIGH');
      await expect(page).toHaveURL(/priority=HIGH/);
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(toggle).toHaveAccessibleName('Filters, 2 active');
      await clear.click();
      await expect(page).toHaveURL(/\/board$/);
      await expect(clear).toHaveCount(0);
      await expect(search).toHaveValue('');
      await expect(selects[2]).toHaveValue('');
      await expect(toggle).toHaveAccessibleName('Filters');
    }

    if (device.width <= 640) {
      // Without a filter the states are side by side again, and sideways
      // scrolling stays strictly inside .board.
      const board = await boardWidths(page);
      expect(board.scrollWidth).toBeGreaterThan(board.clientWidth);
      const pageWidth = await page.evaluate(
        () => document.documentElement.scrollWidth
      );
      expect(pageWidth).toBeLessThanOrEqual(device.width);
    }
  });
}

test('BL-58 the first card starts at or above 170 px on a phone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await workspace(page);
  // BL-58 · The compact header (56px) and the closed bar (56px) plus the board
  // and column headers put the first card at 169px. Undoing either compaction
  // pushes it past the 170px this item promises.
  const firstCard = await page.evaluate(() =>
    Math.round(
      document
        .querySelector<HTMLElement>('[data-task-id]')!
        .getBoundingClientRect().top
    )
  );
  expect(firstCard).toBeLessThanOrEqual(170);
});

test('BL-58 a shared link shows the active filters without opening the panel', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await workspace(page);
  const toggle = filterToggle(page);

  // A search filter counts, filters the board, and leaves the panel shut.
  await page.goto('/board?q=Task%20A');
  await expect(toggle).toHaveAccessibleName('Filters, 1 active');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.filter-panel')).toBeHidden();
  await expect(page.locator('[data-task-id="a"]')).toBeVisible();
  await expect(page.locator('[data-task-id="b"]')).toHaveCount(0);

  // A select filter behaves the same way.
  await page.goto('/board?priority=HIGH');
  await expect(toggle).toHaveAccessibleName('Filters, 1 active');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.filter-panel')).toBeHidden();
  await expect(page.locator('.task-card')).toHaveCount(0);

  // Opening the panel shows what is active, and Clear returns to the plain row.
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByLabel('Filter by priority')).toHaveValue('HIGH');
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(page).toHaveURL(/\/board$/);
  await expect(toggle).toHaveAccessibleName('Filters');
  await expect(page.locator('.task-card')).toHaveCount(4);
});
