import { expect, type Locator, type Page, test } from '@playwright/test';

test.skip(!process.env.PREVIEW_URL, 'Requires an isolated preview or local frontend');

test.use({
  // Keep the reports fixture in control of requests after the PWA reload.
  serviceWorkers: 'block',
  userAgent:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 Version/27.0 Mobile/15E148 Safari/604.1',
  locale: 'de-DE',
  viewport: { width: 320, height: 568 },
});

async function acceptDisclaimer(page: Page) {
  await page.addInitScript(
    (acceptedAt) => localStorage.setItem('legalDisclaimerAcceptedAt', acceptedAt),
    new Date().toISOString(),
  );
}

test('complete the manual installation guide from the banner', async ({ page }) => {
  await acceptDisclaimer(page);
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

async function mockReports(page: Page) {
  const now = Date.now();
  const report = (hoursAgo: number) => ({
    timestamp: new Date(now - hoursAgo * 3_600_000).toISOString(),
    stationId: 'demo',
    lineId: null,
    directionId: null,
    isPredicted: false,
    expiresAt: new Date(now - 1000).toISOString(),
  });
  let olderRequests = 0;
  await page.route('**/v0/reports?**', (route) => {
    const params = new URL(route.request().url()).searchParams;
    if (params.get('mode') === 'live') return route.fulfill({ json: [] });
    const hours = Math.round(
      (Date.parse(params.get('to')!) - Date.parse(params.get('from')!)) / 3_600_000,
    );
    if (hours === 1) return route.fulfill({ json: [report(0.5)] });
    if (hours === 23) return route.fulfill({ json: [report(23.5)] });
    expect(hours).toBe(145);
    olderRequests++;
    return route.fulfill({
      json: [report(23.5), report(48), { ...report(72), isPredicted: true }],
    });
  });
  return () => olderRequests;
}

async function setupStats(page: Page) {
  const olderRequests = await mockReports(page);
  // Keep the seven-second popup visible while slow runners measure the controls.
  const now = Date.now();
  await page.clock.install({ time: now - 60_000 });
  await page.clock.pauseAt(now);
  async function waitForVisible(locator: Locator) {
    // Advance React Query's scheduled updates while waiting for the mocked responses.
    await expect
      .poll(
        async () => {
          await page.clock.runFor(50);
          return locator.isVisible();
        },
        { timeout: 15_000, intervals: [100] },
      )
      .toBe(true);
  }
  function expectCount(name: string) {
    return waitForVisible(page.getByRole('status').getByRole('link', { name, exact: true }));
  }
  return { olderRequests, expectCount, waitForVisible };
}

test('map statistics wait for disclaimer acceptance even after seven seconds', async ({ page }) => {
  const { olderRequests, expectCount, waitForVisible } = await setupStats(page);
  await page.goto('/');
  const confirm = page.getByRole('button', { name: 'Ich bestätige' });
  await waitForVisible(confirm);
  const popup = page.getByRole('status').getByRole('link');
  await page.clock.fastForward(2_000);
  expect(await popup.count()).toBe(0);
  await page.clock.fastForward(6_000);
  await expect(confirm).toBeVisible();
  await expect(popup).toHaveCount(0);
  expect(olderRequests()).toBe(0);

  await confirm.click();
  await expectCount('2 Meldungen heute in Berlin');
  await page.clock.fastForward(3_500);
  await expectCount('3 Meldungen in den letzten 7 Tagen');
});

test('dismissing the banner keeps it hidden after reload', async ({ page }) => {
  await acceptDisclaimer(page);
  const { olderRequests, expectCount } = await setupStats(page);
  await page.goto('/', { waitUntil: 'domcontentloaded' });
  const popup = page.getByRole('status').getByRole('link');
  await expectCount('2 Meldungen heute in Berlin');
  await popup.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((animation) => animation.finished));
  });

  async function controlsGap() {
    const [search, stats, settings, risk] = await Promise.all([
      page.getByRole('textbox').first().boundingBox(),
      popup.boundingBox(),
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
  const gap = await controlsGap();
  expect(gap).toBeGreaterThan(0);
  await dismiss.click();
  await expect(dismiss).toBeHidden();
  expect(await controlsGap()).toBe(gap);
  const before = await popup.boundingBox();
  await page.clock.fastForward(3_500);
  await expectCount('3 Meldungen in den letzten 7 Tagen');
  expect(await popup.boundingBox()).toEqual(before);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expectCount('2 Meldungen heute in Berlin');
  await expect(page.getByRole('link', { name: 'Einstellungen öffnen' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Installieren', exact: true })).toBeHidden();
  await page.clock.fastForward(3_500);
  await expectCount('3 Meldungen in den letzten 7 Tagen');
  expect(olderRequests()).toBe(1);
});

test('reopen a dismissed guide from settings', async ({ page }) => {
  await acceptDisclaimer(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Installieren', exact: true }).click();
  const guide = page.getByRole('dialog');
  await guide.getByRole('button', { name: 'Schließen' }).click();
  await page.getByRole('link', { name: 'Einstellungen öffnen' }).click();
  await page.getByRole('button', { name: 'FreiFahren als App installieren' }).click();
  await expect(guide.getByRole('heading', { name: 'FreiFahren installieren' })).toBeVisible();
});
