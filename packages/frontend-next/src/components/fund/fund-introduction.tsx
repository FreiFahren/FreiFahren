import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';

import { PRIMARY_BUTTON } from '@/components/account/account-layout';
import { Button } from '@freifahren/ui/button';
import { fundTermsUrl } from '@/lib/privacy-policy';
import { Route as JoinRoute } from '@/routes/fund/join';

import { NAMESPACE } from './fund.i18n';

const STEPS = ['contributeTitle', 'submitFineTitle', 'reviewFineTitle'] as const;

export function FundIntroduction() {
  const { t, i18n } = useTranslation(NAMESPACE);

  return (
    <section
      aria-labelledby="fund-intro-title"
      className="flex flex-col gap-5 [@media(max-height:640px)]:gap-3"
    >
      <div className="space-y-3 pt-2">
        <h2
          id="fund-intro-title"
          className="font-heading text-3xl leading-tight font-bold text-balance [@media(max-height:640px)]:text-2xl"
        >
          {t('headline')}
        </h2>
        <p className="text-foreground/80 text-base leading-relaxed [@media(max-height:640px)]:text-sm">
          {t('introBody')}
        </p>
      </div>
      <ol>
        {STEPS.map((step, index) => (
          <li key={step} className="flex items-baseline gap-4 py-4 [@media(max-height:640px)]:py-2">
            <span aria-hidden="true" className="text-accent-bright font-mono text-sm font-semibold">
              0{index + 1}
            </span>
            <span className="font-heading text-base font-semibold">{t(step)}</span>
          </li>
        ))}
      </ol>
      <p className="text-muted-foreground text-sm">
        {t('introNote')}{' '}
        <a
          href={fundTermsUrl(i18n.resolvedLanguage)}
          target="_blank"
          rel="noopener noreferrer"
          className="text-foreground underline"
        >
          {t('termsLink')}
        </a>
      </p>
      <Button asChild size="lg" className={PRIMARY_BUTTON}>
        <Link to={JoinRoute.to} preload="render">
          {t('continueToJoin')}
        </Link>
      </Button>
      <p className="text-muted-foreground flex items-center justify-center gap-2 font-[Folio] text-sm">
        {t('inCooperationWith')}
        <img
          src="/die-partei.png"
          alt="Die PARTEI"
          width="114"
          height="26"
          className="rounded-sm bg-white px-1 py-0.5"
        />
      </p>
    </section>
  );
}
