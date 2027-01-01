import { expect, test, type Page } from '@playwright/test';

// Nothing is stubbed here. The demo answers its own calls, so a request to
// `/api` that reaches the network is a fault.
const TITLE = 'Water the plants';
const column = (page: Page, name: string) =>
  page
    .locator('.kanban-column')
    .filter({ has: page.getByRole('heading', { name, exact: true }) });
const open = (page: Page) =>
  page.getByRole('button', { name: TITLE, exact: true }).click();

for (const [device, viewport] of [
  ['phone', { width: 390, height: 844 }],
  ['desktop', { width: 1280, height: 900 }],
] as const) {
  test.describe(`demo on a ${device}`, () => {
    test.use({ viewport, hasTouch: device === 'phone' });

    test('keeps tasks over a reload without a server', async ({ page }) => {
      const calls: string[] = [];
      page.on('request', request => {
        if (new URL(request.url()).pathname.startsWith('/api'))
          calls.push(request.url());
      });
      await page.goto('/src/demo/index.html');
      await expect(
        page.getByText('Your tasks stay in this browser.')
      ).toBeVisible();

      // Create.
      await page.getByRole('button', { name: 'Add task to ToDo' }).click();
      await page.getByRole('dialog').getByLabel(/Title/).fill(TITLE);
      await page.getByRole('button', { name: 'Create task' }).click();
      await expect(column(page, 'ToDo').getByText(TITLE)).toBeVisible();
      await page.reload();
      await expect(column(page, 'ToDo').getByText(TITLE)).toBeVisible();

      // Move to another column through the form, as a phone user can.
      await open(page);
      const editor = page.getByRole('dialog', { name: 'Edit task' });
      await editor.getByLabel('State').selectOption({ label: 'Done' });
      await editor.getByRole('button', { name: 'Save changes' }).click();
      await expect(column(page, 'Done').getByText(TITLE)).toBeVisible();
      await page.reload();
      await expect(column(page, 'Done').getByText(TITLE)).toBeVisible();

      // Archive, then restore after a reload of the archive page itself.
      await open(page);
      await editor
        .getByRole('button', { name: 'Archive', exact: true })
        .click();
      await page
        .getByRole('alertdialog')
        .getByRole('button', { name: 'Archive task' })
        .click();
      await expect(page.getByText('Task moved to Archive.')).toBeVisible();
      await page.getByRole('link', { name: 'Archive' }).click();
      await page.reload();
      await page.getByRole('button', { name: 'Restore' }).click();
      await page.getByRole('link', { name: 'Board', exact: true }).click();
      await expect(column(page, 'Done').getByText(TITLE)).toBeVisible();

      // Reset asks first.
      await page.getByRole('button', { name: 'Reset' }).click();
      await page
        .getByRole('alertdialog')
        .getByRole('button', { name: 'Reset' })
        .click();
      await expect(page.getByText(TITLE)).toHaveCount(0);
      await expect(column(page, 'ToDo').locator('.task-card')).toHaveCount(3);

      expect(calls).toEqual([]);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth
        )
      ).toBe(true);
    });
  });
}
