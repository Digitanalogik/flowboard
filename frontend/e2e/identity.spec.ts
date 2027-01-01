import { expect, test } from '@playwright/test';
import { workspace } from './fixtures';

test('every icon that the page and the manifest name decodes as an image', async ({
  page,
}) => {
  await workspace(page);
  const results = await page.evaluate(async () => {
    const manifestLink = document.querySelector<HTMLLinkElement>(
      'link[rel="manifest"]'
    );
    const manifest = (await (await fetch(manifestLink?.href ?? '')).json()) as {
      icons: { src: string }[];
      shortcuts: { icons: { src: string }[] }[];
    };
    const links = [
      ...document.querySelectorAll<HTMLLinkElement>('link[rel$="icon"]'),
    ].map(link => link.href);
    const sources = [
      ...links,
      ...manifest.icons.map(icon => icon.src),
      ...manifest.shortcuts.flatMap(item => item.icons.map(icon => icon.src)),
    ];
    return Promise.all(
      sources.map(async src => {
        const image = new Image();
        image.src = src;
        return image.decode().then(
          () => `${src} ok`,
          () => `${src} broken`
        );
      })
    );
  });
  expect(results.length).toBeGreaterThanOrEqual(7);
  expect(results.filter(result => result.endsWith('broken'))).toEqual([]);
});

test('the browser bar keeps the colour of the theme in use', async ({
  page,
}) => {
  const barColour = () =>
    page.evaluate(
      () =>
        [
          ...document.querySelectorAll<HTMLMetaElement>(
            'meta[name="theme-color"]'
          ),
        ].find(meta => window.matchMedia(meta.media || 'all').matches)?.content
    );
  await page.emulateMedia({ colorScheme: 'light' });
  await workspace(page);
  expect(await barColour()).toBe('#ffffff');
  await page.locator('.theme-toggle').click();
  await expect.poll(barColour).toBe('#151b28');
  await page.locator('.theme-toggle').click();
  await expect.poll(barColour).toBe('#ffffff');
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(await barColour()).toBe('#ffffff');
});

test('the tab title names the page', async ({ page }) => {
  await workspace(page);
  await expect(page).toHaveTitle('Board · Flowboard');
  await page.getByRole('link', { name: 'Archive' }).click();
  await expect(page).toHaveTitle('Archive · Flowboard');
});
