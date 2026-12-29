import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

test.skip(!process.env.PREVIEW_URL || !process.env.PREVIEW_API_URL, 'Requires an isolated preview');
const api = process.env.PREVIEW_API_URL!;
const isBatch = (url: string) => new URL(url).pathname === '/v0/insights/lines';
const isSingle = (url: string) => new URL(url).pathname.startsWith('/v0/insights/lines/');

async function stationFixture(request: APIRequestContext, city: string) {
  const [stationsResponse, linesResponse] = await Promise.all([
    request.get(`${api}/v0/transit/stations?city=${city}`),
    request.get(`${api}/v0/transit/lines?city=${city}`),
  ]);
  expect(stationsResponse.ok()).toBe(true);
  expect(linesResponse.ok()).toBe(true);
  const stations = (await stationsResponse.json()) as Record<
    string,
    { name: string; lines: string[] }
  >;
  const lines = (await linesResponse.json()) as Array<{ id: string; name: string }>;
  const nameById = new Map(lines.map((line) => [line.id, line.name]));
  const candidates = Object.entries(stations).map(([id, station]) => ({
    id,
    name: station.name,
    names: [
      ...new Set(
        station.lines.map((id) => nameById.get(id)).filter((name): name is string => !!name),
      ),
    ],
  }));
  candidates.sort((a, b) => b.names.length - a.names.length);
  expect(candidates[0].names.length).toBeGreaterThan(1);
  return candidates[0];
}

// Empty ranges use request time for both bounds; only historical timestamps must agree.
function historicalData(insight: Record<string, unknown>) {
  const data = structuredClone(insight) as {
    profile: { metric: { range: { start?: string; end?: string } } };
    hotspots: { metric: { range: { start?: string; end?: string } } };
  };
  for (const section of [data.profile, data.hotspots]) {
    const { range } = section.metric;
    if (range.start === range.end) delete range.start;
    delete range.end;
  }
  return data;
}

for (const city of [
  'berlin',
  'hamburg',
  'leipzig',
  'munich',
  'cologne',
  'nuremberg',
  'hannover',
  'duesseldorf',
  'dresden',
  'karlsruhe',
  'frankfurt',
  'stuttgart',
  'potsdam',
]) {
  test(`${city}: batch matches individual lines`, { tag: '@api' }, async ({ request }) => {
    const station = await stationFixture(request, city);
    const batch = await request.get(
      `${api}/v0/insights/lines?names=${encodeURIComponent(station.names.sort().join(','))}&city=${city}`,
    );
    expect(batch.ok()).toBe(true);
    expect(batch.headers()['cache-control']).toBe('public, max-age=0, must-revalidate');
    const insights = await batch.json();
    expect(insights).toHaveLength(station.names.length);
    for (const insight of insights) {
      const single = await request.get(
        `${api}/v0/insights/lines/${encodeURIComponent(insight.line.name)}?city=${city}`,
      );
      expect(single.ok()).toBe(true);
      expect(historicalData(insight)).toEqual(historicalData(await single.json()));
    }
  });
}

async function openStation(page: Page, id: string) {
  await page.addInitScript(() =>
    localStorage.setItem('legalDisclaimerAcceptedAt', new Date().toISOString()),
  );
  await page.goto(`/station/${id}?city=berlin`, { waitUntil: 'domcontentloaded' });
}

test('one preload serves every line, warm navigation and returning to the station', async ({
  page,
  request,
}) => {
  // Three round trips share one browser session and one preload on the CI runner.
  test.setTimeout(120_000);
  const station = await stationFixture(request, 'berlin');
  const batches: string[] = [];
  const singles: string[] = [];
  page.on('request', (request) => {
    if (isBatch(request.url())) batches.push(request.url());
    if (isSingle(request.url())) singles.push(request.url());
  });
  const batch = page.waitForResponse((response) => isBatch(response.url()));
  await openStation(page, station.id);
  expect((await batch).ok()).toBe(true);
  await expect(page.getByRole('heading', { name: station.name, exact: true })).toBeVisible();
  for (const name of station.names.slice(0, 3)) {
    await page.locator(`a[href^="/line/${encodeURIComponent(name)}?"]`).click();
    await expect(page.locator('#line-typical-activity-heading')).toBeVisible();
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    await page.goBack();
    await expect(page.getByRole('heading', { name: station.name, exact: true })).toBeVisible();
  }
  expect(batches).toHaveLength(1);
  expect(singles).toHaveLength(0);
});

test('navigation during an unfinished preload reuses the in-flight request', async ({
  page,
  request,
}) => {
  const station = await stationFixture(request, 'berlin');
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const singles: string[] = [];
  page.on('request', (request) => {
    if (isSingle(request.url())) singles.push(request.url());
  });
  await page.route('**/v0/insights/lines?**', async (route) => {
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  await openStation(page, station.id);
  const name = station.names[0];
  await page.locator(`a[href^="/line/${encodeURIComponent(name)}?"]`).click();
  await expect(page.locator('[aria-busy="true"]')).toBeVisible();
  // Wait for delivery of the held batch separately from rendering the line details.
  const delivered = page.waitForResponse((response) => isBatch(response.url()));
  release();
  expect((await delivered).ok()).toBe(true);
  await expect(page.locator('#line-typical-activity-heading')).toBeVisible({ timeout: 15_000 });
  expect(singles).toHaveLength(0);
});

test('a failed batch retries and leaves line navigation usable', async ({ page, request }) => {
  const station = await stationFixture(request, 'berlin');
  await page.route('**/v0/insights/lines?**', (route) =>
    route.fulfill({ status: 503, body: '{}' }),
  );
  const recovered = page.waitForResponse((response) => isSingle(response.url()) && response.ok());
  await openStation(page, station.id);
  await recovered;
  await page.locator(`a[href^="/line/${encodeURIComponent(station.names[0])}?"]`).click();
  await expect(page.locator('#line-typical-activity-heading')).toBeVisible();
});
