import { MIN_AMOUNT_CENTS } from '@freifahren/contracts/fund';
import { useQuery } from '@tanstack/react-query';
import { Navigate } from '@tanstack/react-router';
import { LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '@/components/account/account-layout';
import { Button } from '@freifahren/ui/button';
import { membershipQueryOptions, useEuro, useOpenStripe } from '@/hooks/use-membership';
import { FundRequestError } from '@/lib/fund-api';
import { fundTermsUrl } from '@/lib/privacy-policy';
import { Route as FundRoute } from '@/routes/fund';

import { ManageMembershipButton } from './fund-account-status';
import { FundIntroduction } from './fund-introduction';
import { FundOverview } from './fund-overview';
import { FundPrivacyNote } from './fund-privacy-note';
import { FundStatusCard } from './fund-status-card';
import { NAMESPACE } from './fund.i18n';

const SOLIDARITY_MIN = 15;
const SOLIDARITY_MAX = 30;
const RECOMMENDED_TIER = { id: 'tailwind', cents: 1200 } as const;
const TIERS = [
  { id: 'ride', cents: MIN_AMOUNT_CENTS },
  RECOMMENDED_TIER,
  { id: 'solidarity', cents: SOLIDARITY_MIN * 100 },
] as const;

export function FundMembership({
  joining,
  userId,
  sessionId,
  onSignIn,
}: {
  joining: boolean;
  userId: string;
  sessionId: string;
  onSignIn: () => void;
}) {
  const { t } = useTranslation(NAMESPACE);
  // Reuse the introduction or sign-in result on the tier page. Stripe returns to /fund,
  // where membership always revalidates, and native checkout returns by window focus.
  const membership = useQuery({
    ...membershipQueryOptions(userId),
    staleTime: joining ? 30_000 : 0,
    refetchOnWindowFocus: 'always',
  });

  if (membership.isPending) {
    return (
      <LoaderCircle
        role="status"
        aria-label={t('loadingMembership')}
        className="mx-auto mt-8 size-6 animate-spin"
      />
    );
  }
  if (membership.isError) {
    const accessDenied =
      membership.error instanceof FundRequestError && membership.error.status === 403;
    const sessionExpired =
      membership.error instanceof FundRequestError && membership.error.status === 401;
    let errorMessage: 'sessionExpired' | 'accessDenied' | 'loadFailed' = 'loadFailed';
    if (sessionExpired) errorMessage = 'sessionExpired';
    else if (accessDenied) errorMessage = 'accessDenied';
    return (
      <div role="alert" className="flex flex-col gap-4 text-sm">
        <p>{t(errorMessage)}</p>
        <Button
          size="lg"
          className={SECONDARY_BUTTON}
          onClick={sessionExpired ? onSignIn : () => void membership.refetch()}
        >
          {t(sessionExpired ? 'uploadSignIn' : 'retry')}
        </Button>
      </div>
    );
  }

  const { status } = membership.data;
  if (joining && status !== 'none') return <Navigate to={FundRoute.to} replace />;
  if (status === 'none' && !joining) return <FundIntroduction />;
  if (status === 'active' || status === 'past_due') {
    return (
      <div className="flex flex-col gap-4">
        {status === 'past_due' && (
          <>
            <p role="alert" className="text-destructive text-sm">
              {t('memberPastDueBody')}
            </p>
            <ManageMembershipButton />
          </>
        )}
        <FundOverview userId={userId} sessionId={sessionId} onSignIn={onSignIn} />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      {status !== 'none' && (
        <FundStatusCard
          tone={status === 'pending' ? 'warn' : 'danger'}
          title={t(`${status}Title`)}
          body={t(`${status}Body`)}
        />
      )}
      <JoinForm onAlreadyMember={() => void membership.refetch()} />
      {status === 'canceled' && (
        <FundOverview userId={userId} sessionId={sessionId} onSignIn={onSignIn} canUpload={false} />
      )}
    </div>
  );
}

function JoinForm({ onAlreadyMember }: { onAlreadyMember: () => void }) {
  const { t, i18n } = useTranslation(NAMESPACE);
  const euro = useEuro();
  // Unticked by default: an acceptance must be the member's own act.
  const [accepted, setAccepted] = useState(false);
  const { state, open } = useOpenStripe(onAlreadyMember);
  const [tier, setTier] = useState<(typeof TIERS)[number]>(RECOMMENDED_TIER);
  const [solidarityAmount, setSolidarityAmount] = useState(SOLIDARITY_MIN);
  const amountCents = tier.id === 'solidarity' ? solidarityAmount * 100 : tier.cents;
  const paymentLabel = t('join', { amount: euro(amountCents) });

  return (
    <section aria-labelledby="fund-price-title" className="flex flex-col gap-3">
      <fieldset
        aria-describedby="fund-contribution-impact"
        disabled={state === 'opening'}
        className="min-w-0"
      >
        <legend id="fund-price-title" className="font-heading mb-3 text-base font-semibold">
          {t('priceTitle')}
        </legend>
        <div className="flex flex-col gap-2">
          {TIERS.map((option) => (
            <div
              key={option.id}
              className="border-border rounded-lg border has-checked:border-white"
            >
              <label className="hover:bg-muted/40 grid cursor-pointer grid-cols-[auto_1fr_auto] items-center gap-x-3 rounded-lg px-4 py-4 text-sm has-checked:font-semibold">
                <input
                  type="radio"
                  name="fund-tier"
                  checked={tier.id === option.id}
                  onChange={() => setTier(option)}
                  className="border-border-strong checked:border-accent-bright checked:bg-accent-bright size-4 shrink-0 appearance-none rounded-full border bg-clip-content p-[3px]"
                />
                <span className="flex flex-wrap items-baseline gap-x-2">
                  {t(option.id)}
                  {option === RECOMMENDED_TIER && (
                    <span className="text-muted-foreground text-xs font-normal">
                      {t('recommended')}
                    </span>
                  )}
                </span>
                <span className="text-base whitespace-nowrap tabular-nums">
                  {euro(option === tier ? amountCents : option.cents)}
                  {option.id === 'solidarity' && option !== tier && '+'}
                </span>
              </label>
              {option === tier && option.id === 'solidarity' && (
                <div className="px-4 pb-3">
                  <input
                    type="range"
                    aria-label={t('amountField')}
                    aria-valuetext={t('contribution', { amount: euro(amountCents) })}
                    min={SOLIDARITY_MIN}
                    max={SOLIDARITY_MAX}
                    step={1}
                    value={solidarityAmount}
                    onChange={(event) => setSolidarityAmount(event.target.valueAsNumber)}
                    className="accent-accent-bright block h-2 w-full cursor-pointer"
                  />
                  <div
                    aria-hidden="true"
                    className="text-muted-foreground mt-2 flex justify-between text-xs"
                  >
                    <span>{euro(option.cents)}</span>
                    <span>{euro(SOLIDARITY_MAX * 100)}</span>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
        <p id="fund-contribution-impact" className="text-foreground/70 mt-3 text-sm text-pretty">
          {t('contributionImpact')}
        </p>
      </fieldset>
      <label className="mt-2 flex items-start gap-3 text-sm">
        <input
          type="checkbox"
          checked={accepted}
          onChange={(event) => setAccepted(event.target.checked)}
          className="accent-accent-bright mt-0.5 size-4 shrink-0 rounded border"
        />
        <span>
          {t('termsAccept')}{' '}
          <a
            href={fundTermsUrl(i18n.resolvedLanguage)}
            target="_blank"
            rel="noopener noreferrer"
            className="text-foreground underline"
          >
            {t('termsLink')}
          </a>
          {t('termsAcceptEnd')}
        </span>
      </label>
      <Button
        size="lg"
        className={PRIMARY_BUTTON}
        disabled={state === 'opening' || !accepted}
        onClick={() => void open('/checkout-sessions', { amountCents })}
      >
        {state === 'opening' ? <LoaderCircle className="animate-spin" /> : paymentLabel}
      </Button>
      {state === 'failed' && (
        <p role="alert" className="text-destructive text-sm">
          {t('stripeFailed')}
        </p>
      )}
      <FundPrivacyNote />
    </section>
  );
}
