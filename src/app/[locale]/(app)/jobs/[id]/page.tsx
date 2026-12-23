import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale, getLocale } from 'next-intl/server';
import { MapPin, Users, Wallet, Sparkles, Navigation, FileText, Pencil } from 'lucide-react';
import { Link } from '@/i18n/routing';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { SellerTrustCard } from '@/components/trust/seller-trust-card';
import { ApplyButton } from '@/components/jobs/apply-button';
import { LiveItemStatus } from '@/components/shared/live-item-status';
import { MessageSellerButton } from '@/components/messaging/message-seller-button';
import { ContactLinks } from '@/components/shared/contact-links';
import { ReportDialog } from '@/components/trust/report-dialog';
import { ShareButton } from '@/components/shared/share-button';
import { formatPay } from '@/components/jobs/job-card';
import { getJob, getCvSkills } from '@/lib/queries';
import { docTypeKey } from '@/lib/documents';
import { asContact } from '@/lib/contact';
import { getCurrentUser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { timeAgo } from '@/lib/utils';
import { matchScore, labelForSkill } from '@/lib/skills';
import { getFeatureFlags } from '@/lib/feature-flags';
import {
  NOINDEX_ROBOTS,
  buildLocaleAlternates,
  buildLocaleUrl,
  getCanonicalBaseUrl,
  socialTitle,
} from '@/lib/seo';

export const dynamic = 'force-dynamic';

// ── SEO: Per-job metadata ─────────────────────────────────────────────────────
export async function generateMetadata({
  params,
}: {
  params: { locale: string; id: string };
}): Promise<Metadata> {
  const [flags, job] = await Promise.all([getFeatureFlags(), getJob(params.id)]);
  if (!flags.jobsEnabled || !job || job.status === 'CLOSED') {
    return { robots: NOINDEX_ROBOTS };
  }

  const BASE = getCanonicalBaseUrl();
  const employer = job.employer.businessName || job.employer.fullName;
  const location = job.location ? ` in ${job.location}` : ' in Rwanda';
  const jobType = job.type === 'GIG' ? 'Gig' : 'Job';

  const title = `${job.title}${location} – ${jobType} Opportunity`;
  const rawDesc = job.description?.replace(/\s+/g, ' ').trim() ?? '';
  const description = rawDesc.length > 155
    ? rawDesc.slice(0, 152) + '…'
    : rawDesc || `${jobType} opportunity: ${job.title}${location}. Posted by ${employer} on Zenova Rwanda.`;

  const path = `/jobs/${job.id}`;
  const canonicalUrl = buildLocaleUrl(params.locale, path);

  return {
    title,
    description,
    alternates: buildLocaleAlternates(params.locale, path),
    openGraph: {
      title: socialTitle(title),
      description,
      url: canonicalUrl,
      siteName: 'Zenova Rwanda | Buy & Sell',
      images: [{ url: `${BASE}/og-default.png`, width: 1200, height: 630, alt: 'Zenova Rwanda Jobs' }],
      type: 'website',
      locale: params.locale,
    },
    twitter: {
      card: 'summary_large_image',
      title: socialTitle(title),
      description,
      images: [`${BASE}/og-default.png`],
    },
  };
}

export default async function JobDetailPage({
  params,
}: {
  params: { locale: string; id: string };
}) {
  setRequestLocale(params.locale);
  const t = await getTranslations('jobs');
  const tt = await getTranslations('trust');
  const tc = await getTranslations('common');
  const tcv = await getTranslations('cv');
  const tContact = await getTranslations('contact');
  const locale = await getLocale();

  const [flags, job, user] = await Promise.all([
    getFeatureFlags(),
    getJob(params.id),
    getCurrentUser(),
  ]);
  if (!flags.jobsEnabled || !job) notFound();

  const isOwner = user?.id === job.employer.id;

  const [hasCv, myDocs, existingApplication, ratingAgg, cvSkills] = await Promise.all([
    user
      ? prisma.cV.findFirst({ where: { userId: user.id }, orderBy: { updatedAt: 'desc' }, select: { id: true } })
      : Promise.resolve(null),
    // Seekers can also apply with an uploaded document (CV/letter) — not only the
    // structured builder. Fetch the types they hold to check against what the job
    // requires.
    user
      ? prisma.seekerDocument.findMany({
          where: { userId: user.id },
          select: { id: true, type: true, label: true },
          orderBy: { createdAt: 'desc' },
        })
      : Promise.resolve([] as { id: string; type: string; label: string }[]),
    user
      ? prisma.application.findUnique({
          where: { jobId_applicantId: { jobId: job.id, applicantId: user.id } },
          select: { id: true },
        })
      : Promise.resolve(null),
    prisma.review.aggregate({ where: { revieweeId: job.employer.id }, _avg: { rating: true } }),
    user && !isOwner ? getCvSkills(user.id) : Promise.resolve([]),
  ]);
  const canApply = Boolean(hasCv) || myDocs.length > 0;
  // Which required documents the seeker is still missing (a CV counts if they
  // built the structured one). Drives the apply checklist.
  const haveTypes = new Set(myDocs.map((d) => d.type));
  if (hasCv) haveTypes.add('CV');
  const missingDocs = job.requiredDocuments.filter((d) => !haveTypes.has(d));

  const pay = formatPay(job, locale, t('payNegotiable'), (p) => t(`form.period${cap(p)}`));
  // "Why you match" — real overlap between the seeker's CV and this posting (§5).
  const match = matchScore(cvSkills, job.skills);

  // Count the view (non-owner) — feeds the employer performance rule engine (§2).
  if (user && !isOwner) {
    void prisma.job.update({ where: { id: job.id }, data: { viewCount: { increment: 1 } } }).catch(() => {});
  }

  return (
    <div className="container max-w-4xl py-6">
      <LiveItemStatus topic={`job:${job.id}`} />

      {/* ── Structured data: JobPosting + BreadcrumbList (Google Rich Results) ── */}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify([
            {
              '@context': 'https://schema.org',
              '@type': 'JobPosting',
              title: job.title,
              description: job.description || job.title,
              datePosted: job.createdAt.toISOString(),
              validThrough: new Date(job.createdAt.getTime() + 90 * 24 * 60 * 60 * 1000).toISOString(),
              directApply: true,
              hiringOrganization: {
                '@type': 'Organization',
                name: job.employer.businessName || job.employer.fullName,
              },
              jobLocation: {
                '@type': 'Place',
                address: {
                  '@type': 'PostalAddress',
                  addressLocality: job.location ?? 'Rwanda',
                  addressCountry: 'RW',
                },
              },
              employmentType: job.type === 'GIG' ? 'TEMPORARY' : 'FULL_TIME',
              url: buildLocaleUrl(params.locale, `/jobs/${job.id}`),
              ...(job.payMin && {
                baseSalary: {
                  '@type': 'MonetaryAmount',
                  currency: 'RWF',
                  value: {
                    '@type': 'QuantitativeValue',
                    minValue: Math.round(job.payMin / 100),
                    ...(job.payMax && { maxValue: Math.round(job.payMax / 100) }),
                    unitText: job.payPeriod ?? 'MONTH',
                  },
                },
              }),
            },
            {
              '@context': 'https://schema.org',
              '@type': 'BreadcrumbList',
              itemListElement: [
                { '@type': 'ListItem', position: 1, name: 'Home', item: buildLocaleUrl(params.locale, '') },
                { '@type': 'ListItem', position: 2, name: 'Jobs', item: buildLocaleUrl(params.locale, '/jobs') },
                { '@type': 'ListItem', position: 3, name: job.title, item: buildLocaleUrl(params.locale, `/jobs/${job.id}`) },
              ],
            },
          ]),
        }}
      />

      <div className="grid gap-6 md:grid-cols-3">
        <div className="space-y-5 md:col-span-2">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={job.type === 'GIG' ? 'accent' : 'secondary'}>
                {job.type === 'GIG' ? t('typeGig') : t('typeJob')}
              </Badge>
              {job.status === 'CLOSED' && <Badge variant="muted">{t('closeJob')}</Badge>}
            </div>
            <h1 className="text-2xl font-bold tracking-tight">{job.title}</h1>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <Wallet className="h-4 w-4" /> {pay}
              </span>
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-4 w-4" /> {job.location}
              </span>
              {job.latitude != null && job.longitude != null && (
                <a
                  href={`https://www.google.com/maps/dir/?api=1&destination=${job.latitude},${job.longitude}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                >
                  <Navigation className="h-4 w-4" /> {t('getDirections')}
                </a>
              )}
              <span className="inline-flex items-center gap-1">
                <Users className="h-4 w-4" /> {t('applicants', { count: job._count.applications })}
              </span>
              <span>{timeAgo(job.createdAt, locale)}</span>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {isOwner ? (
              flags.hiringEnabled ? (
                <>
                  <Button asChild>
                    <Link href={`/jobs/${job.id}/applicants`}>
                      <Users className="h-4 w-4" /> {t('manageApplicants')}
                    </Link>
                  </Button>
                  <Button asChild variant="outline">
                    <Link href={`/jobs/${job.id}/edit`}>
                      <Pencil className="h-4 w-4" /> {tc('edit')}
                    </Link>
                  </Button>
                </>
              ) : null
            ) : (
              <>
                <ApplyButton
                  jobId={job.id}
                  canApply={canApply}
                  alreadyApplied={Boolean(existingApplication)}
                  requiredDocs={job.requiredDocuments}
                  missingDocs={missingDocs}
                  documents={myDocs}
                />
                <MessageSellerButton
                  jobId={job.id}
                  label={t('title')}
                  variant="outline"
                />
                <ReportDialog targetType="JOB" targetId={job.id} label={tt('reportJob')} />
              </>
            )}
            <ShareButton title={job.title} label={tc('share')} />
          </div>

          {/* Why you match — surfaces the specific overlapping skills (§5). */}
          {!isOwner && job.skills.length > 0 && match.overlap.length > 0 && (
            <div className="rounded-xl border border-success/30 bg-success/5 p-4">
              <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-success">
                <Sparkles className="h-4 w-4" />
                {match.tier === 'strong' ? t('matchStrong') : t('matchGood')} · {t('whyYouMatch')}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {match.overlap.map((k) => (
                  <Badge key={k} variant="success">
                    {labelForSkill(k, locale)}
                  </Badge>
                ))}
              </div>
            </div>
          )}

          {job.skills.length > 0 && (
            <div className="space-y-2">
              <p className="text-sm font-semibold">{t('requiredSkills')}</p>
              <div className="flex flex-wrap gap-1.5">
                {job.skills.map((k) => {
                  const have = match.overlap.includes(k);
                  return (
                    <Badge key={k} variant={have ? 'success' : 'secondary'}>
                      {labelForSkill(k, locale)}
                    </Badge>
                  );
                })}
              </div>
            </div>
          )}

          <div className="whitespace-pre-wrap rounded-xl border border-border bg-card p-4 shadow-sm text-sm leading-relaxed">
            {job.description}
          </div>

          {/* Who qualifies — the employer's stated requirements. */}
          {job.requirements && (
            <div className="mt-3 rounded-xl border border-border bg-card p-4 shadow-sm">
              <h2 className="mb-2 text-sm font-semibold">{t('requirementsTitle')}</h2>
              <p className="whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">
                {job.requirements}
              </p>
            </div>
          )}

          {/* Documents an applicant must provide. */}
          {job.requiredDocuments.length > 0 && (
            <div className="mt-3 rounded-xl border border-border bg-card p-4 shadow-sm">
              <h2 className="mb-2 flex items-center gap-1.5 text-sm font-semibold">
                <FileText className="h-4 w-4 text-primary" /> {t('requiredDocsTitle')}
              </h2>
              <ul className="flex flex-wrap gap-2">
                {job.requiredDocuments.map((d) => (
                  <li
                    key={d}
                    className="inline-flex items-center gap-1 rounded-full border border-border bg-secondary/40 px-2.5 py-1 text-xs font-medium"
                  >
                    <FileText className="h-3.5 w-3.5 text-muted-foreground" /> {tcv(docTypeKey(d))}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Extra contact the employer added — tap-to-call / WhatsApp / email / IG. */}
          {asContact(job.contactInfo) && (
            <div className="mt-3 space-y-1.5">
              <p className="text-sm font-semibold">{tContact('title')}</p>
              <ContactLinks contact={asContact(job.contactInfo)} />
            </div>
          )}
        </div>

        <div className="md:col-span-1">
          <SellerTrustCard
            person={job.employer}
            rating={ratingAgg._avg.rating ?? 0}
            reviewCount={0}
            itemCount={job._count.applications}
            itemCountLabel={t('applicants', { count: job._count.applications })}
            locale={params.locale}
            linkLabel={t('viewCompanyJobs')}
            linkAnchor="jobs"
          />
        </div>
      </div>
    </div>
  );
}

function cap(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
