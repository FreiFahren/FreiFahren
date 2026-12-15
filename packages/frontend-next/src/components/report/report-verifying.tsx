import { useEffect, useEffectEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { notifySuccess } from '@/lib/haptics';
import { useStations } from '@/api/transit';
import { LineBadge } from '@/components/transit/LineBadge';
import { PageHeader } from '@/components/templates/PageHeader';
import { ReportActionFooter } from './report-action-footer';
import { NAMESPACE } from './ReportForm.i18n';
import { ReportCheckList } from './report-check-list';
import type { SubmissionPhase } from './report-submission-flow';

const CHECK_STEP_MS = 550;
// The last sparkle starts 220ms into the cascade and lasts 700ms.
const CASCADE_MS = 950;
const NEXT_STEP = { location: 'device', device: 'activity', activity: 'complete' } as const;
type Step = keyof typeof NEXT_STEP | 'complete';

type VerifyingPhase = Extract<
  SubmissionPhase,
  { kind: 'verifying' | 'sending' | 'rejected' | 'delivered' }
>;

const COPY: Record<VerifyingPhase['kind'], { title: string; body: string }> = {
  verifying: { title: 'verifyingTitle', body: 'verifyingBody' },
  sending: { title: 'sendingTitle', body: 'sendingBody' },
  rejected: { title: 'rejectedTitle', body: 'rejectedBody' },
  delivered: { title: 'verifiedTitle', body: 'verifiedBody' },
};

export function ReportVerifying({
  phase,
  onBack,
  onResultsRead,
  onStart,
}: {
  phase: VerifyingPhase;
  onBack: () => void;
  onResultsRead: () => void;
  onStart: (signal: AbortSignal) => void;
}) {
  const { t } = useTranslation(NAMESPACE);
  const { data: stations } = useStations();
  const start = useEffectEvent(onStart);
  useEffect(() => {
    const controller = new AbortController();
    void start(controller.signal);
    return () => controller.abort();
  }, []);

  const rejected = phase.kind === 'rejected';
  // Pace only the presentation. Verification and delivery continue in parallel.
  const [step, setStep] = useState<Step>('location');
  const { checks } = phase;
  const skipDevice =
    checks.device.status === 'unavailable' || checks.device.status === 'not_required';
  const current = step === 'device' && skipDevice ? 'activity' : step;
  const active = rejected ? 'complete' : current;
  const waiting =
    active === 'complete'
      ? phase.kind !== 'delivered'
      : checks[active].status === 'running' || checks[active].status === 'pending';
  const delivered = active === 'complete' && phase.kind === 'delivered';
  useEffect(() => {
    if (delivered) notifySuccess();
  }, [delivered]);
  const advance = useEffectEvent(onResultsRead);

  useEffect(() => {
    if (waiting) return;

    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      clearTimeout(timer);
      if (document.visibilityState !== 'visible') return;
      timer = setTimeout(
        () => {
          if (active === 'complete') advance();
          else setStep(NEXT_STEP[active]);
        },
        active === 'complete' ? CASCADE_MS : CHECK_STEP_MS,
      );
    }
    schedule();
    document.addEventListener('visibilitychange', schedule);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', schedule);
    };
  }, [active, waiting]);

  const stationName = stations?.[phase.selection.stationId]?.name;
  const copy = COPY[active === 'complete' ? phase.kind : 'verifying'];

  return (
    <div className="mx-auto flex min-h-full w-full max-w-md flex-col">
      <div role="status" aria-live="polite">
        <PageHeader title={t(copy.title)} reserveBackSpace onBack={rejected ? onBack : undefined} />
      </div>
      <div className="flex flex-1 flex-col px-4 pt-4 pb-6">
        {stationName && (
          <div className="flex items-center gap-2 text-sm font-semibold">
            {phase.selection.lineKey && <LineBadge lineKey={phase.selection.lineKey} />}
            <span>{stationName}</span>
          </div>
        )}
        <p className="text-muted-foreground mt-3 text-sm leading-relaxed">{t(copy.body)}</p>
        <div className="mt-6">
          <ReportCheckList
            delivered={delivered}
            checks={checks}
            active={active === 'complete' ? undefined : active}
          />
        </div>
      </div>
      <ReportActionFooter label={t('reviewReport')} onClick={rejected ? onBack : undefined} />
    </div>
  );
}
