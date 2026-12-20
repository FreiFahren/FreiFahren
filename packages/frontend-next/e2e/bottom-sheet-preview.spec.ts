import { expect, test } from '@playwright/test';

test.skip(!process.env.PREVIEW_URL, 'Requires an isolated preview or local frontend');

test.beforeEach(async ({ page }) => {
  await page.route('**/*', (route) =>
    ['GET', 'HEAD'].includes(route.request().method()) ? route.continue() : route.abort(),
  );
});

for (const keyboard of [0, 280]) {
  test(`settings sheet stays usable with a ${keyboard}px keyboard inset`, async ({
    page,
    context,
    browserName,
    isMobile,
  }) => {
    const width = isMobile ? 390 : 1024;
    const height = 400 + keyboard;
    const topInset = isMobile && browserName === 'chromium' ? 59 : 0;
    await page.setViewportSize({ width, height });
    if (topInset) {
      const session = await context.newCDPSession(page);
      await session.send('Emulation.setSafeAreaInsetsOverride', {
        insets: { top: topInset, bottom: 34, left: 0, right: 0 },
      });
    }
    await page.goto('/settings');
    const heading = page.getByRole('heading', { name: 'Settings', exact: true });
    const sheet = page.locator('[data-slot="card"]').filter({ has: heading });
    await expect(heading).toBeVisible();
    await page.evaluate((px) => {
      document.documentElement.style.setProperty('--keyboard-inset', `${px}px`);
    }, keyboard);

    const sheetWidth = isMobile ? width : 448;
    await expect
      .poll(
        () =>
          sheet.evaluate((el) => {
            const { x, width, bottom } = el.getBoundingClientRect();
            return [x, width, Math.round(bottom)];
          }),
        // A single layout read can exceed five seconds while the map initializes on CI.
        { timeout: 15_000 },
      )
      .toEqual([(width - sheetWidth) / 2, sheetWidth, height - keyboard]);

    const close = sheet.getByRole('button', { name: 'Close', exact: true });
    expect((await close.boundingBox())!.y).toBeGreaterThanOrEqual(topInset);
    await close.click({ trial: true });
    await sheet.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    expect(await sheet.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await close.click();
    await page.waitForURL('**/');
  });
}
