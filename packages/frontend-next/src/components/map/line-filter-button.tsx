import { useTranslation } from 'react-i18next';

import { type LineType, useLines } from '@/api/transit';
import { LINE_FILTERS } from '@/components/report/line-picker-config';
import { NAMESPACE as REPORT_FORM_NAMESPACE } from '@/components/report/ReportForm.i18n';
import { setLineTypeVisible, useHiddenLineTypes } from '@/hooks/useRiskLayer';

import { NAMESPACE } from './LayerToggleButton.i18n';

export function LineFilterButton() {
  const { t } = useTranslation(NAMESPACE);
  const { t: lineTypeLabel } = useTranslation(REPORT_FORM_NAMESPACE);
  const { data: lines } = useLines();
  const hiddenTypes = useHiddenLineTypes();
  const types = LINE_FILTERS.filter(
    (type): type is LineType => type !== 'all' && !!lines?.some((line) => line.type === type),
  );
  if (!types.length) return null;

  return (
    <details className="pointer-events-auto relative">
      <summary className="bg-card text-foreground hover:bg-card/80 grid h-11 w-[4.5rem] cursor-pointer list-none place-items-center rounded-lg text-center text-xs font-semibold shadow-[0_6px_16px_rgba(0,0,0,0.28)] [&::-webkit-details-marker]:hidden">
        {t('filterLines')}
      </summary>
      <div className="bg-card text-card-foreground absolute right-0 mt-1.5 min-w-32 rounded-lg px-3 shadow-lg">
        {types.map((type) => (
          <label key={type} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={!hiddenTypes.has(type)}
              onChange={(event) => setLineTypeVisible(type, event.currentTarget.checked)}
            />
            {lineTypeLabel(type)}
          </label>
        ))}
      </div>
    </details>
  );
}
