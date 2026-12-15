import { ChevronDown, Funnel, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@freifahren/ui/dropdown-menu';
import { useLines } from '@/api/transit';
import { resetLineFilter, setLineGroupVisible, useHiddenLineGroups } from '@/hooks/useRiskLayer';
import { track } from '@/lib/analytics';
import { MODE_NAMESPACE } from '@/lib/transport-modes.i18n';
import { availableTransportModes } from '@/lib/transport-modes';

import { NAMESPACE } from './LayerToggleButton.i18n';

export function LineFilterButton() {
  const { t } = useTranslation(NAMESPACE);
  const { data: lines } = useLines();
  const hidden = useHiddenLineGroups();
  const modes = availableTransportModes(lines ?? []);
  if (!modes.length) return null;
  const count = modes.filter((mode) => !hidden.has(mode)).length;

  return (
    <DropdownMenu
      onOpenChange={(open) => {
        if (open) track('line_filter_opened', { hidden_count: hidden.size });
      }}
    >
      <DropdownMenuTrigger className="hover:bg-muted focus-visible:bg-muted flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left text-sm transition-colors outline-none">
        <Funnel className="text-muted-foreground size-4" />
        {t('filterLines')}
        <span className={hidden.size ? 'ml-auto font-semibold' : 'text-muted-foreground ml-auto'}>
          {hidden.size ? t('visible', { count, total: modes.length }) : t('all')}
        </span>
        <ChevronDown className="text-muted-foreground size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {modes.map((group) => (
          <DropdownMenuCheckboxItem
            key={group}
            className="min-h-11"
            checked={!hidden.has(group)}
            onSelect={(event) => event.preventDefault()}
            onCheckedChange={(checked) => setLineGroupVisible(group, checked)}
          >
            {t(group, { ns: MODE_NAMESPACE })}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem className="min-h-11" disabled={!hidden.size} onSelect={resetLineFilter}>
          <RotateCcw /> {t('showAll')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
