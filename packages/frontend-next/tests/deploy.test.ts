import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { afterEach, expect, it, vi } from 'vitest';
import { deploy } from '../scripts/deploy';

function build(id: string): Record<string, string> {
  const files = [
    'assets/index-' + id + '.js',
    'assets/lazy-' + id + '.js',
    'assets/page-' + id + '.css',
  ];
  return {
    'index.html': '<script type="module" src="/' + files[0] + '"></script>',
    'sw.js':
      'define(["./workbox-' +
      id +
      '"],()=>precacheAndRoute([' +
      files.map((path) => '{url:"' + path + '",revision:null}').join(',') +
      ']))',
    'manifest.webmanifest': id,
    ['workbox-' + id + '.js']: id,
    ...Object.fromEntries(files.map((path) => [path, path])),
  };
}

const old = build('old');
const next = build('new');
const dir = mkdtempSync(tmpdir() + '/release-');
afterEach(() => {
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

function setup() {
  mkdirSync(dir + '/assets', { recursive: true });
  for (const [path, body] of Object.entries(next)) writeFileSync(dir + '/' + path, body);
  const read = (path: string) => readFileSync(dir + '/' + path, 'utf8');
  let live = { ...old };
  const requests = vi.fn(async (url: string) => {
    const body = live[new URL(url).pathname.slice(1) || 'index.html'];
    return body ? new Response(body) : new Response(null, { status: 404 });
  });
  vi.stubGlobal('fetch', requests);
  const publish = vi.fn(() => {
    live = Object.fromEntries(Object.keys({ ...old, ...next }).map((path) => [path, read(path)]));
    return live;
  });
  return { publish, read, requests };
}

it('serves both generations including lazy chunks before switching HTML and the PWA together', async () => {
  const { publish } = setup();
  const wait = vi.fn(async () => {
    expect(publish).toHaveBeenCalledTimes(1);
  });
  await deploy(dir, publish, wait);
  expect(wait).toHaveBeenCalledWith(120_000);
  expect(publish.mock.results.map((result) => result.value)).toEqual([
    { ...next, ...old },
    { ...old, ...next },
  ]);
});

it('keeps the previous shell if the staged entry returns the wrong bytes', async () => {
  const { publish, read, requests } = setup();
  await expect(
    deploy(
      dir,
      () => {
        publish()['assets/index-new.js'] = 'wrong';
      },
      async () => {},
    ),
  ).rejects.toThrow(Error);
  expect(requests).toHaveBeenLastCalledWith(
    expect.stringContaining('/assets/index-new.js'),
    expect.anything(),
  );
  expect(publish).toHaveBeenCalledTimes(1);
  expect(read('index.html')).toBe(old['index.html']);
});

it('stops before publishing if a lazy chunk is absent from the precache', async () => {
  const { publish, requests } = setup();
  writeFileSync(dir + '/sw.js', next['sw.js'].replace('lazy-new.js', 'other.js'));
  await expect(deploy(dir, publish)).rejects.toThrow(Error);
  expect(requests).not.toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
});

it('stops before publishing if a previous chunk falls back to the SPA', async () => {
  const { publish } = setup();
  const original = globalThis.fetch;
  const fallback = vi.fn(
    () => new Response(old['index.html'], { headers: { 'Content-Type': 'text/html' } }),
  );
  vi.stubGlobal('fetch', (url: string) =>
    url.endsWith('lazy-old.js') ? fallback() : original(url),
  );
  await expect(deploy(dir, publish)).rejects.toThrow(Error);
  expect(fallback).toHaveBeenCalled();
  expect(publish).not.toHaveBeenCalled();
});
