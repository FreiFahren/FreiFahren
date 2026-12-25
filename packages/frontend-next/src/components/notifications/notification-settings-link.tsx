import { Link } from '@tanstack/react-router';
import { BellRing, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { FEATURE_FLAGS, useFeatureFlag } from '@/lib/feature-flags';
import { getPushSupport, useNotificationSettings } from '@/lib/push-notifications';
import { Route as NotificationSettingsRoute } from '@/routes/_map/settings/notifications';

import { NAMESPACE } from './notification-settings.i18n';

export function NotificationSettingsLink() {
  const { t } = useTranslation(NAMESPACE);
  const available = useFeatureFlag(FEATURE_FLAGS.notifications);
  const { enabled, ready } = useNotificationSettings();
  if ((!available && !enabled) || getPushSupport() === 'unsupported') return null;

  return (
    <Link
      to={NotificationSettingsRoute.to}
      className="hover:bg-muted focus-visible:bg-muted flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left text-sm transition-colors outline-none"
    >
      <BellRing className="text-muted-foreground size-4" />
      <span>{t('title')}</span>
      <span className="text-muted-foreground ml-auto flex items-center gap-1">
        {ready ? t(enabled ? 'on' : 'off') : null}
        <ChevronRight className="size-4" />
      </span>
    </Link>
  );
}
