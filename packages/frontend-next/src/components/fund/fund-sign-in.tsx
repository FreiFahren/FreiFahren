import { useTranslation } from 'react-i18next';

import { queryClient } from '@/api/queryClient';
import { SignInForm } from '@/components/account/sign-in-form';
import { membershipQueryOptions } from '@/hooks/use-membership';

import { NAMESPACE } from './fund.i18n';

export function FundSignIn() {
  const { t } = useTranslation(NAMESPACE);
  return (
    <section aria-labelledby="fund-sign-in-title">
      <h2 id="fund-sign-in-title" className="font-heading mb-3 text-xl font-semibold">
        {t('signInTitle')}
      </h2>
      <SignInForm
        onSignedIn={(userId) => {
          // Better Auth already refreshes the session after OTP sign-in. Fetch membership in parallel.
          void queryClient.prefetchQuery(membershipQueryOptions(userId));
        }}
      />
    </section>
  );
}
