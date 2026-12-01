import { useTranslation } from 'react-i18next';

import { useLines } from '@/api/transit';
import { setLineGroupVisible, useHiddenLineGroups } from '@/hooks/useRiskLayer';
import { currentCity } from '@/lib/city';

import { NAMESPACE } from './LayerToggleButton.i18n';
import { availableLineGroups } from './line-visibility';

export function LineFilterButton() {
  const { t } = useTranslation(NAMESPACE);
  const { data: lines } = useLines();
  const hiddenGroups = useHiddenLineGroups();
  const groups = availableLineGroups(lines ?? [], currentCity.map.lineFilterOverrides);
  if (!groups.length) return null;

  return (
    <details className="relative min-h-0 flex-1">
      <summary className="bg-card text-foreground hover:bg-card/80 pointer-events-auto grid h-11 w-[4.5rem] cursor-pointer list-none place-items-center rounded-lg text-center text-xs font-semibold shadow-[0_6px_16px_rgba(0,0,0,0.28)] [&::-webkit-details-marker]:hidden">
        {t('filterLines')}
      </summary>
      {/* Leave room for the disclosure summary and its gap above the scrollable list. */}
      <div className="bg-card text-card-foreground pointer-events-auto absolute right-0 mt-1.5 max-h-[calc(100%-3.125rem)] min-w-32 overflow-y-auto overscroll-contain rounded-lg px-3 shadow-lg">
        {groups.map((group) => (
          <label key={group} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={!hiddenGroups.has(group)}
              onChange={(event) => setLineGroupVisible(group, event.currentTarget.checked)}
            />
            {t(group)}
          </label>
        ))}
      </div>
    </details>
  );
}
