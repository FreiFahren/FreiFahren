import { expect, test } from '@playwright/test';

test.skip(!process.env.PREVIEW_URL, 'Requires an isolated preview or local frontend');

test.use({
  locale: 'en-US',
  permissions: ['geolocation'],
  geolocation: { latitude: 52.52, longitude: 13.4 },
});

for (const { width, height, rows } of [
  { width: 390, height: 844, rows: 5 },
  { width: 320, height: 568, rows: 3 },
]) {
  test(`station search keeps ${rows} results above the keyboard at ${width}×${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const stations = Object.fromEntries(
      Array.from({ length: 20 }, (_, index) => [
        index,
        {
          name: `Station ${index}`,
          coordinates: { latitude: 52.52, longitude: 13.4 },
          lines: ['L1'],
        },
      ]),
    );
    await page.route('**/transit/stations*', (route) => route.fulfill({ json: stations }));
    await page.route('**/transit/lines*', (route) =>
      route.fulfill({
        json: [
          {
            id: 'L1',
            key: 'L1',
            name: 'L1',
            type: 'subway',
            transportMode: 'subway',
            isCircular: false,
            color: '#123456',
            stations: Object.keys(stations),
          },
        ],
      }),
    );
    await page.goto('/report', { waitUntil: 'domcontentloaded' });
    const search = page.getByPlaceholder('Search station…');
    const submit = page.getByRole('button', { name: 'Submit report' });
    await expect(page.getByRole('button', { name: 'L1' })).toBeVisible();
    await search.fill('Station');
    await expect(submit).toBeVisible();

    // Playwright focuses inputs without opening a software keyboard.
    const resizeKeyboard = (height: number) =>
      page.evaluate((height) => {
        const viewport = window.visualViewport!;
        Object.defineProperty(viewport, 'height', {
          configurable: true,
          value: window.innerHeight - height,
        });
        viewport.dispatchEvent(new Event('resize'));
      }, height);

    const keyboardHeight = 300;
    const expectUsableResults = async () => {
      await expect(submit).toBeHidden();
      await expect(page.locator('footer')).toBeHidden();
      await expect(search).toBeInViewport({ ratio: 1 });
      const lastRow = page.getByRole('button', { name: /^Station \d+$/ }).nth(rows - 1);
      await expect(lastRow).toBeInViewport({ ratio: 1 });
      expect(
        await lastRow.evaluate((row) => row.getBoundingClientRect().bottom),
      ).toBeLessThanOrEqual(height - keyboardHeight);
    };

    await resizeKeyboard(keyboardHeight);
    await expectUsableResults();
    await resizeKeyboard(0);
    await expect(search).toBeFocused();
    await expect(submit).toBeVisible();

    // WebKit can switch between equal browser and native insets without resizing the form.
    await resizeKeyboard(keyboardHeight);
    await expect(submit).toBeHidden();
    await page.evaluate(async (height) => {
      const viewport = window.visualViewport!;
      Reflect.deleteProperty(viewport, 'height');
      viewport.dispatchEvent(new Event('resize'));
      document.documentElement.style.setProperty('--keyboard-inset', `${height}px`);
      // Check the rendered frame after both signals have been processed.
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    }, keyboardHeight);
    await expectUsableResults();
    await page.evaluate(() => document.documentElement.style.removeProperty('--keyboard-inset'));
    await expect(submit).toBeVisible();
  });
}
