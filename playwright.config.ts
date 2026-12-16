import { defineConfig } from '@playwright/test';

const channel = process.env['LAB_PLAYWRIGHT_CHANNEL'];
export default defineConfig({
  testDir: './tests/e2e',
  globalSetup: './tests/e2e/global-setup.ts',
  timeout: 90_000,
  expect: { timeout: 8_000 },
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: process.env['LAB_E2E_BASE_URL'] ?? 'http://127.0.0.1:5174',
    browserName: 'chromium',
    ...(channel ? { channel } : {}),
    trace: 'retain-on-failure',
  },
  projects: [360, 1280].map((width) => ({ name: `chromium-${width}`, use: { viewport: { width, height: 900 } } })),
});
