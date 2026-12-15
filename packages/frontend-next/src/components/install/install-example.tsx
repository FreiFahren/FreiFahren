import {
  ArrowDownToLine,
  ArrowUpRight,
  BookOpen,
  Bookmark,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Ellipsis,
  EllipsisVertical,
  Globe,
  CirclePlus,
  Sparkles,
  History,
  House,
  Languages,
  LockKeyhole,
  MonitorDown,
  PanelsTopLeft,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Share,
  SlidersHorizontal,
  SquarePlus,
  Star,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '@freifahren/ui/cn';
import { ns } from './install-guide.i18n';

export type Scene =
  | 'safari'
  | 'safari26'
  | 'classic'
  | 'share'
  | 'safariActions'
  | 'more'
  | 'home'
  | 'iosAdd'
  | 'classicAdd'
  | 'iosChrome'
  | 'androidMenu'
  | 'firefoxMenu'
  | 'samsungMenu'
  | 'iosFirefox'
  | 'firefoxShare'
  | 'legacy'
  | 'chromeHome'
  | 'homeOptions'
  | 'chrome'
  | 'options'
  | 'firefox'
  | 'samsung'
  | 'screen'
  | 'androidInstall'
  | 'add'
  | 'reopen';

const host = location.hostname.endsWith('.freifahren.org')
  ? location.hostname
  : 'app.freifahren.org';
const target = 'rounded-xl ring-[3px] ring-[#e3202c] shadow-[0_0_0_5px_white] relative z-10';
const circle = cn(target, 'grid size-9 shrink-0 place-items-center rounded-full');
const glass = 'rounded-full bg-white/95 shadow-md backdrop-blur-md';
const row = 'flex min-h-10 items-center gap-2 px-2.5 py-2';
const panel = 'w-full rounded-2xl bg-white p-2.5 shadow-lg';
const brand = <img src="/pwa-192x192.png" alt="" className="size-10 shrink-0 rounded-[10px]" />;
const identity = (
  <div className="flex min-w-0 items-center gap-2.5">
    {brand}
    <div className="min-w-0">
      <b className="block text-base">FreiFahren</b>
      <div className="truncate text-[13px] text-slate-600">{host}</div>
    </div>
  </div>
);

export default function BrowserDetail({ scene }: { scene: Scene }) {
  const { t } = useTranslation(ns);
  const address = <span className="min-w-0 flex-1 truncate text-center text-[13px]">{host}</span>;
  const back = <ChevronLeft />;
  const share = <Share />;
  const dots = <EllipsisVertical />;
  const home = <House />;
  const more = <span className={circle}>{dots}</span>;
  switch (scene) {
    case 'safari':
    case 'safari26':
      return (
        <div className="flex w-full items-center gap-1.5 self-end pb-2">
          <span className={cn(glass, 'grid size-10 shrink-0 place-items-center')}>{back}</span>
          <div className={cn(glass, 'flex min-w-0 flex-1 items-center gap-1 py-1 pr-3 pl-1')}>
            {scene === 'safari' ? (
              <span className={circle}>
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.6"
                  strokeLinecap="round"
                >
                  <path d="M3 6H21 M3 12H21 M3 18H15" />
                </svg>
              </span>
            ) : (
              <PanelsTopLeft className="ml-1" />
            )}
            {address}
            <RefreshCw />
          </div>
          <span className={cn(glass, 'grid size-10 shrink-0 place-items-center')}>
            {scene === 'safari' ? (
              <Copy />
            ) : (
              <span className={circle}>
                <Ellipsis />
              </span>
            )}
          </span>
        </div>
      );
    case 'iosFirefox':
      return (
        <div className={cn(panel, 'self-end')}>
          <div className="flex items-center rounded-full bg-gray-100 p-2">
            <LockKeyhole />
            {address}
            <RefreshCw />
          </div>
          <div className="mt-2 flex items-center justify-between px-1">
            {back}
            <ChevronRight className="opacity-35" />
            <Plus />
            <span className="rounded-md border-2 px-1 text-xs">1</span>
            <span className={circle}>
              <Ellipsis />
            </span>
          </div>
        </div>
      );
    case 'firefoxShare':
      return (
        <div className={panel}>
          {identity}
          <div className={row}>
            <Printer />
            {t('print')}
          </div>
          <div className={cn(row, target)}>
            {share}
            {t('share')}
          </div>
        </div>
      );
    case 'classic':
    case 'samsungMenu':
      return (
        <div className="w-full self-end rounded-2xl bg-white/95 p-2 shadow-lg backdrop-blur-md">
          <div className="flex items-center gap-1 rounded-xl bg-slate-200/80 p-2">
            <LockKeyhole />
            {address}
            <RefreshCw />
          </div>
          <div className="mt-2 flex items-center justify-between px-1">
            {back}
            <ChevronRight className="opacity-35" />
            {scene === 'classic' ? (
              <>
                <span className={circle}>{share}</span>
                <BookOpen />
                <Copy />
              </>
            ) : (
              <>
                {home}
                <Sparkles />
                <Star />
                <Copy />
                <span className={circle}>{dots}</span>
              </>
            )}
          </div>
        </div>
      );
    case 'iosChrome':
      return (
        <div className={cn(panel, 'flex items-center gap-2 self-start')}>
          {back}
          <div className="flex min-w-0 flex-1 items-center gap-2 rounded-full bg-slate-100 px-2 py-1">
            {address}
            <span className={circle}>{share}</span>
          </div>
        </div>
      );
    case 'share':
      return (
        <div className="ml-auto w-[86%] self-end rounded-[26px] bg-white/95 p-3 shadow-xl backdrop-blur-md">
          {identity}
          <div className="mt-3 flex items-center justify-evenly gap-2 border-t border-slate-300 pt-3">
            <span className={cn(target, 'flex flex-col items-center gap-1 px-4 py-2')}>
              {share}
              {t('share')}
            </span>
            <Bookmark />
            <Search />
            <Copy />
          </div>
        </div>
      );
    case 'safariActions':
      return (
        <div className="[container-type:inline-size] w-full self-end rounded-t-2xl rounded-b-[38px] border border-white/15 bg-[#323234]/95 px-2 pt-3 pb-4 text-white shadow-xl backdrop-blur-xl">
          <div className="mx-3 mb-3 h-px bg-white/10" />
          <div className="grid grid-cols-4 text-center text-[3.55cqw] leading-[1.4]">
            {[
              { label: 'copy', icon: <Copy /> },
              { label: 'bookmark', icon: <Bookmark /> },
              {
                label: 'readingList',
                icon: (
                  <svg viewBox="0 0 32 24" fill="none" stroke="currentColor" strokeWidth="1.7">
                    <circle cx="8" cy="12" r="6" />
                    <circle cx="24" cy="12" r="6" />
                    <path d="M0 12h2m12 0q2-2 4 0m12 0h2" />
                  </svg>
                ),
              },
              { label: 'more', icon: <ChevronDown /> },
            ].map(({ label, icon }) => (
              <div key={label} className="flex flex-col items-center gap-1.5">
                <span
                  className={cn(
                    'grid size-[18cqw] place-items-center rounded-full bg-white/15 [&_svg]:size-[10cqw]! [&_svg]:stroke-[1.6]',
                    label === 'more' && 'ring-[3px] ring-[#ff4654]',
                  )}
                >
                  {icon}
                </span>
                <span className="max-w-[22cqw]">{t(label)}</span>
              </div>
            ))}
          </div>
        </div>
      );
    case 'more':
    case 'home':
      return (
        <div className="w-full rounded-[22px] bg-slate-100 p-2.5 shadow-xl">
          <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-gray-300" />
          <div className="rounded-2xl bg-white">
            <div className={cn(row, 'justify-between border-b border-gray-200')}>
              {t('copy')}
              <Copy />
            </div>
            {scene === 'more' ? (
              <div className={cn(row, target, 'justify-between')}>
                {t('more')}
                <ChevronDown className="rounded-full bg-gray-200 p-0.5" />
              </div>
            ) : (
              <div className={cn(row, target, 'justify-between')}>
                {t('addHome')}
                <SquarePlus />
              </div>
            )}
            <div className={cn(row, 'justify-between text-slate-600')}>
              {t('actions')}
              <Ellipsis />
            </div>
          </div>
        </div>
      );
    case 'classicAdd':
    case 'iosAdd':
      return (
        <div className="w-full rounded-[22px] bg-[#f2f2f7] p-2.5 shadow-lg">
          <div className="mb-3 flex items-center justify-between gap-1 text-[13px] font-semibold">
            <X className="rounded-full bg-white p-1" />
            <span className="text-center">{t('addHome')}</span>
            <span className={cn(target, 'rounded-full bg-blue-600 px-2.5 py-2 text-white')}>
              {t('add')}
            </span>
          </div>
          <div className="rounded-xl bg-white p-2">{identity}</div>
          {scene === 'iosAdd' && (
            <div className="mt-2 flex items-center justify-between rounded-xl bg-white px-2.5 py-2">
              {t('webApp')}
              <span className="flex h-6 w-11 justify-end rounded-full bg-[#34c759] p-0.5">
                <span className="w-6 rounded-full bg-white shadow" />
              </span>
            </div>
          )}
        </div>
      );
    case 'androidMenu':
    case 'firefoxMenu':
      return (
        <div
          className={cn(
            panel,
            'flex items-center gap-1.5 bg-[#f3f5fd]',
            scene === 'androidMenu' ? 'self-start' : 'self-end bg-white',
          )}
        >
          {home}
          <span className="flex min-w-0 flex-1 items-center gap-1 rounded-full bg-[#e1e6f4] p-2.5">
            {scene === 'firefoxMenu' ? <LockKeyhole /> : <SlidersHorizontal />}
            {address}
          </span>
          <span className="rounded-md border-2 px-1 text-xs">1</span>
          {more}
        </div>
      );
    case 'legacy':
    case 'chromeHome':
    case 'chrome':
    case 'firefox':
      return (
        <div className={cn(panel, 'ml-auto w-[95%] bg-[#f8f9ff]')}>
          <div className={row}>
            <Languages />
            {t('translate')}
          </div>
          <div className={cn(row, target, 'bg-white font-semibold')}>
            {scene === 'firefox' ? <SquarePlus /> : <MonitorDown />}
            {t(scene === 'firefox' ? 'appHome' : scene)}
          </div>
          <div className={row}>
            <PanelsTopLeft />
            {t('desktopSite')}
          </div>
        </div>
      );
    case 'homeOptions':
    case 'options':
      return (
        <div className={cn(panel, 'bg-[#f3f5fd]')}>
          <div className="mx-auto mb-2 h-1 w-9 rounded-full bg-slate-300" />
          <div className="mb-3 text-center font-semibold">
            {t(scene === 'homeOptions' ? 'chromeHome' : 'chrome')}
          </div>
          <div className={cn(row, target, 'bg-white')}>
            {brand}
            <div>
              {t('install')}
              <div className="text-xs text-slate-600">FreiFahren</div>
            </div>
            <ChevronRight className="ml-auto" />
          </div>
          <div className={cn(row, 'mt-1')}>
            <ArrowUpRight />
            {t('shortcut')}
            <ChevronRight className="ml-auto" />
          </div>
        </div>
      );
    case 'samsung':
      return (
        <div
          className={cn(
            panel,
            'grid grid-cols-4 gap-1 self-end bg-[#f5f5f6] text-center text-xs [overflow-wrap:anywhere]',
          )}
        >
          {[
            [<History />, t('history')],
            [<ArrowDownToLine />, t('downloads')],
            [<Globe />, t('saved')],
            [<CirclePlus />, t('samsungAdd')],
          ].map(([icon, label], i) => (
            <span
              key={i}
              className={cn(
                'flex flex-col items-center justify-center gap-2 py-3',
                i === 3 && target,
              )}
            >
              {icon}
              {label}
            </span>
          ))}
        </div>
      );
    case 'screen':
      return (
        <div className={panel}>
          <div className="mb-2 text-center font-semibold">{t('samsungAdd')}</div>
          <div className={row}>
            <Star />
            {t('quick')}
          </div>
          <div className={cn(row, target)}>
            {home}
            {t('screen')}
          </div>
        </div>
      );
    case 'reopen':
      return (
        <div className={cn(panel, 'flex items-center justify-between gap-1 self-start')}>
          {identity}
          <b className={cn(target, 'bg-destructive rounded-lg p-2 text-white')}>{t('install')}</b>
        </div>
      );
    case 'add':
    case 'androidInstall': {
      const installing = scene === 'androidInstall';
      return (
        <div
          className={cn(panel, 'p-4', scene === 'androidInstall' && 'rounded-[26px] bg-[#f3f5fd]')}
        >
          <div className="mb-3 text-base font-semibold">
            {installing ? t('installApp') : t('screen')}
          </div>
          {identity}
          <div className="mt-4 flex items-center justify-end gap-4 text-sm font-semibold text-blue-700">
            {t('cancel')}
            <span className={cn(target, 'rounded-full bg-blue-700 px-4 py-2 text-white')}>
              {t(installing ? 'install' : 'add')}
            </span>
          </div>
        </div>
      );
    }
  }
}
