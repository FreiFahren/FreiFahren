import { createFileRoute, useNavigate } from '@tanstack/react-router';

import { NotificationSettingsCard } from '@/components/notifications/notification-settings-card';
import { Route as SettingsRoute } from '@/routes/_map/settings/index';

export const Route = createFileRoute('/_map/settings/notifications')({
  staticData: { legalDisclaimer: false },
  component: NotificationSettingsRoute,
});

function NotificationSettingsRoute() {
  const navigate = useNavigate();
  return <NotificationSettingsCard onClose={() => navigate({ to: SettingsRoute.to })} />;
}
