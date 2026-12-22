import { createFileRoute } from '@tanstack/react-router';

import { FundPage } from '@/components/fund/fund-page';

export const Route = createFileRoute('/fund/join')({
  staticData: { legalDisclaimer: false },
  component: JoinPage,
});

function JoinPage() {
  return <FundPage joining />;
}
