import { expect, test } from '@playwright/test';

test.skip(!process.env.PREVIEW_URL, 'Requires a preview');

test('preview serves the app and its route chunks', async ({ browser, baseURL }) => {
  test.setTimeout(150_000);

  // The HTML can go live before its hashed assets. Start each probe with an empty module cache.
  await expect(async () => {
    const page = await browser.newPage({ baseURL, locale: 'en-US', serviceWorkers: 'block' });
    try {
      await page.goto('/settings', { waitUntil: 'domcontentloaded', timeout: 15_000 });
      await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
    } finally {
      await page.close();
    }
  }).toPass({ intervals: [2_000, 5_000], timeout: 120_000 });
});
