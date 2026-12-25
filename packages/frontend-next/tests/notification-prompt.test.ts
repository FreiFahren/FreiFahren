import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  hasNewReportSince,
  markPromptShownToday,
  promptShownToday,
  shouldShowNotificationPrompt,
} from '../src/lib/notification-prompt';

const since = Date.parse('2026-12-20T16:00:00.000Z');

describe('hasNewReportSince', () => {
  it('counts a real report that arrived after the app became visible', () => {
    expect(
      hasNewReportSince([{ timestamp: '2026-12-20T16:00:01.000Z', isPredicted: false }], since),
    ).toBe(true);
  });

  it('ignores predicted reports and reports from before the visible session', () => {
    expect(
      hasNewReportSince(
        [
          { timestamp: '2026-12-20T16:00:01.000Z', isPredicted: true },
          { timestamp: '2026-12-20T15:59:59.000Z', isPredicted: false },
          { timestamp: '2026-12-20T16:00:00.000Z', isPredicted: false },
        ],
        since,
      ),
    ).toBe(false);
  });
});

describe('shouldShowNotificationPrompt', () => {
  const ready = {
    notificationsEnabled: true,
    standalone: true,
    status: 'off' as const,
    dismissed: false,
    recentReport: true,
    ready: true,
  };

  it('shows only when every condition holds', () => {
    expect(shouldShowNotificationPrompt(ready)).toBe(true);
  });

  it.each([
    { notificationsEnabled: false },
    { standalone: false },
    { status: 'on' as const },
    { status: 'blocked' as const },
    { status: 'install_required' as const },
    { status: 'unsupported' as const },
    { dismissed: true },
    { recentReport: false },
    { ready: false },
  ])('hides when %o', (override) => {
    expect(shouldShowNotificationPrompt({ ...ready, ...override })).toBe(false);
  });
});

describe('rememberRecentReports', () => {
  beforeEach(() => {
    const stored = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
      removeItem: (key: string) => stored.delete(key),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  const openAt = async (iso: string) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(iso));
    vi.resetModules();
    return import('../src/lib/notification-prompt');
  };

  it('counts a report that arrives while the app is open', async () => {
    const prompt = await openAt('2026-12-20T16:00:00.000Z');
    expect(
      prompt.rememberRecentReports([{ timestamp: '2026-12-20T16:00:05.000Z', isPredicted: false }]),
    ).toBe(true);
    expect(prompt.sawRecentReportInVisibleSession()).toBe(true);
  });

  it('ignores other reports from before the app was opened', async () => {
    const prompt = await openAt('2026-12-20T16:00:00.000Z');
    expect(
      prompt.rememberRecentReports([{ timestamp: '2026-12-20T15:59:00.000Z', isPredicted: false }]),
    ).toBe(false);
  });

  it('counts a report sent from this device shortly before opening', async () => {
    const prompt = await openAt('2026-12-20T16:00:00.000Z');
    prompt.rememberOwnReport(Date.parse('2026-12-20T15:50:00.000Z'));
    expect(prompt.rememberRecentReports([])).toBe(true);
  });

  it('ignores a report from this device older than 15 minutes', async () => {
    const prompt = await openAt('2026-12-20T16:00:00.000Z');
    prompt.rememberOwnReport(Date.parse('2026-12-20T15:44:59.000Z'));
    expect(prompt.rememberRecentReports([])).toBe(false);
  });
});

describe('promptShownToday', () => {
  beforeEach(() => {
    const stored = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
      removeItem: (key: string) => stored.delete(key),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('is false until the prompt has been tracked', () => {
    expect(promptShownToday(new Date(2026, 11, 20, 16, 0, 0))).toBe(false);
  });

  it('stays true later the same calendar day', () => {
    markPromptShownToday(new Date(2026, 11, 20, 9, 0, 0));
    expect(promptShownToday(new Date(2026, 11, 20, 21, 0, 0))).toBe(true);
  });

  it('is false again on the next calendar day', () => {
    markPromptShownToday(new Date(2026, 11, 20, 23, 0, 0));
    expect(promptShownToday(new Date(2026, 11, 21, 0, 30, 0))).toBe(false);
  });
});
