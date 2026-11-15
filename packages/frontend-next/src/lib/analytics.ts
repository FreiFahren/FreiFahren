import type { RouteType, TransportMode } from '@freifahren/cities';

import type { ReportSummaryPeriod } from '@/api/insights';
import type { LocationDiagnostics } from '@/components/report/report-location';
import type {
  ReportTurnstileCompletedEvent,
  ReportTurnstileStageEvent,
} from '@/components/report/report-turnstile-session';
import type { DeviceOutcome } from '@/components/report/report-submission-flow';
import type { ReportRejection } from '@/components/report/report-verification';
import type { ContributeSource } from '@/lib/contribute-modal';
import type { GeolocationPermissionState } from '@/lib/location-prompt';
import { enqueuePostHog } from '@/lib/posthog-client';
import type { NotificationStatus } from '@/lib/push-notifications';

// Provider-agnostic analytics facade: the app calls these helpers and never imports the SDK
// directly. Events stamp their own `timestamp` because PostHog is lazy-loaded and calls buffer
// until it's ready — otherwise a startup burst would all collapse to the SDK's init time.

export type LocationRequestTrigger = 'auto' | 'soft_prompt' | 'report';
export type LineDetailSource = 'direct' | 'map' | 'report' | 'reports_list' | 'search' | 'station';
type SuperProperties = {
  map_layer: 'RISK' | 'LINES';
  notifications_status: NotificationStatus;
};

export type MatchingReportsContext = {
  view_id: string;
  match_count: number;
  match_kind: 'same_station' | 'direction' | 'mixed';
  report_age_minutes: number;
};

export type InstallContext = {
  guide: string;
  source: 'banner' | 'settings' | 'notifications';
  step: number;
};

/**
 * The events we send and their property shape. Add an entry here to introduce a new event — the
 * `track()` signature is derived from this map, so call sites get autocomplete and type-checking on
 * both the event name and its properties.
 */
type AnalyticsEvents = {
  route_retry_shown: Record<string, never>;
  route_retry_clicked: Record<string, never>;
  pwa_install_banner_shown: { guide: string };
  pwa_install_banner_clicked: { guide: string };
  pwa_install_banner_dismissed: { guide: string };
  pwa_install_guide_opened: InstallContext;
  pwa_install_step_viewed: InstallContext;
  pwa_install_guide_replayed: InstallContext;
  pwa_install_guide_completed: InstallContext;
  pwa_install_guide_dismissed: InstallContext;
  pwa_install_prompt_requested: InstallContext;
  pwa_install_prompt_accepted: InstallContext;
  pwa_install_prompt_dismissed: InstallContext;
  pwa_install_prompt_failed: InstallContext;
  pwa_install_confirmed: { guide: string };
  pwa_install_first_opened: { pwa_os: 'iOS' | 'Android' };
  pwa_install_standalone_launched: Record<string, never>;
  notifications_settings_viewed: { status: NotificationStatus };
  notifications_account_restore_shown: Record<string, never>;
  notifications_account_restore_clicked: Record<string, never>;
  notifications_sign_in_clicked: Record<string, never>;
  notifications_enable_clicked: Record<string, never>;
  notifications_enabled: Record<string, never>;
  notifications_enable_failed: { reason: 'denied' | 'error' };
  notifications_disabled: Record<string, never>;
  notifications_disable_failed: Record<string, never>;
  notifications_permission_revoked: Record<string, never>;
  notifications_test_sent: { ok: boolean };
  notifications_install_clicked: { guide: string };
  notifications_prompt_shown: Record<string, never>;
  notifications_prompt_clicked: Record<string, never>;
  notifications_prompt_dismissed: Record<string, never>;
  notification_opened: { kind: 'report' | 'test'; app_running: boolean };
  report_location_completed: LocationDiagnostics & { attemptId: string; durationMs: number };
  report_started: {
    attemptId: string;
    stationId: string;
    checkId?: string;
    firstWidgetTimeoutMs?: number;
  };
  report_turnstile_stage: ReportTurnstileStageEvent;
  report_turnstile_completed: ReportTurnstileCompletedEvent;
  report_delivery_completed: {
    attemptId?: string;
    outcome: 'received' | 'saved_locally';
    tokenPresent: boolean;
    durationMs: number;
    reason?: 'http_error' | 'network_error' | 'timeout' | 'invalid_response';
    status?: number;
  };
  report_submitted: {
    attemptId: string;
    stationId: string;
    lineId: string | null;
    directionId: string | null;
  };
  report_rejected: {
    attemptId: string;
    reason: ReportRejection;
    durationMs: number;
    stationId: string;
  };
  // Outcome of the pre-submit verification step. `location` says which fix the distance rule ran
  // on ('coarse' = a refinement was tried and the rule sat out). A failed Turnstile check
  // can still proceed to delivery.
  report_verified: {
    attemptId: string;
    location: 'accurate' | 'refined' | 'coarse' | 'stale' | 'none';
    turnstile: DeviceOutcome['outcome'];
    durationMs: number;
  };
  screenshot_taken: Record<string, never>;
  map_centered_on_user: Record<string, never>;
  line_filter_opened: { hidden_count: number };
  line_filter_changed: { group: TransportMode; visible: boolean; hidden_count: number };
  line_filter_reset: { hidden_count: number };
  risk_layer_toggled: { to: SuperProperties['map_layer'] };
  contribute_modal_opened: { source: ContributeSource };
  contribute_method_viewed: { method: 'stripe' | 'bank_transfer' };
  contribute_stripe_clicked: { source: ContributeSource };
  contribute_dismissed: { source: ContributeSource };
  location_permission_evaluated: { state: GeolocationPermissionState };
  location_permission_blocked_shown: { source: 'report' };
  location_prompt_shown: { source: 'map' | 'report' };
  location_prompt_allowed: { source: 'map' | 'report' };
  location_prompt_dismissed: { source: 'map' | 'report' };
  location_request_started: { trigger: LocationRequestTrigger };
  location_acquired: { trigger: LocationRequestTrigger };
  location_failed: {
    trigger: LocationRequestTrigger;
    reason: 'denied' | 'unavailable' | 'timeout';
  };
  // Fires once per session the first time the map is zoomed in far enough to reveal the secondary
  // (tram/bus) tier. Sessions that never fire it never discovered those lines exist — the
  // denominator being map pageviews. `zoom` is where the reveal happened.
  secondary_lines_revealed: { zoom: number };
  station_selected: { source: 'map' | 'search' | 'report' | 'reports_list' };
  // `is_predicted` tells taps on faded predicted markers apart from taps on real reports.
  report_marker_selected: { report_age_minutes: number | null; is_predicted: boolean };
  // A tap on a line on the map. `line_count` above 1 means several lines ran under the tap and
  // the picker opened instead of a line's detail.
  map_line_selected: { line_count: number };
  reports_overview_opened: { report_count: number };
  reports_line_filter_used: {
    action: 'opened' | 'selected' | 'cleared';
    line_id: string | null;
    line_type: RouteType | null;
  };
  reports_tab_selected: { tab: 'summary' | 'lines' | 'sections' | 'reports' };
  reports_period_selected: { period: ReportSummaryPeriod };
  report_row_selected: {
    report_age_minutes: number | null;
    has_line: boolean;
    has_direction: boolean;
  };
  matching_reports_shown: MatchingReportsContext;
  matching_reports_opened: MatchingReportsContext;
  matching_reports_link_clicked: MatchingReportsContext;
  matching_reports_list_viewed: { view_id: string | null; source: 'report' | 'direct' };
  matching_reports_list_loaded: {
    view_id: string | null;
    outcome: 'matches' | 'empty' | 'error';
    match_count: number;
  };
  matching_reports_report_selected: {
    view_id: string | null;
    match_count: number;
    row_index: number;
    report_age_minutes: number;
  };
  detail_modal_closed: { modal: 'station' | 'line' | 'report'; duration_ms: number };
  line_detail_opened: { line_id: string; source: LineDetailSource };
  line_detail_cta_clicked: { line_id: string };
  line_hotspot_selected: { line_id: string; station_id: string };
  station_line_selected: { line_id: string };
  feedback_sentiment_selected: { sentiment: FeedbackSentiment };
  city_location_prompt_shown: { from: string; to: string };
  city_location_prompt_accepted: { from: string; to: string; remembered: boolean };
  city_location_prompt_declined: { from: string; to: string; remembered: boolean };
  city_location_auto_switched: { from: string; to: string };
  city_expansion_prompt_shown: { from: string };
  city_expansion_prompt_accepted: { from: string };
  city_expansion_prompt_declined: { from: string };
  // List visits come from pageviews; these show whether the bell leads to actually reading one.
  announcements_bell_clicked: { has_unread: boolean };
  announcement_viewed: { announcement_id: string };
  // The sign-in funnel: form shown, code sent, signed in. No addresses, codes or tokens.
  sign_in_viewed: Record<string, never>;
  sign_in_code_requested: { resend: boolean };
  sign_in_completed: Record<string, never>;
};

export function track<E extends keyof AnalyticsEvents>(
  event: E,
  properties: AnalyticsEvents[E],
): void {
  if (import.meta.env.DEV) {
    // No PostHog key in local dev, so capture() no-ops — log instead for visibility.
    console.log('[analytics]', event, properties);
  }
  const timestamp = new Date();
  enqueuePostHog((posthog) => {
    try {
      posthog.capture(event, properties, { timestamp });
    } catch {
      // The SDK can run later when a queued event is flushed.
    }
  });
}

// Pageviews are driven manually from the router; PostHog's automatic capture is off so they don't
// depend on SDK load timing.
export function capturePageview(url: string): void {
  if (import.meta.env.DEV) {
    console.log('[analytics] pageview', url);
  }
  const timestamp = new Date();
  enqueuePostHog((posthog) => posthog.capture('$pageview', { $current_url: url }, { timestamp }));
}

// Super properties are attached to every later event — used to stamp the current map layer so
// metrics can be broken down by it.
export function setSuperProperties(properties: Partial<SuperProperties>): void {
  if (import.meta.env.DEV) {
    console.log('[analytics] register', properties);
  }
  enqueuePostHog((posthog) => posthog.register(properties));
}

// Person properties outlive the session, so cohorts can compare people over weeks.
export function setPersonProperties(properties: Partial<SuperProperties>): void {
  enqueuePostHog((posthog) => posthog.setPersonProperties(properties));
}

export type FeedbackType = 'feature_request' | 'bug_report' | 'general';

export type FeedbackSentiment = 'positive' | 'negative';

export const SURVEY_QUESTIONS = [
  { id: 'feedback_type', question: 'What kind of feedback is this?' },
  { id: 'feedback_message', question: 'Tell us more' },
] as const;

// The single-choice answer must match the survey's choice labels (defined in English in PostHog,
// regardless of the app's UI language) so responses aggregate under the right option.
const FEEDBACK_TYPE_CHOICE: Record<FeedbackType, string> = {
  feature_request: 'Feature request',
  bug_report: 'Bug report',
  general: 'General feedback',
};

export function captureSurveyShown(surveyId: string): void {
  if (import.meta.env.DEV) {
    console.log('[analytics] survey shown', { surveyId });
  }
  const timestamp = new Date();
  enqueuePostHog((posthog) =>
    posthog.capture('survey shown', { $survey_id: surveyId }, { timestamp }),
  );
}

export function captureSurveyDismissed(surveyId: string): void {
  if (import.meta.env.DEV) {
    console.log('[analytics] survey dismissed', { surveyId });
  }
  const timestamp = new Date();
  enqueuePostHog((posthog) =>
    posthog.capture('survey dismissed', { $survey_id: surveyId }, { timestamp }),
  );
}

export function captureSurveySent(
  surveyId: string,
  response: {
    feedbackType: FeedbackType;
    message: string;
    pageRoute: string;
    appVersion: string;
    sentiment?: FeedbackSentiment;
  },
): void {
  const properties = {
    $survey_id: surveyId,
    $survey_questions: SURVEY_QUESTIONS.map((q) => ({ id: q.id, question: q.question })),
    // Index-keyed responses are the format PostHog attributes to the survey's questions in order.
    $survey_response: FEEDBACK_TYPE_CHOICE[response.feedbackType],
    $survey_response_1: response.message,
    // Duplicated under plain names + context so the feedback is self-contained for Linear routing.
    feedback_type: response.feedbackType,
    feedback_message: response.message,
    page_route: response.pageRoute,
    app_version: response.appVersion,
    ...(response.sentiment ? { feedback_sentiment: response.sentiment } : {}),
  };
  if (import.meta.env.DEV) {
    console.log('[analytics] survey sent', properties);
  }
  const timestamp = new Date();
  enqueuePostHog((posthog) => posthog.capture('survey sent', properties, { timestamp }));
}
