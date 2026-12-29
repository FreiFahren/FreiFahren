import { currentCitySlug } from '@/lib/city';
import { requireEnv } from '@/lib/utils';

function resolveApiUrl(configured: string): string {
  if (!import.meta.env.DEV || typeof window === 'undefined') return configured;
  try {
    const url = new URL(configured);
    url.hostname = window.location.hostname;
    return url.origin;
  } catch {
    return configured;
  }
}

export const API_URL = resolveApiUrl(requireEnv('VITE_API_URL'));

export class HttpError extends Error {
  readonly status: number;
  readonly retryAfterMs?: number;

  constructor(path: string, status: number, retryAfter?: string | null) {
    super(`Request to ${path} failed: ${status}`);
    this.name = 'HttpError';
    this.status = status;
    const seconds = Number(retryAfter);
    if (status === 503 && Number.isInteger(seconds) && seconds > 0) {
      this.retryAfterMs = seconds * 1000;
    }
  }
}

export async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  // Every API call carries the resolved city so the worker scopes it to the right DB/cache.
  const url = new URL(`${API_URL}${path}`);
  url.searchParams.set('city', currentCitySlug);
  const response = await fetch(url, init);
  if (!response.ok) {
    throw new HttpError(path, response.status, response.headers.get('Retry-After'));
  }
  return response.json();
}

// For requests that others wait for: the browser's own limit can be minutes.
export async function fetchJsonWithTimeout<T>(path: string, init?: RequestInit): Promise<T> {
  // AbortSignal.timeout is newer than our browser floor.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    return await fetchJson<T>(path, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}
