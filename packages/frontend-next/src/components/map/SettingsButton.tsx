import { Link } from '@tanstack/react-router';
import { Funnel, Settings } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import { Badge } from '@freifahren/ui/badge';
import { Button } from '@freifahren/ui/button';
import { useHiddenLineGroups } from '@/hooks/useRiskLayer';
import { Route as SettingsRoute } from '@/routes/_map/settings/index';

import { AccountButton } from './account-button';
import { AnnouncementsButton } from './announcements-button';
import { FundButton } from './fund-button';
import { NAMESPACE } from './SettingsButton.i18n';

export function SettingsButton() {
  const { t } = useTranslation(NAMESPACE);

  const filtered = useHiddenLineGroups().size > 0;

  return (
    <div className="pointer-events-none z-20 col-start-1 row-start-2 flex flex-col gap-2 sm:row-span-2 sm:row-start-1">
      <Button
        asChild
        variant="secondary"
        size="icon"
        aria-label={filtered ? t('openFiltered') : t('open')}
        className="bg-card text-foreground hover:bg-card/80 pointer-events-auto relative size-11 rounded-lg shadow-[0_6px_16px_rgba(0,0,0,0.28)]"
      >
        <Link to={SettingsRoute.to}>
          <Settings className="size-5" />
          {filtered && (
            <Badge
              aria-hidden
              className="bg-foreground text-card absolute -top-1 -right-1 size-5 p-0"
            >
              <Funnel strokeWidth={3} />
            </Badge>
          )}
        </Link>
      </Button>
      <AnnouncementsButton />
      <AccountButton />
      <FundButton />
    </div>
  );
}
