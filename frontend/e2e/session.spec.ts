import { expect, test, type Page } from '@playwright/test';
import { bounds } from './fixtures';

// Only HTTP is stubbed. The session UI, router, query cache and Chromium
// keyboard/pointer behavior are real; the backend OIDC provider is not
// exercised here (see backend/test/integration/session.spec.ts for the
// cryptographic PKCE handshake against a mock IdP and PostgreSQL 19).
const stamp = {
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
};

const states = [
  {
    id: 'todo',
    name: 'To do',
    position: 0,
    color: '#2563eb',
    isCompletionState: false,
    ...stamp,
  },
];

const signedOutSession = {
  authenticated: false,
  mode: 'enforced',
  principal: null,
};

const signedInSession = {
  authenticated: true,
  mode: 'enforced',
  principal: {
    actorId: 'oidc|ada',
    actorType: 'human',
    roles: ['viewer', 'member', 'admin'],
    scopes: [],
    workspaceId: 'default',
    email: 'ada@example.test',
  },
};

interface StubOptions {
  session: unknown;
  tasksStatus?: number;
  logoutRequests?: string[][];
}

async function stubApi(page: Page, options: StubOptions): Promise<void> {
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (url.pathname === '/api/auth/session') {
      return route.fulfill({ json: options.session });
    }
    if (url.pathname === '/api/auth/logout' && method === 'POST') {
      options.logoutRequests?.push([
        route.request().headers()['x-csrf-token'] ?? '',
      ]);
      return route.fulfill({ status: 204, body: '' });
    }
    if (url.pathname === '/api/auth/login') {
      return route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<html><body><h1>Stub IdP</h1></body></html>',
      });
    }
    if (url.pathname === '/api/tasks' && options.tasksStatus) {
      return route.fulfill({
        status: options.tasksStatus,
        json: { statusCode: options.tasksStatus, message: 'Rejected' },
      });
    }
    if (url.pathname === '/api/states') return route.fulfill({ json: states });
    if (url.pathname === '/api/assignees') return route.fulfill({ json: [] });
    if (url.pathname === '/api/tasks') return route.fulfill({ json: [] });
    return route.fulfill({
      status: 404,
      json: { message: 'Unknown test route' },
    });
  });
}

test('shows the sign-in screen at 390x844 and starts the PKCE handshake from the keyboard', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubApi(page, { session: signedOutSession });
  await page.goto('/board');

  await expect(
    page.getByRole('heading', { name: 'Sign in to Flowboard' })
  ).toBeVisible();
  const signIn = page.getByRole('link', { name: 'Sign in' });
  await expect(signIn).toBeVisible();
  const box = await signIn.boundingBox();
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(24);
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(24);
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);
  await expect(page.getByRole('navigation')).toHaveCount(0);

  await signIn.focus();
  await Promise.all([
    page.waitForURL(/\/api\/auth\/login/),
    page.keyboard.press('Enter'),
  ]);
  const navigation = new URL(page.url());
  expect(navigation.pathname).toBe('/api/auth/login');
  expect(navigation.searchParams.get('returnTo')).toBe('/board');
  await expect(page.getByRole('heading', { name: 'Stub IdP' })).toBeVisible();
});

test('explains a refusal at every size and asks for another account', async ({
  page,
}) => {
  await stubApi(page, { session: signedOutSession });
  for (const size of [
    { width: 320, height: 568 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1024, height: 600 },
    { width: 1280, height: 900 },
  ]) {
    await page.setViewportSize(size);
    await page.goto('/board?q=plan&signin=denied');
    const reason = page.getByRole('alert');
    await expect(reason).toContainText('This account has no access');
    await expect(reason).toBeInViewport({ ratio: 1 });
    await expect(page).toHaveURL(/\/board\?q=plan$/);
    const link = page.getByRole('link', {
      name: 'Sign in with another account',
    });
    await expect(link).toBeInViewport({ ratio: 1 });
    const box = await link.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(24);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  }

  await page
    .getByRole('link', { name: 'Sign in with another account' })
    .focus();
  await Promise.all([
    page.waitForURL(/\/api\/auth\/login/),
    page.keyboard.press('Enter'),
  ]);
  const navigation = new URL(page.url());
  expect(navigation.searchParams.get('prompt')).toBe('select_account');
  expect(navigation.searchParams.get('returnTo')).toBe('/board?q=plan');
});

test('reports a refusal in a toast while another account is signed in', async ({
  page,
}) => {
  await stubApi(page, { session: signedInSession });
  await page.goto('/board?signin=denied');
  const toast = page.getByRole('alert');
  await expect(toast).toContainText('That account has no access');
  await expect(page.getByText('ada@example.test')).toBeVisible();
  await expect(page).toHaveURL(/\/board$/);

  // The next filter must not bring the marker back into the address.
  await page.getByRole('textbox', { name: /search/i }).fill('plan');
  await expect(page).toHaveURL(/\/board\?q=plan$/);
});

test('renders the signed-in user at 1024x600, sends the CSRF header on logout, and returns to sign-in', async ({
  page,
  baseURL,
}) => {
  await page.setViewportSize({ width: 1024, height: 600 });
  await page.context().addCookies([
    {
      name: 'fb_csrf',
      value: 'csrf-e2e-token',
      url: baseURL ?? 'http://127.0.0.1:3300',
    },
  ]);
  const logoutRequests: string[][] = [];
  await stubApi(page, { session: signedInSession, logoutRequests });
  await page.goto('/board');

  await expect(page.getByText('ada@example.test')).toBeVisible();
  const signOut = page.getByRole('button', {
    name: 'Sign out ada@example.test',
  });
  await expect(signOut).toBeVisible();
  const box = await signOut.boundingBox();
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(24);
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(24);
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);

  await signOut.click();
  await expect(
    page.getByRole('heading', { name: 'Sign in to Flowboard' })
  ).toBeVisible();
  expect(logoutRequests).toEqual([['csrf-e2e-token']]);
  await expect(page.getByText('ada@example.test')).toHaveCount(0);
});

// The name and the Sign out button are the widest the header gets.
for (const language of ['fi', 'en']) {
  test(`fits the signed-in header at every width in ${language}`, async ({
    page,
  }) => {
    await page.addInitScript(
      value => localStorage.setItem('flowboard-language', value),
      language
    );
    await stubApi(page, {
      session: {
        ...signedInSession,
        principal: {
          ...signedInSession.principal,
          email: 'WWWWWWWWWWWWWWWWWWWW@example.test',
        },
      },
    });
    await page.goto('/board');
    await expect(page.locator('html')).toHaveAttribute('lang', language);
    await expect(
      page.getByRole('button', { name: /WWW@example\.test$/ })
    ).toBeVisible();
    // Another device has another font, and CI found one that was wider.
    await page.addStyleTag({
      content: '.app-header { letter-spacing: 0.02em; }',
    });
    const tooWide: string[] = [];
    for (const width of [
      320, 360, 380, 381, 390, 480, 600, 601, 640, 768, 820, 821, 960, 961,
      1024, 1279, 1280, 1440,
    ]) {
      await page.setViewportSize({ width, height: 700 });
      const content = await page.evaluate(
        () => document.documentElement.scrollWidth
      );
      const logo = await bounds(page.locator('.brand'));
      const links = await bounds(page.locator('.app-header nav'));
      const last = await bounds(page.locator('.theme-toggle'));
      const edges = [logo.x + logo.width, links.x, last.x + last.width];
      if (content > width || edges[0] > edges[1] || edges[2] > width)
        tooWide.push(`${width}: ${content}, ${edges.join(', ')}`);
    }
    expect(tooWide).toEqual([]);
    await page.setViewportSize({ width: 320, height: 568 });
    for (const button of await page.locator('.app-header button').all()) {
      if (!(await button.isVisible())) continue;
      const box = await bounds(button);
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(24);
    }
  });
}

test('returns to the sign-in screen when a board request answers 401', async ({
  page,
}) => {
  await stubApi(page, { session: signedInSession, tasksStatus: 401 });
  await page.goto('/board');
  await expect(
    page.getByRole('heading', { name: 'Sign in to Flowboard' })
  ).toBeVisible();
  await expect(page.getByText('ada@example.test')).toHaveCount(0);
});
