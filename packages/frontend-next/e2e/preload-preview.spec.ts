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
