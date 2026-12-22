import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';

import { SignInGate } from '@/components/account/sign-in-gate';
import { PageHeader } from '@/components/templates/PageHeader';
import { useKeyboardScrollArea } from '@/hooks/use-keyboard-scroll-area';
import { Route as MapIndexRoute } from '@/routes/_map/index';
import { Route as FundRoute } from '@/routes/fund';

import { FundIntroduction } from './fund-introduction';
import { FundMembership } from './fund-membership';
import { FundSignIn } from './fund-sign-in';
import { NAMESPACE } from './fund.i18n';

export function FundPage({ joining = false }: { joining?: boolean }) {
  const { t } = useTranslation(NAMESPACE);
  const navigate = useNavigate();
  const scrollAreaRef = useKeyboardScrollArea();

  return (
    <div className="bg-card animate-in fade-in fixed inset-0 z-30 duration-150">
      <div className="mx-auto flex h-full w-full max-w-md flex-col">
        <PageHeader
          title={t('title')}
          onBack={() => navigate({ to: joining ? FundRoute.to : MapIndexRoute.to })}
        />
        <div
          ref={scrollAreaRef}
          className="pb-safe-6 mb-[max(var(--keyboard-inset),var(--browser-keyboard-inset,0px))] min-h-0 flex-1 overflow-y-auto px-4 pt-4"
        >
          <FundAccessFlow joining={joining} />
        </div>
      </div>
    </div>
  );
}

function FundAccessFlow({ joining }: { joining: boolean }) {
  // Invitation links must reach sign-in before we know the account. The authenticated Fund API
  // checks access; a browser flag must not hide sign-in or block a delayed account flag refresh.
  return (
    <SignInGate signedOut={joining ? <FundSignIn /> : <FundIntroduction />}>
      {(session, refetch) => (
        <FundMembership
          key={session.session.id}
          joining={joining}
          userId={session.user.id}
          sessionId={session.session.id}
          onSignIn={refetch}
        />
      )}
    </SignInGate>
  );
}
