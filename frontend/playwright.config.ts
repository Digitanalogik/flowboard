import { defineConfig } from '@playwright/test';

function resolvePlaywrightPort(value: string | undefined): number {
  const rawPort = value ?? '3000';
  const port = Number(rawPort);
  if (
    !/^\d+$/.test(rawPort) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  ) {
    throw new Error(
      `PLAYWRIGHT_PORT must be a decimal integer from 1 to 65535; received "${rawPort}".`
    );
  }
  return port;
}

const port = resolvePlaywrightPort(process.env.PLAYWRIGHT_PORT);
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: './e2e',
  workers: 1,
  use: {
    baseURL,
    // The app opens in Finnish in a browser whose clock is in Finland.
    locale: 'en-US',
    timezoneId: 'UTC',
    viewport: { width: 1280, height: 900 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? {
          executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
          args: ['--no-sandbox', '--no-zygote', '--disable-gpu'],
        }
      : {},
  },
  webServer: {
    // Vite 8 locks the project folder against a second dev server, so the
    // tests would not start while `npm run dev` runs in this checkout.
    command: `npm run dev -- --host 127.0.0.1 --port ${port} --strictPort --bypass-lock`,
    url: baseURL,
    reuseExistingServer: !process.env.CI && !process.env.PLAYWRIGHT_PORT,
  },
});
