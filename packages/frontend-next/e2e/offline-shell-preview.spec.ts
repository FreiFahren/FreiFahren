import { expect, test } from '@playwright/test';

test.skip(!process.env.PREVIEW_URL, 'Requires a built preview');

test('offline deep links boot the installed build instead of retired route HTML', async ({
  page,
  context,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Playwright service worker control requires Chromium');
  await page.addInitScript(() => {
    localStorage.setItem('legalDisclaimerAcceptedAt', new Date().toISOString());
  });
  await page.goto('/?pwa-e2e=first', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  const entry = page.locator('script[type="module"][src]').first();
  const current = await entry.getAttribute('src');
  expect(current).toMatch(/^\/assets\/index-.*\.js$/);

  const cachedHtml = (path: string) =>
    page.evaluate(async (key) => {
      const cache = await caches.open('app-shell');
      return (await cache.match(key))?.text();
    }, path);

  // The install navigation has a query string and isn't controlled by the worker yet.
  await expect.poll(() => cachedHtml('/')).toContain(current);
  await page.goto('/reports', { waitUntil: 'domcontentloaded' });
  await expect.poll(() => cachedHtml('/reports')).toContain(current);

  // Simulate a route cached before the current service worker took over.
  await page.evaluate(async () => {
    const cache = await caches.open('app-shell');
    await cache.put(
      '/settings',
      new Response('<script type="module" src="/assets/index-retired.js"></script>', {
        headers: { 'Content-Type': 'text/html' },
      }),
    );
  });
  await context.setOffline(true);
  const cold = await context.newPage();
  await cold.goto('/', { waitUntil: 'domcontentloaded' });
  await expect(cold.locator('#root')).not.toBeEmpty();
  await cold.close();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('#root')).not.toBeEmpty();
  await page.goto('/settings', { waitUntil: 'domcontentloaded' });
  await expect(entry).toHaveAttribute('src', current!);
  await expect(page.locator('#root')).not.toBeEmpty();
  await expect(page).toHaveURL(/\/settings$/);

  // Even the first hard navigation after reconnect must go to the network.
  await context.setOffline(false);
  await context.route(new URL('/', page.url()).href, async (route) => {
    const response = await route.fetch();
    await route.fulfill({
      response,
      headers: { ...response.headers(), 'x-shell-revision': 'fresh' },
    });
  });
  const fresh = await page.goto('/');
  expect(fresh?.headers()['x-shell-revision']).toBe('fresh');
  await expect(page.locator('#root')).not.toBeEmpty();
});
