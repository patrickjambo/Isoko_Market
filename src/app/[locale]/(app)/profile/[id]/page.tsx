import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Package, Star, Briefcase } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { ProfileHeader } from '@/components/profile/profile-header';
import { ListingCard } from '@/components/marketplace/listing-card';
import { JobCard } from '@/components/jobs/job-card';
import { PublicStoreCatalog } from '@/components/store/public-store-catalog';
import { getEmployerOpenJobs } from '@/lib/queries';
import { StarRating } from '@/components/trust/star-rating';
import { EmptyState } from '@/components/shared/empty-state';
import { getCurrentUser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { initials, timeAgo } from '@/lib/utils';
import { queryPublicStoreCatalog } from '@/lib/store/service';
import { getFeatureFlags } from '@/lib/feature-flags';
import {
  NOINDEX_ROBOTS,
  buildLocaleAlternates,
  buildLocaleUrl,
  getCanonicalBaseUrl,
  socialTitle,
} from '@/lib/seo';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: { locale: string; id: string };
}): Promise<Metadata> {
  const person = await prisma.user.findUnique({
    where: { id: params.id },
    select: {
      fullName: true,
      businessName: true,
      avatarUrl: true,
      location: true,
      isVerified: true,
      accountStatus: true,
      listings: { where: { status: 'ACTIVE' }, take: 1, select: { id: true } },
      store: {
        select: {
          isActive: true,
          products: {
            where: { isActive: true, visibility: { in: ['STORE_CATALOG', 'MARKETPLACE'] } },
            take: 1,
            select: { id: true },
          },
        },
      },
    },
  });
  if (!person || person.accountStatus !== 'ACTIVE') return { robots: NOINDEX_ROBOTS };

  const hasPublicStorefront =
    person.isVerified &&
    (person.listings.length > 0 || Boolean(person.store?.isActive && person.store.products.length > 0));
  const BASE = getCanonicalBaseUrl();
  const sellerName = person.businessName || person.fullName;
  const locationLabel = person.location ? ` — ${person.location}` : ' — Rwanda';
  const verifiedLabel = person.isVerified ? ' ✓ Verified Seller' : '';
  const title = `${sellerName}${locationLabel}${verifiedLabel}`;
  const description = hasPublicStorefront
    ? `Browse ${sellerName}'s verified shop catalogue, listings, and customer ratings on Zenova Rwanda.`
    : `User profile on Zenova Rwanda.`;

  const ogImage = person.avatarUrl
    ? (person.avatarUrl.startsWith('http') ? person.avatarUrl : `${BASE}${person.avatarUrl}`)
    : `${BASE}/og-default.png`;
  const profileUrl = buildLocaleUrl(params.locale, `/profile/${params.id}`);

  return {
    title,
    description,
    // Never index personal buyer accounts or unverified profiles with no public storefront
    ...(!hasPublicStorefront ? { robots: NOINDEX_ROBOTS } : {}),
    alternates: buildLocaleAlternates(params.locale, `/profile/${params.id}`),
    openGraph: {
      title: socialTitle(title),
      description,
      url: profileUrl,
      siteName: 'Zenova Rwanda | Buy & Sell',
      images: [{ url: ogImage, width: 400, height: 400, alt: sellerName }],
      type: 'profile',
      locale: params.locale,
    },
    twitter: {
      card: 'summary',
      title: socialTitle(title),
      description,
      images: [ogImage],
    },
  };
}

export default async function PublicProfilePage({
  params,
}: {
  params: { locale: string; id: string };
}) {
  setRequestLocale(params.locale);
  const t = await getTranslations('profile');

  const [person, viewer, flags] = await Promise.all([
    prisma.user.findUnique({ where: { id: params.id } }),
    getCurrentUser(),
    getFeatureFlags(),
  ]);
  if (!person) notFound();

  const [listings, publicCatalog, jobs, ratingAgg, reviews, completedTx, itemsSold] = await Promise.all([
    prisma.listing.findMany({
      where: { sellerId: person.id, status: 'ACTIVE' },
      orderBy: [{ isFeatured: 'desc' }, { createdAt: 'desc' }],
      take: 60,
      select: {
        id: true,
        title: true,
        price: true,
        location: true,
        status: true,
        kind: true,
        stockQty: true,
        isFeatured: true,
        images: { take: 1, orderBy: { position: 'asc' }, select: { url: true } },
        category: { select: { slug: true } },
        seller: { select: { fullName: true, isVerified: true, verificationStatus: true } },
      },
    }),
    queryPublicStoreCatalog({
      ownerId: person.id,
      locale: params.locale,
      page: 1,
      pageSize: 40,
      includeCategories: true,
    }),
    flags.jobsEnabled ? getEmployerOpenJobs(person.id) : Promise.resolve([]),
    prisma.review.aggregate({ where: { revieweeId: person.id }, _avg: { rating: true } }),
    prisma.review.findMany({
      where: { revieweeId: person.id },
      orderBy: { createdAt: 'desc' },
      take: 10,
      include: { reviewer: { select: { fullName: true, avatarUrl: true } } },
    }),
    // Transaction history summary (Section 6.1) — completed payments + items sold.
    prisma.transaction.count({ where: { userId: person.id, status: 'SUCCESS' } }),
    prisma.listing.count({ where: { sellerId: person.id, status: 'SOLD' } }),
  ]);

  const isPublicStorefront =
    person.accountStatus === 'ACTIVE' &&
    person.isVerified &&
    (listings.length > 0 || (publicCatalog !== null && publicCatalog.products.length > 0));
  const storefrontName = publicCatalog?.store.name || person.businessName || person.fullName;
  const storefrontUrl = buildLocaleUrl(params.locale, `/profile/${person.id}`);

  return (
    <div className="container max-w-4xl space-y-6 py-6">
      {isPublicStorefront && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify([
              {
                '@context': 'https://schema.org',
                '@type': 'Store',
                name: storefrontName,
                description: publicCatalog?.store.description || person.bio || `${storefrontName} storefront on Zenova Rwanda.`,
                url: storefrontUrl,
                ...(person.location
                  ? {
                      address: {
                        '@type': 'PostalAddress',
                        addressLocality: person.location,
                        addressCountry: 'RW',
                      },
                    }
                  : {}),
                ...(reviews.length > 0 && (ratingAgg._avg.rating ?? 0) > 0
                  ? {
                      aggregateRating: {
                        '@type': 'AggregateRating',
                        ratingValue: (ratingAgg._avg.rating ?? 0).toFixed(1),
                        reviewCount: reviews.length,
                      },
                    }
                  : {}),
              },
              ...((publicCatalog?.products.length || listings.length) > 0
                ? [
                    {
                      '@context': 'https://schema.org',
                      '@type': 'ItemList',
                      name: `${storefrontName} Catalogue`,
                      numberOfItems: publicCatalog?.meta.total ?? listings.length,
                      itemListElement: (
                        publicCatalog?.products.slice(0, 12).map((item, idx) => ({
                          '@type': 'ListItem',
                          position: idx + 1,
                          name: item.name,
                          url: item.listingId
                            ? buildLocaleUrl(params.locale, `/marketplace/${item.listingId}`)
                            : `${storefrontUrl}#store`,
                        })) ??
                        listings.slice(0, 12).map((item, idx) => ({
                          '@type': 'ListItem',
                          position: idx + 1,
                          name: item.title,
                          url: buildLocaleUrl(params.locale, `/marketplace/${item.id}`),
                        }))
                      ),
                    },
                  ]
                : []),
            ]),
          }}
        />
      )}
      <ProfileHeader
        person={person}
        isOwner={viewer?.id === person.id}
        rating={ratingAgg._avg.rating ?? 0}
        reviewCount={reviews.length}
        locale={params.locale}
      />

      {/* Transaction history summary (Section 6.1) */}
      <section>
        <h2 className="mb-3 text-lg font-semibold">{t('tradingSummary')}</h2>
        <dl className="grid grid-cols-3 gap-3">
          <SummaryStat label={t('completedTransactions')} value={completedTx} />
          <SummaryStat label={t('itemsSold')} value={itemsSold} />
          <SummaryStat label={t('reviews')} value={reviews.length} />
        </dl>
      </section>

      <section id="store" className="scroll-mt-20 space-y-5">
        <h2 className="text-lg font-semibold">{t('store')}</h2>
        {publicCatalog && publicCatalog.products.length > 0 && (
          <PublicStoreCatalog
            products={publicCatalog.products}
            categories={publicCatalog.categories}
            locale={params.locale}
            isOwner={viewer?.id === person.id}
            storeName={publicCatalog.store.name}
            storeTagline={publicCatalog.store.description}
            ownerId={person.id}
            totalCount={publicCatalog.meta.total}
          />
        )}
        {(() => {
          const storeProductsRaw = publicCatalog?.products ?? [];
          const storeLinkedIds = new Set(storeProductsRaw.map((p) => p.listingId).filter(Boolean));
          const standaloneListings = listings.filter((l) => !storeLinkedIds.has(l.id));
          if (standaloneListings.length === 0 && storeProductsRaw.length === 0) {
            return <EmptyState icon={Package} title={t('listings')} />;
          }
          if (standaloneListings.length === 0) return null;
          return (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {standaloneListings.map((l) => (
                <ListingCard key={l.id} listing={l} />
              ))}
            </div>
          );
        })()}
      </section>

      {jobs.length > 0 && (
        <section id="jobs" className="scroll-mt-20">
          <h2 className="mb-3 flex items-center gap-2 text-lg font-semibold">
            <Briefcase className="h-5 w-5 text-primary" /> {t('openPositions')}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {jobs.map((job) => (
              <JobCard key={job.id} job={job} />
            ))}
          </div>
        </section>
      )}

      <section>
        <h2 className="mb-3 text-lg font-semibold">{t('reviews')}</h2>
        {reviews.length === 0 ? (
          <EmptyState icon={Star} title={t('noReviews')} />
        ) : (
          <ul className="space-y-3">
            {reviews.map((r) => (
              <li key={r.id} className="rounded-xl border border-border bg-card p-4">
                <div className="mb-1 flex items-center gap-2">
                  <Avatar className="h-8 w-8">
                    {r.reviewer.avatarUrl && (
                      <AvatarImage src={r.reviewer.avatarUrl} alt={r.reviewer.fullName} />
                    )}
                    <AvatarFallback>{initials(r.reviewer.fullName)}</AvatarFallback>
                  </Avatar>
                  <span className="text-sm font-semibold">{r.reviewer.fullName}</span>
                  <span className="ml-auto text-xs text-muted-foreground">
                    {timeAgo(r.createdAt, params.locale)}
                  </span>
                </div>
                <StarRating value={r.rating} />
                {r.comment && <p className="mt-1 text-sm text-muted-foreground">{r.comment}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function SummaryStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4 text-center">
      <dd className="text-2xl font-extrabold text-primary">{value.toLocaleString()}</dd>
      <dt className="text-xs text-muted-foreground">{label}</dt>
    </div>
  );
}
