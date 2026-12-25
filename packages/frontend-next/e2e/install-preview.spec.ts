import { expect, test } from '@playwright/test';

test.skip(!process.env.PREVIEW_URL, 'Requires an isolated preview or local frontend');

test.use({
  userAgent:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 Version/27.0 Mobile/15E148 Safari/604.1',
  locale: 'de-DE',
  viewport: { width: 320, height: 568 },
});
test.beforeEach(async ({ page }) => {
  await page.addInitScript(
    (acceptedAt) => localStorage.setItem('legalDisclaimerAcceptedAt', acceptedAt),
    new Date().toISOString(),
  );
});

test('complete the manual installation guide from the banner', async ({ page }) => {
  let releaseImage!: () => void;
  const holdImage = new Promise<void>((resolve) => {
    releaseImage = resolve;
  });
  await page.route('**/install/map.jpg', async (route) => {
    await holdImage;
    await route.continue();
  });
  await page.goto('/');
  const banner = page.getByRole('button', { name: 'Installieren', exact: true });
  await banner.click();
  const guide = page.getByRole('dialog');
  await expect(guide).toBeVisible();
  const before = await guide.boundingBox();
  releaseImage();
  await guide
    .locator('img[src="/install/map.jpg"]')
    .evaluate((img: HTMLImageElement) => img.decode());
  expect(await guide.boundingBox()).toEqual(before);
  await guide.getByRole('button', { name: /Gerät und Browser ändern/ }).click();
  await page.getByRole('menuitemradio', { name: 'Android Firefox' }).click();
  await expect(guide.getByRole('heading', { name: /^Schritt 1 von 3/ })).toBeVisible();
  const footer = guide.locator('footer');
  const controls = await footer.boundingBox();
  for (const step of [2, 3]) {
    await guide.getByRole('button', { name: 'Weiter' }).click();
    await expect(
      guide.getByRole('heading', { name: new RegExp(`^Schritt ${step} von 3`) }),
    ).toBeVisible();
    expect(await guide.boundingBox()).toEqual(before);
    expect(await footer.boundingBox()).toEqual(controls);
    expect(await guide.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);
  }
  await guide.getByRole('button', { name: 'Wiederholen' }).click();
  await expect(guide.getByRole('heading', { name: /^Schritt 1 von 3/ })).toBeVisible();
  await expect(guide.getByRole('button', { name: /Android Firefox/ })).toBeVisible();
  expect(await guide.boundingBox()).toEqual(before);
  await guide.getByRole('button', { name: 'Schließen' }).click();
  await expect(guide).toBeHidden();
  await expect(banner).toBeHidden();
});

test('dismissing the banner keeps it hidden after reload', async ({ page }) => {
  // Pause before navigation. The stats toast expires after seven seconds, and
  // a busy browser can miss a pause scheduled between layout measurements.
  const now = Date.now();
  await page.clock.install({ time: new Date(now - 60_000) });
  await page.clock.pauseAt(new Date(now));
  await page.route('**/v0/reports?**', (route) =>
    route.fulfill({
      json: [
        {
          timestamp: new Date(now - 60_000).toISOString(),
          stationId: 'demo',
          lineId: null,
          directionId: null,
          isPredicted: false,
          expiresAt: new Date(now - 1000).toISOString(),
        },
      ],
    }),
  );
  // The toast needs both history slices. Keep startup outside the render check
  // so the paused clock can advance after the last response reaches the page.
  const history = [1, 23].map((hours) =>
    page.waitForResponse(async (response) => {
      const { pathname, searchParams } = new URL(response.url());
      if (pathname !== '/v0/reports' || searchParams.get('mode') !== 'history') return false;
      const span = Date.parse(searchParams.get('to')!) - Date.parse(searchParams.get('from')!);
      return span === hours * 3_600_000 && response.ok() && (await response.finished()) === null;
    }),
  );
  await Promise.all([page.goto('/', { waitUntil: 'domcontentloaded' }), ...history]);
  const bubble = page.getByRole('status').filter({ has: page.locator('a[href*="reports"]') });
  // The first tick also runs map startup work. On a busy runner that alone can
  // consume the assertion timeout before the toast is checked even once.
  await page.clock.runFor(50);
  await expect
    .poll(async () => {
      if (await bubble.isVisible()) return true;
      await page.clock.runFor(50);
      return bubble.isVisible();
    })
    .toBe(true);
  async function reportGap() {
    const [search, stats, settings, risk] = await Promise.all([
      page.getByRole('textbox').first().boundingBox(),
      bubble.boundingBox(),
      page.getByRole('link', { name: 'Einstellungen öffnen' }).boundingBox(),
      page
        .getByRole('button', { name: /Risiko/ })
        .first()
        .boundingBox(),
    ]);
    if (!search || !stats || !settings || !risk) throw new Error('Missing map controls');
    expect(stats.x).toBeGreaterThan(settings.x + settings.width);
    expect(stats.x + stats.width).toBeLessThan(risk.x);
    return stats.y - search.y - search.height;
  }
  const dismiss = page.getByRole('button', { name: 'Installationshinweis ausblenden' });
  await expect(dismiss).toBeVisible();
  const gap = await reportGap();
  expect(gap).toBeGreaterThan(0);
  await dismiss.click();
  await expect(dismiss).toBeHidden();
  expect(await reportGap()).toBe(gap);
  await page.clock.resume();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('link', { name: 'Einstellungen öffnen' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Installieren', exact: true })).toBeHidden();
});

test('reopen a dismissed guide from settings', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Installieren', exact: true }).click();
  const guide = page.getByRole('dialog');
  await guide.getByRole('button', { name: 'Schließen' }).click();
  await page.getByRole('link', { name: 'Einstellungen öffnen' }).click();
  await page.getByRole('button', { name: 'FreiFahren als App installieren' }).click();
  await expect(guide.getByRole('heading', { name: 'FreiFahren installieren' })).toBeVisible();
});
