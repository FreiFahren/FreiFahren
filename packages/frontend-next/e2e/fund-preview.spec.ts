import { expect, test } from '@playwright/test';

test.skip(!process.env.PREVIEW_URL, 'Requires a preview or local frontend');
test.use({ locale: 'en-US', serviceWorkers: 'block' });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('legalDisclaimerAcceptedAt', new Date().toISOString());
    localStorage.setItem('freifahren-session-token', 'test-session');
  });
  await page.route('**/get-session*', (route) =>
    route.fulfill({
      json: {
        session: { id: 'preview-session', userId: 'tester' },
        user: { id: 'tester', name: 'Tester', email: 'tester@example.test' },
      },
    }),
  );
});

test('the map warms member history before the Fund opens', async ({ page }) => {
  await page.route('**/membership', (route) => route.fulfill({ json: { status: 'active' } }));
  let requests = 0;
  await page.route('**/fines', (route) => {
    requests++;
    return route.fulfill({ json: [] });
  });
  const history = page.waitForResponse('**/fines');
  await page.goto('/');
  await (await history).finished();
  await page.locator('a[href="/fund"]').click();
  await expect(page.getByRole('heading', { name: 'No fines yet' })).toBeVisible();
  expect(requests).toBe(1);
});

test('tier selection reuses membership and skips history for a new member', async ({ page }) => {
  let membership = 0;
  let history = 0;
  await page.route('**/membership', (route) => {
    membership++;
    return route.fulfill({ json: { status: 'none' } });
  });
  await page.route('**/fines', (route) => {
    history++;
    return route.fulfill({ json: [] });
  });
  await page.goto('/fund');
  await page.locator('a[href="/fund/join"]').click();
  await expect(page.getByRole('radio')).toHaveCount(3);
  expect(membership).toBe(1);
  expect(history).toBe(0);
});
