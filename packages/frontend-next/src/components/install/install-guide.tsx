import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, X } from 'lucide-react';
import { track, type InstallContext } from '@/lib/analytics';
import { Button } from '@freifahren/ui/button';
import { Skeleton } from '@freifahren/ui/skeleton';
import { cn } from '@freifahren/ui/cn';
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
} from '@freifahren/ui/dropdown-menu';
import { type installGuide, useInstall } from '@/lib/install';
import type { Scene } from './install-example';
import { ns } from './install-guide.i18n';
import './install-guide.css';

// Keep the dialog responsive while the browser illustration and map load in parallel.
const BrowserDetail = lazy(() => import('./install-example'));

type Device = NonNullable<typeof installGuide>;
type Step = { title: string; hint?: string; scene?: Scene; url?: boolean };

function useSteps(device: Device): Step[] {
  const { t } = useTranslation(ns);
  const tap = (scene: Scene, item: string, hint?: string): Step => ({
    scene,
    title: t('tap', { item: t(item) }),
    hint,
  });
  const more = tap('more', 'more', t('moreHint'));
  const addHome = tap('home', 'addHome', t('scroll'));
  const add = tap('iosAdd', 'add', t('toggle'));
  const share = tap('share', 'share', t('shareHint'));
  const menu: Step = { scene: 'androidMenu', title: t('menu'), hint: t('dots') };
  const install = tap('androidInstall', 'install', t('androidFinish'));
  switch (device) {
    case 'safari':
      return [
        { scene: device, title: t('menu'), hint: t(device) },
        share,
        tap('safariActions', 'more', t('safariActions')),
        addHome,
        add,
      ];
    case 'safari26':
      return [{ scene: device, title: t('menu'), hint: t(device) }, share, more, addHome, add];
    case 'safariClassic':
      return [
        tap('classic', 'share', t('shareHint')),
        addHome,
        tap('classicAdd', 'add', t('check')),
      ];
    case 'iosChrome':
      return [tap(device, 'share', t(device)), more, addHome, add];
    case 'iosFirefox':
      return [
        { scene: 'iosFirefox', title: t('menu'), hint: t('firefoxDots') },
        tap('firefoxShare', 'share', t('firefoxShare')),
        more,
        { ...addHome, hint: t('missingHome') },
        add,
      ];
    case 'androidLegacy':
      return [menu, tap('legacy', 'legacy', t('legacyHint')), install];
    case 'androidHome':
      return [
        menu,
        tap('chromeHome', 'chromeHome', t('homeMenuHint')),
        tap('homeOptions', 'install', t('chooseInstall')),
        install,
      ];
    case 'android':
      return [
        menu,
        tap('chrome', 'chrome', t('old')),
        tap('options', 'install', t('chooseInstall')),
        install,
      ];
    case 'firefox':
      return [
        { ...menu, scene: 'firefoxMenu' },
        tap('firefox', 'appHome', t('firefoxHint')),
        tap('add', 'add', t('automaticHint')),
      ];
    case 'samsung':
      return [
        { scene: 'samsungMenu', title: t('menu'), hint: t('samsungMenu') },
        tap('samsung', 'samsungAdd'),
        tap('screen', 'screen'),
        tap('add', 'add', t('check')),
      ];
    default: {
      const browser = device === 'openSafari' ? 'Safari' : 'Chrome';
      return [
        { url: true, title: t('external', { browser }), hint: t('externalHint', { browser }) },
        { scene: 'reopen', title: t('reopen') },
      ];
    }
  }
}

export default function InstallGuide({
  initialDevice,
  onClose,
  source,
}: {
  initialDevice: Device;
  onClose: () => void;
  source: InstallContext['source'];
}) {
  const { t } = useTranslation(ns);
  const [dialog, setDialog] = useState<HTMLDialogElement | null>(null);
  const [device, setDevice] = useState<Device>(initialDevice);
  const [index, setIndex] = useState(0);
  const steps = useSteps(device);
  const { request } = useInstall();
  const devices: Record<Device, string> = {
    safari: 'iPhone Safari 27',
    safari26: 'iPhone Safari 26',
    safariClassic: 'iPhone Safari ' + t('classic'),
    iosChrome: 'iPhone Chrome',
    iosFirefox: 'iPhone Firefox',
    android: 'Android Chrome 150+',
    androidHome: 'Android Chrome 130–149',
    androidLegacy: 'Android Chrome ≤129',
    samsung: 'Android Samsung Internet',
    firefox: 'Android Firefox',
    openSafari: 'iOS ' + t('externalBrowser'),
    openChrome: 'Android ' + t('externalBrowser'),
  };

  const last = index === steps.length - 1;
  const completed = useRef(false);
  const lastView = useRef('');
  const context = { source, guide: device, step: index + 1 };
  useEffect(() => {
    const view = { source, guide: device, step: index + 1 };
    if (!lastView.current) {
      track('pwa_install_guide_opened', view);
    }
    const key = device + index;
    if (lastView.current !== key) {
      lastView.current = key;
      track('pwa_install_step_viewed', view);
      if (last && !completed.current) {
        completed.current = true;
        track('pwa_install_guide_completed', view);
      }
      dialog?.scrollTo(0, 0);
    }
  }, [source, device, index, dialog, last]);
  function dismiss() {
    if (!completed.current) track('pwa_install_guide_dismissed', context);
    onClose();
  }
  function advance() {
    if (!last) {
      setIndex(index + 1);
      return;
    }
    track('pwa_install_guide_replayed', context);
    setIndex(0);
  }
  useLayoutEffect(() => {
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [dialog]);
  const step = steps[index];

  const direct = request && device === initialDevice && index === 0;
  return (
    <dialog
      ref={setDialog}
      onCancel={dismiss}
      aria-labelledby="install-title"
      className="install-guide bg-bg text-foreground pointer-events-auto fixed inset-0 m-auto overflow-y-auto overscroll-contain rounded-lg shadow-2xl backdrop:bg-black/65"
    >
      <div className="install-layout">
        <header className="flex items-center justify-between gap-1">
          <h2 id="install-title" className="text-xl font-semibold">
            {t('title')}
          </h2>
          <Button variant="ghost" size="icon-sm" onClick={dismiss} aria-label={t('close')}>
            <X />
          </Button>
        </header>
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label={t('change') + ', ' + devices[device]}
            className="bg-card text-text-2 flex min-h-11 max-w-full items-center gap-2 justify-self-start rounded-lg px-3 text-sm"
          >
            {devices[device]} <ChevronDown size={16} />
          </DropdownMenuTrigger>
          {/* Native dialogs make portals outside the dialog inert. */}
          <DropdownMenuContent container={dialog} align="start">
            <DropdownMenuRadioGroup
              value={device}
              onValueChange={(value) => {
                setDevice(value as Device);
                setIndex(0);
              }}
            >
              {Object.entries(devices).map(([id, name]) => (
                <DropdownMenuRadioItem key={id} value={id} className="min-h-11">
                  {name}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <div className="install-progress flex gap-1">
          {steps.map((_, i) => (
            <span
              key={i}
              className={cn('h-1 flex-1 rounded-full', i <= index ? 'bg-red-500' : 'bg-white/15')}
            />
          ))}
        </div>
        {step.scene && <InstallExample scene={step.scene} />}
        {step.url && (
          <input
            aria-label="URL"
            className="w-full self-center rounded-lg bg-white p-3 text-black"
            readOnly
            value={location.origin}
            onFocus={(e) => e.currentTarget.select()}
          />
        )}
        <div aria-live="polite" className="space-y-2 [overflow-wrap:anywhere]">
          <h3 className="text-xl leading-tight font-semibold max-[360px]:text-lg">
            <span className="sr-only">{t('step', { n: index + 1, count: steps.length })}. </span>
            {step.title}
          </h3>
          {step.hint && <p className="text-text-2 text-base leading-snug">{step.hint}</p>}
          {last && step.scene !== 'reopen' && (
            <p className="text-text-2 text-sm">
              {t(device.startsWith('safari') || device.startsWith('ios') ? 'homeHint' : 'hint')}
            </p>
          )}
        </div>
        <footer className="flex gap-2">
          {direct && (
            <button
              className="bg-destructive h-12 rounded-lg px-3 font-semibold text-white"
              onClick={async () => {
                if (await request(context)) onClose();
              }}
            >
              {t('direct')}
            </button>
          )}
          {index > 0 && (
            <button
              className="bg-card h-12 rounded-lg px-4 font-semibold"
              onClick={() => setIndex(index - 1)}
            >
              {t('back')}
            </button>
          )}
          <button
            className={cn(
              'h-12 flex-1 rounded-lg font-semibold',
              direct ? 'bg-card' : 'bg-destructive text-white hover:bg-red-700',
            )}
            onClick={advance}
          >
            {t(last ? 'replay' : 'next')}
          </button>
        </footer>
      </div>
    </dialog>
  );
}

function InstallExample({ scene }: { scene: Scene }) {
  const [loading, setLoading] = useState(true);
  const placeholder = (
    <Skeleton className="absolute inset-0 -z-10 rounded-lg bg-neutral-700 motion-reduce:animate-none">
      <div className="h-full bg-linear-to-r from-transparent via-white/15 to-transparent motion-safe:animate-[install-shimmer_2s_ease-in-out_infinite] motion-reduce:hidden" />
    </Skeleton>
  );
  return (
    <figure>
      <div
        aria-hidden="true"
        className="pointer-events-none relative isolate flex h-full items-center overflow-hidden rounded-lg px-3 py-1.5 font-[Arial,sans-serif] text-[15px] leading-tight text-[#191c24] shadow-inner select-none [&_svg]:size-5 [&_svg]:shrink-0"
      >
        {loading && placeholder}
        <img
          onLoad={() => setLoading(false)}
          onError={() => setLoading(false)}
          src="/install/map.jpg"
          className="absolute inset-0 -z-10 size-full object-cover"
          alt=""
        />
        <Suspense fallback={loading ? null : placeholder}>
          <BrowserDetail scene={scene} />
        </Suspense>
      </div>
    </figure>
  );
}
