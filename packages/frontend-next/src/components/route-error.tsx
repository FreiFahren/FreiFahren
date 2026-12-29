import { useEffect, useRef, useState } from 'react';
import { ErrorComponent, type ErrorComponentProps } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Button } from '@freifahren/ui/button';
import { i18n } from '@/lib/i18n';
import { track } from '@/lib/analytics';
import { isPreloadError, retryRoute } from '@/lib/preload-recovery';

const namespace = 'route-error';
i18n.addResourceBundle('en', namespace, {
  message: 'The page could not load.',
  retry: 'Try again',
});
i18n.addResourceBundle('de', namespace, {
  message: 'Die Seite konnte nicht geladen werden.',
  retry: 'Erneut versuchen',
});

export function RouteError({ error }: ErrorComponentProps) {
  return isPreloadError(error) ? <RetryScreen /> : <ErrorComponent error={error} />;
}

function RetryScreen() {
  const { t } = useTranslation(namespace);
  const [retrying, setRetrying] = useState(false);
  const reported = useRef(false);
  useEffect(() => {
    if (reported.current) return;
    reported.current = true;
    track('route_retry_shown', {});
  }, []);

  return (
    <div className="bg-background fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 p-6 text-center">
      <p role="alert">{t('message')}</p>
      <Button
        disabled={retrying}
        onClick={() => {
          setRetrying(true);
          track('route_retry_clicked', {});
          void retryRoute();
        }}
      >
        {t('retry')}
      </Button>
    </div>
  );
}
