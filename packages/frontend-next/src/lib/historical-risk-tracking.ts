import { safeSessionStorage } from '@/lib/safe-storage';

const HOUR_MS = 60 * 60 * 1000;

// Lines already reported this hour, kept in sessionStorage so remounts and reloads don't repeat them.
const TRACKED_HISTORICAL_LINES_KEY = 'trackedHistoricalRiskLines';

export function linesNotYetTrackedThisHour(lines: string[]): string[] {
  const hour = Math.floor(Date.now() / HOUR_MS);
  let tracked: string[] = [];
  try {
    const parsed: unknown = JSON.parse(
      safeSessionStorage.getItem(TRACKED_HISTORICAL_LINES_KEY) ?? 'null',
    );
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'hour' in parsed &&
      parsed.hour === hour &&
      'lines' in parsed &&
      Array.isArray(parsed.lines)
    ) {
      tracked = parsed.lines.filter((line): line is string => typeof line === 'string');
    }
  } catch {
    // Malformed JSON: treat this hour as untracked.
  }
  const fresh = lines.filter((line) => !tracked.includes(line));
  if (fresh.length > 0) {
    safeSessionStorage.setItem(
      TRACKED_HISTORICAL_LINES_KEY,
      JSON.stringify({ hour, lines: [...tracked, ...fresh] }),
    );
  }
  return fresh;
}
