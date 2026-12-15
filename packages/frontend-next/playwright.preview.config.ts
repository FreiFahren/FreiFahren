import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  testMatch: [
    'install-preview.spec.ts',
    'insights-preview.spec.ts',
    'bottom-sheet-preview.spec.ts',
  ],
  timeout: 60_000,
  workers: 1,
  use: {
    baseURL: process.env.PREVIEW_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile-safari', use: { ...devices['iPhone 13'] } },
    {
      name: 'mobile-chrome',
      testMatch: ['bottom-sheet-preview.spec.ts', 'install-preview.spec.ts'],
      use: { ...devices['Pixel 7'] },
    },
  ],
});
