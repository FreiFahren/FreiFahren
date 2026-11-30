import { Layers } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { RISK_COLORS } from '@/api/risk';
import { useLines } from '@/api/transit';
import { LINE_FILTERS } from '@/components/report/line-picker-config';
import { NAMESPACE as REPORT_FORM_NAMESPACE } from '@/components/report/ReportForm.i18n';
import { Button } from '@freifahren/ui/button';
import { useRiskLayer } from '@/hooks/useRiskLayer';
import { selectionTap } from '@/lib/haptics';

import { NAMESPACE } from './LayerToggleButton.i18n';
import { setLineTypeVisible, useHiddenLineTypes } from './line-visibility';

const RISK_SCALE = [RISK_COLORS.clear, RISK_COLORS.moderate, RISK_COLORS.high, RISK_COLORS.severe];

export function LayerToggleButton() {
  const { t } = useTranslation(NAMESPACE);
  const { t: lineTypeLabel } = useTranslation(REPORT_FORM_NAMESPACE);
  const { visible, toggle } = useRiskLayer();
  const { data: lines } = useLines();
  const hiddenTypes = useHiddenLineTypes();
  const types = LINE_FILTERS.filter((type) => type !== 'all').filter((type) =>
    lines?.some((line) => line.type === type),
  );

  return (
    <div className="top-safe-14 pointer-events-none fixed right-0 z-20 flex flex-col items-end gap-1.5 p-3 sm:top-0">
      <Button
        type="button"
        variant="secondary"
        onClick={() => {
          selectionTap();
          toggle();
        }}
        aria-pressed={visible}
        aria-label={visible ? t('hideRiskLayer') : t('showRiskLayer')}
        // Both states stay full-strength: dimming the control in the lines state made the only way
        // back to risk read as unavailable (grey is the disabled convention). State is carried by
        // the label, the legend below, and aria-pressed instead. The fixed width keeps the two
        // labels from reflowing the row.
        className="bg-card text-foreground hover:bg-card/80 pointer-events-auto h-11 w-[4.5rem] flex-col gap-0.5 rounded-lg px-3 shadow-[0_6px_16px_rgba(0,0,0,0.28)]"
      >
        <Layers className="size-5" />
        <span className="text-[11px] leading-none font-semibold">
          {visible ? t('risk') : t('lines')}
        </span>
      </Button>
      {/*
       * The risk shading had no key, so users couldn't tell what the colours meant (in-app
       * feedback: "the risk button is unclear", "Was bedeuten die Farben der Gleise?"). Only the
       * risk scale needs one — in the other state the button reads "Lines" and the segments carry
       * the network's own colours.
       */}
      {visible && (
        <div className="bg-card text-card-foreground pointer-events-none w-[4.5rem] rounded-lg p-1.5 shadow-[0_6px_16px_rgba(0,0,0,0.28)]">
          <div className="flex overflow-hidden rounded-full">
            {RISK_SCALE.map((color) => (
              <span key={color} className="h-1.5 flex-1" style={{ backgroundColor: color }} />
            ))}
          </div>
          <div className="text-muted-foreground mt-1 flex justify-between text-[9px] leading-none">
            <span>{t('riskLow')}</span>
            <span>{t('riskHigh')}</span>
          </div>
        </div>
      )}
      {types.length > 0 && (
        <details className="pointer-events-auto relative">
          <summary
            aria-label={t('filterLines')}
            className="bg-card text-foreground hover:bg-card/80 grid h-11 w-[4.5rem] cursor-pointer list-none place-items-center rounded-lg text-xs font-semibold shadow-[0_6px_16px_rgba(0,0,0,0.28)] [&::-webkit-details-marker]:hidden"
          >
            {t('filter')}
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
      )}
    </div>
  );
}
