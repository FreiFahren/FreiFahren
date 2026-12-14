import { LoaderCircle, Minus, TriangleAlert } from 'lucide-react';
import type { ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@freifahren/ui/cn';
import { NAMESPACE } from './ReportForm.i18n';
import type { ReportRejection, VerificationChecks } from './report-verification';

type Row = keyof VerificationChecks;
type Status = VerificationChecks[Row]['status'];

const ROWS = [
  { key: 'location', label: 'checkLocation' },
  { key: 'device', label: 'checkDevice' },
  { key: 'activity', label: 'checkActivity' },
] as const;

// One entry per state a row can actually be in: a new status fails to compile until it has copy.
const DETAIL = {
  location: {
    running: 'location_running',
    passed: 'location_passed',
    unavailable: 'location_unavailable',
  },
  device: {
    running: 'device_running',
    passed: 'device_passed',
    not_required: 'device_not_required',
    unavailable: 'device_unavailable',
  },
  activity: { pending: 'checkWaiting', passed: 'activity_passed', skipped: 'checkNotRun' },
} satisfies {
  [Key in Row]: Record<Exclude<VerificationChecks[Key]['status'], 'failed'>, string>;
};

const REASON: Record<ReportRejection, string> = {
  too_far: 'reason_too_far',
  verification_failed: 'reason_verification_failed',
  too_fast: 'reason_too_fast',
  rate_limited: 'reason_rate_limited',
};

type StatusIcon = ComponentType<{ className?: string; 'aria-hidden'?: 'true' }>;

const STATUS: Record<Status, { label: string; Icon: StatusIcon; color?: string }> = {
  pending: { label: 'status_pending', Icon: LoaderCircle },
  running: { label: 'status_running', Icon: LoaderCircle },
  passed: { label: 'status_passed', Icon: DrawnCheck },
  failed: { label: 'status_failed', Icon: TriangleAlert, color: 'text-destructive' },
  skipped: { label: 'status_skipped', Icon: Minus },
  unavailable: { label: 'status_unavailable', Icon: Minus },
  not_required: { label: 'status_not_required', Icon: Minus },
};

function detailKey<Key extends Row>(
  row: Key,
  check: VerificationChecks[Key],
  status: Status,
): string {
  if (status === 'pending') return 'checkWaiting';
  if (status === 'running') return `${row}_running`;
  if (check.status === 'failed') return REASON[check.reason];
  return (DETAIL[row] as Record<string, string>)[check.status];
}

export function ReportCheckList({
  checks,
  active,
  delivered = false,
}: {
  checks: VerificationChecks;
  active?: Row;
  delivered?: boolean;
}) {
  const activeIndex = ROWS.findIndex(({ key }) => key === active);
  function stageFor(index: number) {
    if (activeIndex < 0 || index < activeIndex) return 'result';
    return index === activeIndex ? 'running' : 'pending';
  }
  const { t } = useTranslation(NAMESPACE);
  return (
    <ul
      className="border-border/60 divide-border/60 w-full divide-y rounded-xl border text-left"
      data-delivered={delivered}
      aria-label={t('checksLabel')}
    >
      {ROWS.map(({ key, label }, index) => (
        <ReportCheckRow
          key={key}
          row={key}
          label={label}
          check={checks[key]}
          stage={stageFor(index)}
        />
      ))}
    </ul>
  );
}

function ReportCheckRow<Key extends Row>({
  row,
  label,
  check,
  stage,
}: {
  row: Key;
  label: string;
  check: VerificationChecks[Key];
  stage: 'result' | 'running' | 'pending';
}) {
  const { t } = useTranslation(NAMESPACE);
  if (row === 'device' && check.status === 'unavailable') return null;
  const status = stage === 'result' || check.status === 'not_required' ? check.status : stage;
  const failed = status === 'failed';
  return (
    <li
      data-check={row}
      data-status={status}
      className={cn(
        'flex items-center gap-4 px-4 py-5 transition-colors duration-200 first:rounded-t-xl last:rounded-b-xl',
        failed && 'bg-destructive/5',
        status === 'passed' && 'bg-ok/5',
      )}
    >
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{t(label)}</p>
        <p
          className={cn(
            'mt-1 text-xs leading-relaxed',
            failed ? 'text-foreground' : 'text-muted-foreground',
          )}
        >
          {t(detailKey(row, check, status))}
        </p>
      </div>
      <CheckStatusIcon status={status} />
    </li>
  );
}

function CheckStatusIcon({ status }: { status: Status }) {
  const { t } = useTranslation(NAMESPACE);
  const { label, Icon, color = 'text-muted-foreground' } = STATUS[status];
  const spinning = status === 'running' || status === 'pending';
  return (
    <span
      key={spinning ? 'loading' : status}
      className={cn(
        'relative flex size-7 shrink-0 items-center justify-center rounded-full transition-opacity duration-200',
        status === 'pending' && 'opacity-50',
        status === 'passed' && 'report-tick bg-ok text-background',
        status !== 'passed' && color,
      )}
      aria-label={t(label)}
    >
      <Icon className={cn('size-5', spinning && 'motion-safe:animate-spin')} aria-hidden="true" />
      {status === 'passed' && (
        <svg
          aria-hidden="true"
          viewBox="-32 -32 64 64"
          className="report-sparks text-ok pointer-events-none absolute size-16 fill-current opacity-0"
        >
          <path d="M-17 -23q1 6 6 6-5 1-6 6-1-5-6-6 5 0 6-6M16 12q1 5 5 5-4 1-5 5-1-4-5-5 4 0 5-5" />
          <circle cx="13" cy="-19" r="2" />
          <circle cx="-21" cy="10" r="2" />
          <circle cx="-6" cy="21" r="1.5" />
          <circle cx="22" cy="-3" r="1.5" />
        </svg>
      )}
    </span>
  );
}

function DrawnCheck({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={3}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M4 12l5 5L20 6" pathLength={1} className="motion-safe:animate-check-draw" />
    </svg>
  );
}
