import { expect, test, type Page } from '@playwright/test';

// Nothing is stubbed here. The demo answers its own calls, so a request to
// `/api` that reaches the network is a fault.
const TITLE = 'Water the plants';
// The page speaks Finnish by itself in a browser whose clock is in Finland.
test.use({ locale: 'en-GB', timezoneId: 'UTC' });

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
      // The columns are in the order of the states on both layouts.
      const column = (index: number) =>
        page.locator('.kanban-column').nth(index).getByText(TITLE);
      const [todo, done] = [column(0), column(3)];

      // The board starts with four columns and nothing in them.
      await expect(page.locator('.kanban-column')).toHaveCount(4);
      await expect(page.locator('.task-card')).toHaveCount(0);

      // Create.
      await page
        .getByRole('button', {
          name: device === 'phone' ? 'Add task' : 'Add task to ToDo',
          exact: true,
        })
        .click();
      await page.getByRole('dialog').getByLabel(/Title/).fill(TITLE);
      await page.getByRole('button', { name: 'Create task' }).click();
      await expect(todo).toBeVisible();
      await page.reload();
      await expect(todo).toBeVisible();

      // Move to another state through the form.
      await open(page);
      const editor = page.getByRole('dialog', { name: 'Edit task' });
      await editor.getByLabel('State').selectOption({ label: 'Done' });
      await editor.getByRole('button', { name: 'Save changes' }).click();
      await expect(done).toBeVisible();
      await page.reload();
      await expect(done).toBeVisible();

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
      await expect(done).toBeVisible();

      // Export the board, empty it, and bring it back from the file.
      const manage = page.getByRole('dialog', { name: 'Manage board' });
      const asked = page.getByRole('alertdialog');
      await page.getByRole('button', { name: 'Manage' }).click();
      const downloading = page.waitForEvent('download');
      await manage.getByRole('button', { name: 'Export JSON' }).click();
      const download = await downloading;
      expect(download.suggestedFilename()).toMatch(
        /^todoviestin-\d{4}-\d{2}-\d{2}\.json$/
      );
      await manage.getByRole('button', { name: 'Reset' }).click();
      await asked.getByRole('button', { name: 'Delete tasks' }).click();
      await expect(manage).toBeHidden();
      await expect(page.locator('.task-card')).toHaveCount(0);
      await expect(page.locator('.kanban-column')).toHaveCount(4);

      await page.getByRole('button', { name: 'Manage' }).click();
      const choosing = page.waitForEvent('filechooser');
      await manage.getByRole('button', { name: 'Import JSON' }).click();
      await (await choosing).setFiles(await download.path());
      await asked.getByRole('button', { name: 'Replace' }).click();
      await expect(manage).toBeHidden();
      await expect(done).toBeVisible();
      await page.reload();
      await expect(done).toBeVisible();

      expect(calls).toEqual([]);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth
        )
      ).toBe(true);
    });

    test.describe('in a Finnish browser', () => {
      test.use({ locale: 'fi-FI' });

      test('speaks Finnish until the person chooses English', async ({
        page,
      }) => {
        await page.goto('/src/demo/index.html');
        const columns = page.locator('.kanban-column');
        await expect(page).toHaveTitle('Taulu · Todoviestin');
        await expect(columns).toHaveCount(4);
        await page
          .getByRole('button', {
            name:
              device === 'phone'
                ? 'Lisää tehtävä'
                : 'Lisää tehtävä tilaan To Do',
            exact: true,
          })
          .click();
        await page.getByLabel(/Otsikko/).fill(TITLE);
        await page.getByRole('button', { name: 'Luo tehtävä' }).click();
        await expect(columns.first().getByText('NORMAALI')).toBeVisible();

        // A phone has no room in the header, so the switch is in the dialog.
        if (device === 'phone')
          await page.getByRole('button', { name: 'Hallinta' }).click();
        const english = page.getByRole('button', { name: 'EN', exact: true });
        await english.click();

        // The dialog stays open, and the focus stays on the switch.
        if (device === 'phone')
          await expect(
            page.getByRole('dialog', { name: 'Manage board' })
          ).toBeVisible();
        await expect(english).toBeFocused();
        await expect(english).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('html')).toHaveAttribute('lang', 'en');

        await page.reload();
        await expect(page).toHaveTitle('Board · Todoviestin');
        await expect(columns.first().getByText('MEDIUM')).toBeVisible();
        for (const name of ['ToDo', 'In Progress', 'Testing', 'Done'])
          await expect(
            page
              .getByText(name, { exact: true })
              .filter({ visible: true })
              .first()
          ).toBeVisible();
      });
    });
  });
}
