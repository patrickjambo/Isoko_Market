import { getTranslations, setRequestLocale } from 'next-intl/server';
import type { Metadata } from 'next';
import { PackageSearch, Plus } from 'lucide-react';
import { Link } from '@/i18n/routing';
import { Button } from '@/components/ui/button';
import { ListingCard } from '@/components/marketplace/listing-card';
import { MarketplaceFilters } from '@/components/marketplace/marketplace-filters';
import { SaveSearchButton } from '@/components/marketplace/save-search-button';
import { CategoryChips } from '@/components/marketplace/category-chips';
import { KindTabs } from '@/components/marketplace/kind-tabs';
import { SpecFilters } from '@/components/marketplace/spec-filters';
import { NearMeButton } from '@/components/marketplace/near-me-button';
import { ViewToggle } from '@/components/marketplace/view-toggle';
import { MarketMap } from '@/components/marketplace/market-map';
import { StoreResults } from '@/components/marketplace/store-results';
import { SearchBar } from '@/components/nav/search-bar';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/empty-state';
import { Pagination } from '@/components/shared/pagination';
import { listingFilterSchema } from '@/lib/validators/listing';
import {
  searchListings,
  getCategories,
  favoritedSet,
  getCategorySpecFacets,
} from '@/lib/queries';
import { getCurrentUser } from '@/lib/auth';
import { categoryName } from '@/lib/i18n-helpers';
import { districtCentroid } from '@/lib/rwanda';
import { storeName } from '@/lib/store';
import { prisma } from '@/lib/prisma';
import {
  buildLocaleAlternates,
  buildLocaleUrl,
  getCanonicalBaseUrl,
  socialTitle,
} from '@/lib/seo';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: { locale: string };
  searchParams: Record<string, string | undefined>;
}): Promise<Metadata> {
  const BASE = getCanonicalBaseUrl();
  const q = searchParams.q?.trim();
  const categoryId = searchParams.categoryId?.trim();
  const kind = searchParams.kind;
  const location = searchParams.location?.trim();
  const pageNum = Math.max(1, Number(searchParams.page ?? 1) || 1);
  const hasThinParams = Boolean(
    q ||
      searchParams.minPrice ||
      searchParams.maxPrice ||
      searchParams.condition ||
      searchParams.specs ||
      searchParams.lat ||
      searchParams.sort ||
      searchParams.hotDeals ||
      pageNum > 1
  );

  let categoryLabel: string | null = null;
  if (categoryId) {
    const cat = await prisma.category.findUnique({
      where: { id: categoryId },
      select: { nameEn: true, nameRw: true, nameFr: true },
    });
    if (cat) categoryLabel = categoryName(cat, params.locale);
  }

  let title = 'Marketplace — Buy & Sell Products and Services';
  let description =
    'Browse listings on Zenova Rwanda — buy and sell products, find services, and connect with verified sellers across Kigali and Rwanda.';

  if (q) {
    title = `"${q}" — Marketplace Search`;
    description = `Search results for "${q}" on Zenova Rwanda. Find products, services, and verified sellers near you.`;
  } else if (categoryLabel && location) {
    title = `${categoryLabel} in ${location} — Marketplace`;
    description = `Shop ${categoryLabel} in ${location}, Rwanda on Zenova Rwanda. Verified local sellers and Mobile Money support.`;
  } else if (categoryLabel) {
    title = `${categoryLabel} in Rwanda — Marketplace`;
    description = `Browse ${categoryLabel} listings across Kigali and Rwanda on Zenova Rwanda.`;
  } else if (kind === 'SERVICE') {
    title = 'Services in Rwanda — Skilled Artisans & Local Pros';
    description =
      'Find trusted technicians, artisans, rentals, and local services across Kigali and all 30 districts of Rwanda on Zenova.';
  } else if (location) {
    title = `Marketplace in ${location} — Products & Services`;
    description = `Buy and sell products and book services in ${location} on Zenova Rwanda.`;
  }

  // Canonicalize clean category / service / base pages; keep noisy searches out of the index
  const subPath =
    !hasThinParams && categoryId
      ? `/marketplace?categoryId=${categoryId}`
      : !hasThinParams && kind === 'SERVICE'
        ? '/marketplace?kind=SERVICE'
        : '/marketplace';

  return {
    title,
    description,
    ...(hasThinParams ? { robots: { index: false, follow: true } } : {}),
    alternates: buildLocaleAlternates(params.locale, subPath),
    openGraph: {
      title: socialTitle(title),
      description,
      url: buildLocaleUrl(params.locale, subPath),
      siteName: 'Zenova Rwanda | Buy & Sell',
      images: [{ url: `${BASE}/og-default.png`, width: 1200, height: 630, alt: 'Zenova Rwanda Marketplace' }],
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

export default async function MarketplacePage({
  params,
  searchParams,
}: {
  params: { locale: string };
  searchParams: Record<string, string | undefined>;
}) {
  setRequestLocale(params.locale);
  const t = await getTranslations('marketplace');

  const filter = listingFilterSchema.parse(searchParams);
  const view = searchParams.view === 'list' ? 'list' : searchParams.view === 'map' ? 'map' : 'grid';
  // Spec facets are category-scoped — only fetch them once a (product) category
  // is chosen, so a car's features never mix with a phone's.
  const showSpecFacets = Boolean(filter.categoryId) && searchParams.kind !== 'SERVICE';
  const [{ items: rawItems, total, page, pageSize }, categories, specFacets, user] = await Promise.all([
    searchListings(filter),
    getCategories(),
    showSpecFacets ? getCategorySpecFacets(filter.categoryId!) : Promise.resolve([]),
    getCurrentUser(),
  ]);
  // Annotate each card with the buyer's saved state (server-synced hearts).
  const favSet = user ? await favoritedSet(user.id, rawItems.map((i) => i.id)) : new Set<string>();
  const items = rawItems.map((i) => ({ ...i, favorited: favSet.has(i.id) }));
  const showFavorite = Boolean(user);

  // When the query looks like a shop/company name, surface those storefronts above
  // the products (only for a real text search, and only shops that have stock).
  const storeRows =
    filter.q && filter.q.trim().length >= 2
      ? await prisma.user.findMany({
          where: {
            listings: { some: { status: 'ACTIVE' } },
            OR: [
              { businessName: { contains: filter.q, mode: 'insensitive' } },
              { fullName: { contains: filter.q, mode: 'insensitive' } },
            ],
          },
          take: 4,
          select: { id: true, fullName: true, businessName: true, avatarUrl: true, isVerified: true },
        })
      : [];
  const stores = storeRows.map((s) => ({
    id: s.id,
    name: storeName(s),
    avatarUrl: s.avatarUrl,
    isVerified: s.isVerified,
  }));

  // Show categories that match the active Products/Services tab (all when on "All").
  const kindFilter = searchParams.kind;
  const localizedCategories = categories
    .filter((c) => !kindFilter || c.kind === kindFilter)
    .map((c) => ({ id: c.id, name: categoryName(c, params.locale) }));

  return (
    <div className="container py-6">
      {items.length > 0 && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify({
              '@context': 'https://schema.org',
              '@type': 'CollectionPage',
              name: searchParams.kind === 'SERVICE' ? 'Services in Rwanda' : 'Zenova Rwanda Marketplace',
              url: buildLocaleUrl(
                params.locale,
                searchParams.categoryId
                  ? `/marketplace?categoryId=${searchParams.categoryId}`
                  : '/marketplace'
              ),
              mainEntity: {
                '@type': 'ItemList',
                numberOfItems: total,
                itemListElement: items.slice(0, 12).map((item, idx) => ({
                  '@type': 'ListItem',
                  position: idx + 1,
                  url: buildLocaleUrl(params.locale, `/marketplace/${item.id}`),
                  name: item.title,
                })),
              },
            }),
          }}
        />
      )}
      <PageHeader
        icon={PackageSearch}
        eyebrow={t('eyebrow')}
        title={t('title')}
        subtitle={t('subtitle')}
        action={
          <Button asChild className="sm:w-auto">
            <Link href="/dashboard/sell">
              <Plus className="h-4 w-4" /> {t('createTitle')}
            </Link>
          </Button>
        }
      />

      {/* Search is reachable directly on the feed (Section 8.2) */}
      <div className="mb-4">
        <SearchBar />
      </div>

      {/* Primary browse split: everything · products · services */}
      <div className="mb-4">
        <KindTabs current={searchParams.kind} params={searchParams} />
      </div>

      {/* Category chips (Section 8.3) */}
      <div className="mb-4">
        <CategoryChips
          categories={localizedCategories}
          current={searchParams.categoryId}
          params={searchParams}
        />
      </div>

      {/* Category-scoped feature filters (RAM for phones, Year for cars, …) */}
      {specFacets.length > 0 && (
        <div className="mb-4">
          <SpecFilters facets={specFacets} params={searchParams} />
        </div>
      )}

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm text-muted-foreground">
          {total} {t('title').toLowerCase()}
        </span>
        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          <NearMeButton params={searchParams} />
          <SaveSearchButton
            current={{
              q: searchParams.q,
              categoryId: searchParams.categoryId,
              kind: searchParams.kind,
              condition: searchParams.condition,
              location: searchParams.location,
              minPrice: searchParams.minPrice,
              maxPrice: searchParams.maxPrice,
            }}
          />
          <ViewToggle view={view} params={searchParams} />
          <MarketplaceFilters categories={localizedCategories} current={searchParams} />
        </div>
      </div>

      {view === 'map' && (
        <div className="mb-6">
          <MarketMap
            markers={items
              .map((i) => {
                // Precise pin if the listing has one; otherwise fall back to its
                // district centroid so text-located listings still appear.
                const c =
                  i.latitude != null && i.longitude != null
                    ? { lat: i.latitude, lng: i.longitude }
                    : districtCentroid(i.location);
                return c
                  ? { id: i.id, title: i.title, price: i.price, lat: c.lat, lng: c.lng }
                  : null;
              })
              .filter((m): m is NonNullable<typeof m> => m !== null)}
            locale={params.locale}
          />
        </div>
      )}

      {/* Matching storefronts (when searching a shop/company name). */}
      <StoreResults stores={stores} />

      {items.length === 0 ? (
        // No dead-end (Section 3): point back to categories/all instead of blank.
        <EmptyState
          icon={PackageSearch}
          title={t('empty')}
          description={t('emptySuggest')}
          action={
            <Button asChild variant="outline">
              <Link href="/marketplace">{t('browseAll')}</Link>
            </Button>
          }
        />
      ) : (
        <>
          {view === 'list' ? (
            <div className="flex flex-col gap-3">
              {items.map((listing) => (
                <ListingCard key={listing.id} listing={listing} variant="list" showFavorite={showFavorite} />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
              {items.map((listing) => (
                <ListingCard key={listing.id} listing={listing} showFavorite={showFavorite} />
              ))}
            </div>
          )}
          <Pagination page={page} total={total} pageSize={pageSize} baseParams={searchParams} />
        </>
      )}
    </div>
  );
}
