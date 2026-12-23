import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { ShieldCheck } from 'lucide-react';
import { Prose } from '@/components/shared/prose';
import { getFeatureFlags } from '@/lib/feature-flags';
import {
  buildLocaleAlternates,
  buildLocaleUrl,
  getCanonicalBaseUrl,
  socialTitle,
} from '@/lib/seo';

export async function generateMetadata({
  params,
}: {
  params: { locale: string };
}): Promise<Metadata> {
  const BASE = getCanonicalBaseUrl();
  const title = 'Is Zenova Safe? — Trust & Safety';
  const description =
    'Yes — Zenova Rwanda uses National ID verification, buyer & seller ratings, and in-app messaging to keep you safe. Learn how we protect every transaction.';
  return {
    title,
    description,
    alternates: buildLocaleAlternates(params.locale, '/safety'),
    openGraph: {
      title: socialTitle(title),
      description,
      url: buildLocaleUrl(params.locale, '/safety'),
      siteName: 'Zenova Rwanda | Buy & Sell',
      images: [{ url: `${BASE}/og-default.png`, width: 1200, height: 630, alt: 'Zenova Rwanda Safety' }],
      type: 'website',
      locale: params.locale,
    },
    twitter: { card: 'summary', title: socialTitle(title), description },
  };
}

/**
 * "Is this safe?" trust page (Visitor spec §7) — plain-language answers to the
 * fraud/payment-safety objection named as the platform's core problem. Fully
 * translated (rw/en/fr), reachable pre- and post-signup, and linked from every
 * verification prompt. Also explains how verification works and protects IDs.
 */
export default async function SafetyPage({ params }: { params: { locale: string } }) {
  setRequestLocale(params.locale);
  const [t, flags] = await Promise.all([getTranslations('safety'), getFeatureFlags()]);
  const jobsAny = flags.jobsEnabled || flags.hiringEnabled || flags.cvBuilderEnabled;
  const items = [1, 2, 3, 4, 5];

  return (
    <Prose title={t('title')}>
      <p className="flex items-center gap-2 text-primary">
        <ShieldCheck className="h-5 w-5" /> {t('intro')}
      </p>
      <dl className="space-y-5">
        {items.map((n) => (
          <div key={n}>
            <dt className="font-semibold text-foreground">{t(`q${n}`)}</dt>
            <dd className="mt-1">{n === 5 && !jobsAny ? t('a5NoJobs') : t(`a${n}`)}</dd>
          </div>
        ))}
      </dl>
    </Prose>
  );
}
