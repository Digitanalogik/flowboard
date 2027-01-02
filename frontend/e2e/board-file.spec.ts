import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { BoardBackup, BoardFile } from '../src/types';
import { bounds, fixtureTask, states, workspace } from './fixtures';

const file: BoardFile = {
  format: 'flowboard',
  version: 1,
  exportedAt: '2027-01-02T10:00:00.000Z',
  states,
  assignees: [],
  tasks: [],
};

const { title, priority, version } = fixtureTask('a', states[0], 0);
const exportedTask: BoardFile['tasks'][number] = {
  id: 'a',
  title,
  description: '',
  stateId: states[0].id,
  assigneeId: null,
  priority,
  dueDate: null,
  position: 0,
  version,
  archivedAt: null,
  createdAt: file.exportedAt,
  updatedAt: file.exportedAt,
};

const backup: BoardBackup = {
  id: '7d0f1c0e-58a4-4f0e-9d0a-0c5b1d1c7a11',
  number: 12,
  createdAt: file.exportedAt,
  states: 4,
  assignees: 2,
  tasks: 12,
};

for (const [device, viewport] of [
  ['small phone', { width: 320, height: 568 }],
  ['phone', { width: 390, height: 844 }],
  ['tablet', { width: 768, height: 1024 }],
  ['laptop', { width: 1024, height: 600 }],
  ['desktop', { width: 1280, height: 900 }],
] as const) {
  test(`language, export and import on a ${device}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await workspace(page);
    const sent: unknown[] = [];
    const revisions: (string | undefined)[] = [];
    await page.route('**/api/board/**', async route => {
      const request = route.request();
      if (request.url().endsWith('/backups'))
        return route.fulfill({ json: [backup] });
      if (request.method() === 'GET')
        return route.fulfill({
          headers: { 'X-Board-Revision': 'today' },
          json: { ...file, tasks: [exportedTask] },
        });
      revisions.push(request.headers()['x-board-revision']);
      sent.push(request.postDataJSON());
      return route.fulfill({ status: 204 });
    });
    const fits = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth
      );
    const wide = viewport.width > 820;

    // The whole page changes, also an open dialog, and the choice stays.
    const manage = page.getByRole('button', { name: 'Manage board' });
    if (!wide) await manage.click();
    await page.getByRole('button', { name: 'FI', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'fi');
    await expect(page).toHaveTitle('Taulu · Flowboard');
    expect(await fits()).toBe(true);
    const logo = await bounds(page.locator('.brand-mark'));
    const firstLink = await bounds(page.locator('.app-header nav a').first());
    expect(logo.width).toBe(37);
    expect(firstLink.x).toBeGreaterThanOrEqual(logo.x + logo.width);
    await page.reload();
    await expect(page).toHaveTitle('Taulu · Flowboard');
    // The names of the columns are data that everybody shares.
    await expect(
      page.getByText('Doing').filter({ visible: true }).first()
    ).toBeVisible();

    await page.getByRole('button', { name: 'Taulun hallinta' }).click();
    const dialog = page.getByRole('dialog', { name: 'Taulun hallinta' });
    const exporting = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Vie JSON' }).click();
    const exported = await exporting;
    expect(exported.suggestedFilename()).toMatch(/^flowboard-\d{4}-/);

    const choosing = page.waitForEvent('filechooser');
    await dialog.getByRole('button', { name: 'Tuo JSON' }).click();
    await (await choosing).setFiles(await exported.path());
    const question = page.getByRole('alertdialog');
    await expect(question).toContainText('Taulu vaihtuu kaikilta käyttäjiltä.');
    expect(await fits()).toBe(true);
    await question.getByRole('button', { name: 'Korvaa' }).click();
    await expect(page.getByText('Taulu vaihdettu.')).toBeVisible();
    await expect(dialog).toBeHidden();
    const text = await readFile(await exported.path(), 'utf8');
    expect(sent).toEqual([JSON.parse(text)]);

    // The way back.
    await page.getByRole('button', { name: 'Taulun hallinta' }).click();
    await expect(dialog.getByRole('combobox')).toHaveValue(backup.id);
    expect(await fits()).toBe(true);
    await dialog.getByRole('button', { name: 'Palauta', exact: true }).click();
    await expect(question).toContainText(
      /Taulussa nro 12, joka korvattiin .*, on 12 tehtävää/
    );
    await question.getByRole('button', { name: 'Korvaa' }).click();
    await expect(dialog).toBeHidden();
    expect(revisions).toEqual(['today', 'today']);
  });
}

test('opens in Finnish in a browser that speaks it', async ({ browser }) => {
  const page = await browser.newPage({ locale: 'fi-FI' });
  await workspace(page);
  await expect(page).toHaveTitle('Taulu · Flowboard');
  await page.close();
});
