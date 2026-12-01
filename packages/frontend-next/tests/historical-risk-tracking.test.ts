import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { linesNotYetTrackedThisHour } from '../src/lib/historical-risk-tracking';

const start = Date.UTC(2026, 0, 1, 12, 10);
const minute = 60_000;

describe('historical risk tracking', () => {
  let items: Map<string, string>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(start);
    items = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => items.set(key, value),
      removeItem: (key: string) => items.delete(key),
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('reports each line once per hour', () => {
    expect(linesNotYetTrackedThisHour(['U8', 'S1'])).toEqual(['U8', 'S1']);
    expect(linesNotYetTrackedThisHour(['U8', 'S1'])).toEqual([]);
  });

  it('reports only the lines that are new this hour', () => {
    linesNotYetTrackedThisHour(['U8']);
    vi.setSystemTime(start + 20 * minute);
    expect(linesNotYetTrackedThisHour(['U8', 'S1'])).toEqual(['S1']);
  });

  it('reports the same lines again in the next hour', () => {
    linesNotYetTrackedThisHour(['U8', 'S1']);
    vi.setSystemTime(start + 60 * minute);
    expect(linesNotYetTrackedThisHour(['U8', 'S1'])).toEqual(['U8', 'S1']);
  });

  it('starts over when the stored value is unreadable', () => {
    items.set('trackedHistoricalRiskLines', '{not json');
    expect(linesNotYetTrackedThisHour(['U8'])).toEqual(['U8']);
  });
});
