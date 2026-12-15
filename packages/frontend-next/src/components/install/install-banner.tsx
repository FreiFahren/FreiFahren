import { ChevronRight, Download, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMatch } from '@tanstack/react-router';
import { track } from '@/lib/analytics';
import { installGuide, hideBanner, useInstall } from '@/lib/install';
import { useOnboardingComplete } from '@/lib/onboarding';
import { i18n } from '@/lib/i18n';
import Guide from './install-guide';

const guide = installGuide;
const ns = 'install';
i18n.addResourceBundle('de', ns, {
  title: 'FreiFahren als App installieren',
  install: 'Installieren',
  close: 'Installationshinweis ausblenden',
  benefit: 'Als App hinzufügen',
});
i18n.addResourceBundle('en', ns, {
  title: 'Install FreiFahren as an app',
  install: 'Install',
  close: 'Dismiss install banner',
  benefit: 'On your home screen',
});

export function InstallBanner({ settings = false }: { settings?: boolean }) {
  const { t } = useTranslation(ns);
  const [open, setOpen] = useState(false);
  const { unavailable, dismissed } = useInstall();
  const ready = useOnboardingComplete();
  const home = useMatch({ from: '/_map/', shouldThrow: false });
  const visible = !!guide && !unavailable && !settings && ready && !!home && !dismissed;
  const banner = useRef<HTMLDivElement>(null);
  const seen = useRef(false);
  useEffect(() => {
    if (!guide || !visible || !banner.current || seen.current) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting || seen.current) return;
      seen.current = true;
      track('pwa_install_banner_shown', { guide });
      observer.disconnect();
    });
    observer.observe(banner.current);
    return () => observer.disconnect();
  }, [visible]);
  if (!guide || unavailable || (!settings && !visible && !open)) return null;
  return (
    <>
      {settings ? (
        <button
          type="button"
          className="hover:bg-muted flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left text-sm"
          onClick={() => setOpen(true)}
        >
          <Download className="text-muted-foreground size-4" />
          {t('title')}
          <ChevronRight className="text-muted-foreground ml-auto size-4" />
        </button>
      ) : (
        <div
          ref={banner}
          className="mx-auto mb-2 px-3 sm:max-w-[29.5rem] [@media(max-height:480px)]:hidden"
        >
          <div className="pointer-events-auto flex min-h-11 items-center gap-2 rounded-lg bg-white pr-1 pl-2 text-zinc-950 shadow-lg">
            <img src="/pwa-192x192.png" alt="" className="size-8 rounded-md max-[360px]:hidden" />
            <div className="flex-1 text-sm leading-tight font-semibold">
              <span className="block">FreiFahren</span>
              <span className="block text-xs font-normal text-zinc-600">{t('benefit')}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                track('pwa_install_banner_clicked', { guide });
                setOpen(true);
              }}
              className="bg-destructive relative h-9 rounded-md px-3 text-sm font-semibold text-white after:absolute after:inset-x-0 after:-inset-y-1 hover:bg-red-700"
            >
              {t('install')}
            </button>
            <button
              type="button"
              className="-ml-2 grid size-11 place-items-center opacity-75"
              aria-label={t('close')}
              onClick={() => {
                track('pwa_install_banner_dismissed', { guide });
                hideBanner();
              }}
            >
              <X size={19} />
            </button>
          </div>
        </div>
      )}
      {open && (
        <Guide
          initialDevice={guide}
          source={settings ? 'settings' : 'banner'}
          onClose={() => {
            hideBanner();
            setOpen(false);
          }}
        />
      )}
    </>
  );
}
