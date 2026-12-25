import { Link } from '@tanstack/react-router';
import { useMutation } from '@tanstack/react-query';
import { BellRing, Download } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import InstallGuide from '@/components/install/install-guide';
import { DetailCard } from '@/components/map/DetailCard';
import { track } from '@/lib/analytics';
import { currentCity } from '@/lib/city';
import { installGuide } from '@/lib/install';
import { shouldShowAccountRestoreHint } from '@/lib/notification-account-restore';
import { isPreviewBuild } from '@/lib/utils';
import {
  disableNotifications,
  enableNotifications,
  getPushSupport,
  currentNotificationStatus,
  sendTestNotification,
  syncAccountNotificationPreference,
  useNotificationSettings,
} from '@/lib/push-notifications';
import { useAccountsEnabled, useSignedIn } from '@/lib/session';
import { Route as AccountRoute } from '@/routes/account/index';
import { Button } from '@freifahren/ui/button';
import { CardContent } from '@freifahren/ui/card';
import { Separator } from '@freifahren/ui/separator';
import { Switch } from '@freifahren/ui/switch';

import { NAMESPACE } from './notification-settings.i18n';

function Hint({ children }: { children: React.ReactNode }) {
  return <p className="text-muted-foreground text-xs">{children}</p>;
}

function TestSection() {
  const { t } = useTranslation(NAMESPACE);
  const test = useMutation({ mutationFn: sendTestNotification });

  return (
    <CardContent className="flex flex-col gap-2">
      <Button
        type="button"
        variant="secondary"
        size="lg"
        className="w-full"
        disabled={test.isPending}
        onClick={() => test.mutate()}
      >
        <BellRing />
        {test.isPending ? t('testPending') : t('test')}
      </Button>
      <div role="status">
        {test.isSuccess && <Hint>{t('testSent')}</Hint>}
        {test.isError && <Hint>{t('testFailed')}</Hint>}
      </div>
    </CardContent>
  );
}

function SupportedSettings() {
  const { t } = useTranslation(NAMESPACE);
  const { enabled, saveFailed, disableFailed, blocked, ready, accountWantsNotifications } =
    useNotificationSettings();
  const signedIn = useSignedIn();
  // Without `always`, a tap while offline waits for the connection and is lost when the app closes.
  const enable = useMutation({ mutationFn: enableNotifications, networkMode: 'always' });
  const disable = useMutation({ mutationFn: disableNotifications, networkMode: 'always' });
  const showRestoreHint = shouldShowAccountRestoreHint({
    ready,
    signedIn,
    accountWantsNotifications,
    deviceEnabled: enabled,
    permissionDenied: blocked,
  });

  // Only riders who see this setting need the account preference, so it is loaded here, not at start.
  useEffect(() => {
    void syncAccountNotificationPreference();
  }, [signedIn]);

  useEffect(() => {
    if (!showRestoreHint) return;
    track('notifications_account_restore_shown', {});
  }, [showRestoreHint]);

  return (
    <>
      <CardContent className="flex flex-col gap-2 py-2">
        <label className="flex items-center justify-between gap-3 text-sm">
          {t('toggle')}
          <Switch
            checked={enabled || enable.isPending}
            disabled={!ready || blocked || enable.isPending || disable.isPending}
            onCheckedChange={(checked) => {
              if (checked) {
                if (showRestoreHint) track('notifications_account_restore_clicked', {});
                enable.mutate();
              } else disable.mutate();
            }}
          />
        </label>
        {showRestoreHint && <Hint>{t('accountRestore')}</Hint>}
        <Hint>{t('explanation', { city: currentCity.displayName })}</Hint>
        {blocked && <Hint>{t('blocked')}</Hint>}
        {enable.data === 'failed' && !enabled && <Hint>{t('enableFailed')}</Hint>}
        {saveFailed && enabled && <Hint>{t('saveFailed')}</Hint>}
        {disableFailed && enabled && (
          <>
            <Hint>{t('disableFailed')}</Hint>
            <Button
              type="button"
              variant="secondary"
              size="lg"
              className="w-full"
              disabled={disable.isPending}
              onClick={() => disable.mutate()}
            >
              {t('disableRetry')}
            </Button>
          </>
        )}
      </CardContent>
      {enabled && !enable.isPending && (import.meta.env.DEV || isPreviewBuild) && (
        <>
          <Separator className="my-1" />
          <TestSection />
        </>
      )}
    </>
  );
}

// iOS only sends notifications to apps on the Home Screen.
function InstallFirst() {
  const { t } = useTranslation(NAMESPACE);
  const [guideOpen, setGuideOpen] = useState(false);
  const guide = installGuide;

  return (
    <CardContent className="flex flex-col gap-3 py-2">
      <Hint>{t('install')}</Hint>
      {guide && (
        <Button
          type="button"
          size="lg"
          className="bg-destructive w-full text-white hover:bg-red-700"
          onClick={() => {
            track('notifications_install_clicked', { guide });
            setGuideOpen(true);
          }}
        >
          <Download />
          {t('installButton')}
        </Button>
      )}
      {guideOpen && guide && (
        <InstallGuide
          initialDevice={guide}
          source="notifications"
          onClose={() => setGuideOpen(false)}
        />
      )}
    </CardContent>
  );
}

function SignInToKeepSetting() {
  const { t } = useTranslation(NAMESPACE);
  const accountsEnabled = useAccountsEnabled();
  const signedIn = useSignedIn();
  if (!accountsEnabled || signedIn) return null;

  return (
    <CardContent className="py-2">
      <Hint>
        <Link
          to={AccountRoute.to}
          className="underline-offset-4 hover:underline"
          onClick={() => track('notifications_sign_in_clicked', {})}
        >
          {t('signInToKeep')}
        </Link>
      </Hint>
    </CardContent>
  );
}

export function NotificationSettingsCard({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation(NAMESPACE);
  const support = getPushSupport();

  const { ready } = useNotificationSettings();

  useEffect(() => {
    if (!ready) return;
    track('notifications_settings_viewed', { status: currentNotificationStatus() });
  }, [ready]);

  return (
    <DetailCard title={t('title')} closeLabel={t('close')} onClose={onClose}>
      {support === 'supported' && <SupportedSettings />}
      {support === 'install' && <InstallFirst />}
      {support === 'unsupported' && (
        <CardContent className="py-2">
          <Hint>{t('unsupported')}</Hint>
        </CardContent>
      )}
      {support !== 'unsupported' && <SignInToKeepSetting />}
    </DetailCard>
  );
}
