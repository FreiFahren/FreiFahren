import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  forbidOnly: !!process.env.CI,
  timeout: 60_000,
  workers: 3,
  fullyParallel: true,
  use: {
    baseURL: process.env.PREVIEW_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'ready', testMatch: /preview\.setup\.ts$/, use: { ...devices['Desktop Chrome'] } },
    { name: 'api', grep: /@api\b/ },
    {
      name: 'desktop',
      dependencies: ['ready'],
      grepInvert: /@api\b/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'mobile-safari',
      dependencies: ['ready'],
      grepInvert: /@api\b/,
      use: { ...devices['iPhone 13'] },
    },
    {
      name: 'mobile-chrome',
      dependencies: ['ready'],
      grepInvert: /@api\b/,
      use: { ...devices['Pixel 7'] },
    },
  ],
});
