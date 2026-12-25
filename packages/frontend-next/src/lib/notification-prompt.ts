import type { Report } from '@/api/reports';
import type { NotificationStatus } from '@/lib/push-notifications';
import { safeLocalStorage } from '@/lib/safe-storage';

const DISMISSED_KEY = 'freifahren.notificationsPromptDismissed';
const OWN_REPORT_KEY = 'freifahren.notificationsPromptOwnReportAt';
const SHOWN_ON_KEY = 'freifahren.notificationsPromptShownOn';
// Riders often report and close the app at once, so their own report shortly before opening counts too.
export const OWN_REPORT_WINDOW_MS = 15 * 60_000;

let visibleSince = Date.now();
let sawRecentReportThisSession = false;

export function hasNewReportSince(
  reports: readonly Pick<Report, 'timestamp' | 'isPredicted'>[],
  since: number,
): boolean {
  return reports.some(
    (report) => !report.isPredicted && new Date(report.timestamp).getTime() > since,
  );
}

export function shouldShowNotificationPrompt(input: {
  notificationsEnabled: boolean;
  standalone: boolean;
  status: NotificationStatus;
  dismissed: boolean;
  recentReport: boolean;
  ready: boolean;
}): boolean {
  return (
    input.ready &&
    input.notificationsEnabled &&
    input.standalone &&
    input.status === 'off' &&
    !input.dismissed &&
    input.recentReport
  );
}

export function sawRecentReportInVisibleSession(): boolean {
  return sawRecentReportThisSession;
}

export function rememberRecentReports(
  reports: readonly Pick<Report, 'timestamp' | 'isPredicted'>[],
): boolean {
  if (sawRecentReportThisSession) return true;
  if (!hasNewReportSince(reports, visibleSince) && !reportedFromThisDeviceRecently()) return false;
  sawRecentReportThisSession = true;
  return true;
}

export function rememberOwnReport(now: number = Date.now()): void {
  safeLocalStorage.setItem(OWN_REPORT_KEY, String(now));
}

function reportedFromThisDeviceRecently(now: number = Date.now()): boolean {
  const at = Number(safeLocalStorage.getItem(OWN_REPORT_KEY));
  return Number.isFinite(at) && at > now - OWN_REPORT_WINDOW_MS && at <= now;
}

function calendarDay(now: Date = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

export function promptShownToday(now: Date = new Date()): boolean {
  return safeLocalStorage.getItem(SHOWN_ON_KEY) === calendarDay(now);
}

export function markPromptShownToday(now: Date = new Date()): void {
  safeLocalStorage.setItem(SHOWN_ON_KEY, calendarDay(now));
}

export function isNotificationPromptDismissed(): boolean {
  return safeLocalStorage.getItem(DISMISSED_KEY) === '1';
}

export function dismissNotificationPrompt(): void {
  safeLocalStorage.setItem(DISMISSED_KEY, '1');
}

function startVisibleSession(): void {
  visibleSince = Date.now();
  sawRecentReportThisSession = false;
}

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') startVisibleSession();
  });
}
