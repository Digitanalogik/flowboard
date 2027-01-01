import { expect, test } from '@playwright/test';
import { workspace } from './fixtures';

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
