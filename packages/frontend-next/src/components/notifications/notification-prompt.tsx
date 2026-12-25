import { BellRing, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { Report } from '@/api/reports';
import { track } from '@/lib/analytics';
import { currentCity } from '@/lib/city';
import { FEATURE_FLAGS, useFeatureFlag } from '@/lib/feature-flags';
import { isStandalone } from '@/lib/install';
import {
  dismissNotificationPrompt,
  isNotificationPromptDismissed,
  markPromptShownToday,
  promptShownToday,
  rememberRecentReports,
  sawRecentReportInVisibleSession,
  shouldShowNotificationPrompt,
} from '@/lib/notification-prompt';
import {
  currentNotificationStatus,
  enableNotifications,
  useNotificationSettings,
} from '@/lib/push-notifications';
import { toast } from '@/lib/toast';
import { Button } from '@freifahren/ui/button';
import { ToastPill } from '@freifahren/ui/toast-pill';

import { NAMESPACE as SETTINGS_NAMESPACE } from './notification-settings.i18n';
import { NAMESPACE } from './notification-prompt.i18n';

export function NotificationPrompt({ reports }: { reports: Report[] | undefined }) {
  const { t } = useTranslation(NAMESPACE);
  const { t: tSettings } = useTranslation(SETTINGS_NAMESPACE);
  const notificationsEnabled = useFeatureFlag(FEATURE_FLAGS.notifications);
  const { ready } = useNotificationSettings();
  const status = currentNotificationStatus();
  const [dismissed, setDismissed] = useState(isNotificationPromptDismissed);
  const [enableFailed, setEnableFailed] = useState(false);
  // The status flips to on before the server confirms, so the banner stays until the result is known.
  const [pending, setPending] = useState(false);

  const recentReport =
    sawRecentReportInVisibleSession() || (reports !== undefined && rememberRecentReports(reports));

  const visible =
    pending ||
    shouldShowNotificationPrompt({
      notificationsEnabled,
      standalone: isStandalone(),
      status,
      dismissed,
      recentReport,
      ready,
    });

  useEffect(() => {
    if (!visible || promptShownToday()) return;
    markPromptShownToday();
    track('notifications_prompt_shown', {});
  }, [visible]);

  if (!visible) return null;

  return (
    <div className="px-4 pb-3">
      <div className="border-border bg-muted/40 flex items-start gap-2 rounded-lg border p-3">
        <BellRing className="text-muted-foreground mt-0.5 size-4 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{t('title')}</p>
          <p className="text-muted-foreground text-xs">
            {t('text', { city: currentCity.displayName })}
          </p>
          {enableFailed && (
            <p className="text-muted-foreground mt-1 text-xs">{tSettings('enableFailed')}</p>
          )}
          <Button
            type="button"
            size="sm"
            className="bg-accent-bright text-primary-foreground hover:bg-accent-press mt-2"
            disabled={pending}
            onClick={() => {
              setPending(true);
              setEnableFailed(false);
              const request = enableNotifications().catch(() => 'failed' as const);
              track('notifications_prompt_clicked', {});
              void request.then((result) => {
                setPending(false);
                if (result === 'enabled') {
                  toast.custom(() => <ToastPill className="text-sm">{t('enabled')}</ToastPill>);
                  return;
                }
                if (result === 'failed') setEnableFailed(true);
              });
            }}
          >
            {pending ? t('enabling') : t('enable')}
          </Button>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          aria-label={t('dismiss')}
          onClick={() => {
            track('notifications_prompt_dismissed', {});
            dismissNotificationPrompt();
            setDismissed(true);
          }}
        >
          <X />
        </Button>
      </div>
    </div>
  );
}
