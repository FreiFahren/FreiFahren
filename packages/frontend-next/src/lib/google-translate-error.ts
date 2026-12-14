import type { ErrorEvent } from '@sentry/react';

// TE_20261209, in Sentry's oldest-first order. A new Translate build should
// reach Sentry until we can verify its stack against the same reproduction.
const pair = 'Bk@236:70 Dk@236:427 ';
const lookup = 'Bk@236:70 Dk@236:401 ?@206:51 ?@199:39 ?@196:249';
const translateStacks = new Set([
  pair.repeat(22) + lookup + ' ?@199:68',
  'Dk@236:427 ' + pair.repeat(22) + lookup,
]);

export function isGoogleTranslateOverflow(event: ErrorEvent): boolean {
  const exceptions = event.exception?.values;
  if (exceptions?.length !== 1) return false;

  const [error] = exceptions;
  if (
    error.type !== 'RangeError' ||
    error.value !== 'Maximum call stack size exceeded.' ||
    error.mechanism?.type !== 'auto.browser.global_handlers.onerror' ||
    error.mechanism.handled !== false ||
    !/\b(iPhone|iPad|iPod)\b/.test(navigator.userAgent) ||
    !/\b(CriOS|GSA)\//.test(navigator.userAgent)
  )
    return false;

  // Injected frames point to the original document, which can differ from
  // the current route after SPA navigation. Never discard a bundle frame.
  const frames = error.stacktrace?.frames;
  if (frames?.length !== 50) return false;
  const source = frames[0].filename;
  if (!source?.startsWith(window.location.origin + '/')) return false;
  const path = source.slice(window.location.origin.length).split(/[?#]/)[0];
  if (
    path.includes('.') ||
    path.startsWith('/assets/') ||
    frames.some((f) => f.filename !== source)
  )
    return false;

  const stack = frames.map((f) => `${f.function}@${f.lineno}:${f.colno}`).join(' ');
  return translateStacks.has(stack);
}
