import { Link } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { DAY_MS, useReports, useWeeklyReportCount } from '@/api/reports';
import { ToastPill } from '@freifahren/ui/toast-pill';
import { currentCity } from '@/lib/city';
import { toast } from '@/lib/toast';
import { Route as ReportsSummaryRoute } from '@/routes/reports/index';

import { NAMESPACE } from './StatsPopUp.i18n';

const DURATION_MS = 7_000;
const WEEK_AT = 3_500;

export function StatsPopUp() {
  const { data: reports, hasCompleteData } = useReports({ mode: 'history', timeframeMs: DAY_MS });
  const firedRef = useRef(false);

  useEffect(() => {
    if (!hasCompleteData || !reports?.length || firedRef.current) return;
    firedRef.current = true;
    const reportCount = reports.length;
    toast.custom((id) => <StatsCard toastId={id} reportCount={reportCount} />, {
      duration: DURATION_MS,
    });
  }, [hasCompleteData, reports]);

  return null;
}

function StatsCard({ toastId, reportCount }: { toastId: string | number; reportCount: number }) {
  const { t, i18n } = useTranslation(NAMESPACE);
  const weekCount = useWeeklyReportCount();
  const [secondHalf, setSecondHalf] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setSecondHalf(true), WEEK_AT);
    return () => clearTimeout(timer);
  }, []);

  const weekly = secondHalf && weekCount !== undefined && weekCount > 0;
  const count = weekly ? weekCount : reportCount;

  return (
    <ToastPill asChild>
      <Link
        to={ReportsSummaryRoute.to}
        onClick={() => toast.dismiss(toastId)}
        // Fixed w-48 keeps the message swap from shifting the pill.
        className="block w-48 text-center"
      >
        {/* Keep both text nodes mounted. A new paragraph at the swap becomes a late LCP candidate. */}
        <p className={weekly ? 'animate-in fade-in duration-500' : undefined}>
          <span className="text-foreground block text-sm font-semibold">
            {count.toLocaleString(i18n.language)} {t('reports', { count })}
          </span>
          <span className="text-muted-foreground block text-xs leading-snug">
            {weekly ? t('week') : t('todayInCity', { city: currentCity.displayName })}
          </span>
        </p>
      </Link>
    </ToastPill>
  );
}
