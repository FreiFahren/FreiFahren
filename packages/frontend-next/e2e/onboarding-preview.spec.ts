import { expect, test } from '@playwright/test';

test.skip(!process.env.PREVIEW_URL, 'Requires a preview or local frontend');

for (const locale of ['en-US', 'de-DE']) {
  test.describe(locale, () => {
    test.use({ locale, serviceWorkers: 'block' });

    test('first visit keeps the declaration and legal links reachable across rotation', async ({
      page,
    }) => {
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      const dialog = page.getByRole('dialog', { name: /confirm|bestätigen/i });
      await expect(dialog).toBeVisible();

      for (const [width, height] of [
        [390, 663],
        [844, 340],
        [852, 329],
        [390, 663],
      ]) {
        await page.setViewportSize({ width, height });
        await expect(dialog.locator('#onboarding-step-title')).toBeInViewport({ ratio: 1 });
        await expect(dialog.getByRole('button')).toBeInViewport({ ratio: 1 });
        const links = dialog.getByRole('link');
        await expect(links).toHaveCount(2);
        for (const link of await links.all()) await expect(link).toBeInViewport({ ratio: 1 });
        const points = dialog.getByRole('listitem');
        await points.last().scrollIntoViewIfNeeded();
        await expect(points.last()).toBeInViewport();
        await points.first().scrollIntoViewIfNeeded();
        await expect(points.first()).toBeInViewport();
      }
    });
  });
}
