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
    <details className="pointer-events-auto relative">
      <summary className="bg-card text-foreground hover:bg-card/80 grid h-11 w-[4.5rem] cursor-pointer list-none place-items-center rounded-lg text-center text-xs font-semibold shadow-[0_6px_16px_rgba(0,0,0,0.28)] [&::-webkit-details-marker]:hidden">
        {t('filterLines')}
      </summary>
      <div className="bg-card text-card-foreground absolute right-0 mt-1.5 min-w-32 rounded-lg px-3 shadow-lg">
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
