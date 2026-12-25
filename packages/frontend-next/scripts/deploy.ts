import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';

function entry(html: string) {
  const path = html.match(/src="\/(assets\/index-[\w-]+\.js)"/)?.[1];
  if (!path) throw new Error('Missing app entry');
  return path;
}

// Workbox already lists lazy chunks that are invisible in index.html. Its list
// describes one build, so inherited files drop out again on the next release.
function bundles(sw: string) {
  const runtime = sw.match(/"\.\/(workbox-[\w-]+)"/)?.[1];
  if (!runtime) throw new Error('Missing Workbox runtime');
  return new Set([
    runtime + '.js',
    ...Array.from(sw.matchAll(/url:"(assets\/[\w.-]+\.[\w]+)"/g), (match) => match[1]),
  ]);
}

async function live(path: string) {
  const response = await fetch('https://app.freifahren.org/' + path, {
    redirect: 'error',
    headers: { 'Cache-Control': 'no-cache' },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok || (path && response.headers.get('content-type')?.includes('text/html'))) {
    throw new Error('Unexpected production response for /' + path + ' (' + response.status + ')');
  }
  return Buffer.from(await response.arrayBuffer());
}

export async function deploy(
  dir: string,
  publish: () => void,
  wait: (ms: number) => Promise<void> = sleep,
) {
  const shell = ['index.html', 'sw.js', 'manifest.webmanifest'];
  const next = shell.map((file) => readFileSync(dir + '/' + file));
  const nextEntry = entry(next[0].toString());
  const listed = bundles(next[1].toString());
  if (!listed.has(nextEntry)) throw new Error('Missing app entry in precache');
  for (const name of readdirSync(dir + '/assets')) {
    if (/\.(js|css)$/.test(name) && !listed.has('assets/' + name))
      throw new Error('Not precached: ' + name);
  }

  const previous = await Promise.all([live(''), live('sw.js'), live('manifest.webmanifest')]);
  const oldEntry = entry(previous[0].toString());
  const old = bundles(previous[1].toString());
  if (!old.has(oldEntry)) throw new Error('Production HTML and service worker disagree');
  const missing = [...old].filter((path) => !existsSync(dir + '/' + path));
  for (let i = 0; i < missing.length; i += 6) {
    await Promise.all(
      missing
        .slice(i, i + 6)
        .map(async (path) => writeFileSync(dir + '/' + path, await live(path))),
    );
  }

  // Keep the old shell live until both versions can serve the new chunks.
  shell.forEach((file, i) => writeFileSync(dir + '/' + file, previous[i]));
  publish();
  await wait(120_000);
  if (
    entry((await live('')).toString()) !== oldEntry ||
    !(await live(nextEntry)).equals(readFileSync(dir + '/' + nextEntry))
  ) {
    throw new Error('Staged release failed verification');
  }
  shell.forEach((file, i) => writeFileSync(dir + '/' + file, next[i]));
  publish();
}

if (import.meta.main) {
  await deploy('dist', () =>
    execFileSync('bunx', ['wrangler@latest', 'deploy'], { stdio: 'inherit' }),
  );
}
