import type { ErrorEvent, StackFrame } from '@sentry/react';

type DocumentFrame = StackFrame & { filename: string; lineno: number; colno: number };

function isDocumentFrame(frame: StackFrame): frame is DocumentFrame {
  const { filename, lineno, colno } = frame;
  if (!filename?.startsWith(window.location.origin + '/') || !lineno || !colno) return false;
  const path = filename.slice(window.location.origin.length).split(/[?#]/)[0];
  return /^\/[\w/-]*$/.test(path) && !path.startsWith('/assets/');
}

// Translate renames these functions between builds. Both recurse on the same
// minified line, then one calls a helper from an earlier column on that line.
function hasTranslateRecursion(frames: DocumentFrame[]): boolean {
  // The SDK lists the oldest calls first. Require at least 15 complete pairs
  // before the call into Translate's anonymous protobuf helpers.
  const helperStart = frames.findIndex((frame) => frame.function === '?');
  const lastCall = helperStart - 1;
  if (lastCall < 30) return false;
  const helpers = frames.slice(helperStart);
  if (helpers.length < 2 || helpers.length > 4) return false;

  const [first, second] = frames;
  const minifiedName = /^[a-zA-Z_$][\w$]{0,2}$/;
  if (
    !minifiedName.test(first.function ?? '') ||
    !minifiedName.test(second.function ?? '') ||
    first.function === second.function ||
    first.colno === second.colno
  ) {
    return false;
  }

  for (let i = 0; i <= lastCall; i++) {
    const frame = frames[i];
    const expected = i % 2 === 0 ? first : second;
    if (
      frame.filename !== first.filename ||
      frame.function !== expected.function ||
      frame.lineno !== first.lineno
    ) {
      return false;
    }
    if (i === lastCall ? frame.colno >= expected.colno : frame.colno !== expected.colno) {
      return false;
    }
  }

  // After SPA navigation the helpers can point to a different document route.
  return helpers.every(
    (frame) =>
      frame.function === '?' &&
      frame.filename === helpers[0].filename &&
      frame.lineno < first.lineno,
  );
}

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

  const frames = error.stacktrace?.frames;
  return !!frames && frames.every(isDocumentFrame) && hasTranslateRecursion(frames);
}
