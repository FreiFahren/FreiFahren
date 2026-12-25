import { HttpError } from './client';

export function retryReportRead(failures: number, error: Error) {
  if (!(error instanceof HttpError) || error.status !== 503) return failures < 3;
  // Use TanStack’s one- and two-second delays. Leave longer outages to the next refresh.
  return failures < 2 && (error.retryAfterMs ?? 0) <= 1000;
}
