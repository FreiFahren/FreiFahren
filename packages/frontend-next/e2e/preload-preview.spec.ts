import { expect, test } from '@playwright/test';

test.skip(!process.env.PREVIEW_URL, 'Requires a built preview');
test.use({ serviceWorkers: 'block', locale: 'en-US' });

test('failed speculative module loads leave navigation usable and import errors visible', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem('legalDisclaimerAcceptedAt', new Date().toISOString());
    const supports = DOMTokenList.prototype.supports;
    DOMTokenList.prototype.supports = function (token) {
      return token === 'modulepreload' ? false : supports.call(this, token);
    };
  });
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const settings = page.getByRole('link', { name: 'Open settings' });
  await expect(settings).toBeVisible();

  // Give each probe a fresh module URL so the browser cannot reuse a loaded module.
  const entry = await page
    .locator('script[type="module"][src]')
    .first()
    .evaluate((script: HTMLScriptElement) => script.src);
  const speculative = entry + '?probe=preload';
  const required = entry + '?probe=import';
  await page.route(speculative, (route) => route.abort());
  await page.route(required, (route) => route.abort());

  // Browsers without native support can ignore this hint entirely.
  const probe = await page.evaluateHandle((url) => {
    const result = { unhandled: 0 };
    addEventListener('unhandledrejection', () => result.unhandled++);
    const link = document.createElement('link');
    link.rel = 'modulepreload';
    link.href = url;
    document.head.appendChild(link);
    return result;
  }, speculative);

  const failed = page.waitForEvent('requestfailed', (request) => request.url() === required);
  await expect(page.evaluate((url) => import(url), required)).rejects.toThrow();
  await failed;
  await settings.click();
  await expect(page.getByRole('button', { name: 'Feedback' })).toBeVisible();
  expect(await probe.jsonValue()).toEqual({ unhandled: 0 });
});

for (const persistent of [false, true]) {
  test(
    persistent
      ? 'offers a retry when a route chunk stays unavailable'
      : 'keeps the home route reachable after one failed module hint',
    async ({ page }) => {
      await page.addInitScript(() => {
        localStorage.setItem('legalDisclaimerAcceptedAt', new Date().toISOString());
      });
      let requests = 0;
      let navigations = 0;
      let unavailable = true;
      page.on('request', (request) => {
        if (request.isNavigationRequest() && request.frame() === page.mainFrame()) navigations++;
      });
      // A shared dependency of the home route, fetched by both the hint and the import.
      await page.route('**/assets/refresh-cw-*.js', async (route) => {
        requests++;
        if (!unavailable || (!persistent && requests > 1)) return route.continue();
        // Keep the hint in flight until the import joins it.
        await new Promise((resolve) => setTimeout(resolve, 180));
        await route.fulfill({ status: 503, headers: { 'Cache-Control': 'no-store' }, body: '' });
      });
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      const home = page.getByRole('link', { name: 'Open settings' });
      const retry = page.getByRole('button', { name: 'Try again', exact: true });
      // WebKit can reuse the failed hint even after the existing automatic reload.
      await expect(persistent ? retry : home.or(retry)).toBeVisible({ timeout: 15000 });
      expect(requests).toBeGreaterThan(0);
      // The app and router each have a one-shot reload guard.
      expect(navigations).toBeGreaterThanOrEqual(2);
      expect(navigations).toBeLessThanOrEqual(3);
      if (await retry.isVisible()) {
        const beforeRetry = navigations;
        await expect(page.getByRole('alert')).toHaveText('The page could not load.');
        unavailable = false;
        await retry.click();
        await expect(home).toBeVisible({ timeout: 15000 });
        expect(navigations).toBe(beforeRetry + 1);
      }
      expect(requests).toBeGreaterThan(1);
    },
  );
}
