import { createFileRoute, redirect, useNavigate } from '@tanstack/react-router';

import { queryClient } from '@/api/queryClient';
import { stationsQueryOptions } from '@/api/transit';
import { ReportDetail } from '@/components/map/ReportDetail';

export const Route = createFileRoute('/_map/reports/$stationId')({
  staticData: { legalDisclaimer: true },
  loader: async ({ params }) => {
    const stations = await queryClient.ensureQueryData(stationsQueryOptions());
    const station = stations[params.stationId];
    if (!station) throw redirect({ to: '/', replace: true });
    // Every visible marker preloads this route. Only an opened card needs a count.
    return { station };
  },
  component: ReportRoute,
});

function ReportRoute() {
  const { station } = Route.useLoaderData();
  const navigate = useNavigate();
  return <ReportDetail station={station} onClose={() => navigate({ to: '/' })} />;
}
