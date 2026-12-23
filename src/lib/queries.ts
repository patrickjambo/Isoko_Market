import 'server-only';
import { cache } from 'react';
import { unstable_cache } from 'next/cache';
import type { Prisma } from '@prisma/client';
import { prisma } from './prisma';
import type { ListingFilter } from './validators/listing';
import type { JobFilter } from './validators/job';

const PAGE_SIZE = 12;

const listingCardSelect = {
  id: true,
  title: true,
  price: true,
  location: true,
  status: true,
  isFeatured: true,
  kind: true,
  latitude: true,
  longitude: true,
  ratingAvg: true,
  ratingCount: true,
  stockQty: true,
  discountPrice: true,
  discountEndsAt: true,
  images: { orderBy: { position: 'asc' }, take: 1, select: { url: true } },
  category: { select: { slug: true } },
  seller: { select: { fullName: true, isVerified: true, verificationStatus: true } },
} satisfies Prisma.ListingSelect;

// Homepage feeds are cached briefly (30s): the page re-renders on a poll, so
// without this every viewer would re-run these every 20s. New posts still show
// within the window, and the marketplace/jobs search paths stay uncached/fresh.
export const getFeaturedListings = unstable_cache(
  async (take = 8) =>
    prisma.listing.findMany({
      // Products only — services get their own homepage strip (getLatestServices).
      where: { status: 'ACTIVE', kind: 'PRODUCT' },
      orderBy: [{ isFeatured: 'desc' }, { createdAt: 'desc' }],
      take,
      select: listingCardSelect,
    }),
  ['home-featured-listings'],
  { revalidate: 30 }
);

/**
 * Unread messages for a user (the sidebar/badge count). `cache()`-wrapped so the
 * identical query used by both a workspace layout AND its page runs once per
 * request instead of twice.
 */
export const getUnreadMessageCount = cache((userId: string) =>
  prisma.message.count({
    where: {
      conversation: { participants: { some: { userId } } },
      senderId: { not: userId },
      readAt: null,
    },
  })
);

/** Recent active services for the homepage "Services" strip. */
export const getLatestServices = unstable_cache(
  async (take = 4) =>
    prisma.listing.findMany({
      where: { status: 'ACTIVE', kind: 'SERVICE' },
      orderBy: [{ isFeatured: 'desc' }, { createdAt: 'desc' }],
      take,
      select: listingCardSelect,
    }),
  ['home-latest-services'],
  { revalidate: 30 }
);

/** Active discounted listings for the homepage Hot Deals strip. */
export const getHotDeals = unstable_cache(
  async (take = 8) =>
    prisma.listing.findMany({
      where: {
        status: 'ACTIVE',
        discountPrice: { not: null },
        OR: [
          { discountEndsAt: null },
          { discountEndsAt: { gt: new Date() } },
        ],
      },
      orderBy: [{ isFeatured: 'desc' }, { createdAt: 'desc' }],
      take,
      select: listingCardSelect,
    }),
  ['home-hot-deals'],
  { revalidate: 60 }
);

/** Parse the `specs` URL param (JSON array of [label, value] tuples) safely. */
export function parseSpecFilter(specs?: string | null): [string, string][] {
  if (!specs) return [];
  try {
    const parsed = JSON.parse(specs);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (p): p is [string, string] =>
          Array.isArray(p) &&
          p.length === 2 &&
          typeof p[0] === 'string' &&
          typeof p[1] === 'string' &&
          p[0].trim() !== '' &&
          p[1].trim() !== ''
      )
      .slice(0, 8); // bound the AND fan-out
  } catch {
    return [];
  }
}

export type SpecFacet = { label: string; values: string[] };

/**
 * Available spec facets for ONE category — derived from that category's real
 * listings, so a phone category yields RAM/Storage and a car category yields
 * Year/Mileage. Only labels with ≥2 distinct values (a real choice) are kept.
 * Category-scoped by design: specs are meaningless across different product types.
 */
export async function getCategorySpecFacets(categoryId: string): Promise<SpecFacet[]> {
  const rows = await prisma.listing.findMany({
    where: { status: 'ACTIVE', kind: 'PRODUCT', categoryId },
    select: { specs: true },
    orderBy: { createdAt: 'desc' },
    take: 300, // bounded sample
  });

  const byLabel = new Map<string, Map<string, number>>();
  for (const r of rows) {
    if (!Array.isArray(r.specs)) continue;
    for (const s of r.specs as { label?: string; value?: string }[]) {
      const label = s?.label?.trim();
      const value = s?.value?.trim();
      if (!label || !value) continue;
      if (!byLabel.has(label)) byLabel.set(label, new Map());
      const vm = byLabel.get(label)!;
      vm.set(value, (vm.get(value) ?? 0) + 1);
    }
  }

  return [...byLabel.entries()]
    .map(([label, vm]) => ({
      label,
      values: [...vm.entries()]
        .sort((a, b) => b[1] - a[1]) // most common first
        .slice(0, 12)
        .map(([v]) => v),
    }))
    .filter((f) => f.values.length >= 2) // a facet needs a real choice
    .sort((a, b) => a.label.localeCompare(b.label));
}

export async function searchListings(filter: ListingFilter) {
  const where: Prisma.ListingWhereInput = { status: 'ACTIVE' };

  if (filter.q) {
    where.OR = [
      { title: { contains: filter.q, mode: 'insensitive' } },
      { description: { contains: filter.q, mode: 'insensitive' } },
      // Searching a shop/company name returns everything that seller is selling.
      { seller: { businessName: { contains: filter.q, mode: 'insensitive' } } },
      { seller: { fullName: { contains: filter.q, mode: 'insensitive' } } },
    ];
  }
  if (filter.categoryId) where.categoryId = filter.categoryId;
  if (filter.kind) where.kind = filter.kind;
  if (filter.condition) where.condition = filter.condition;
  // Spec facet filters (category-scoped): each selected label:value must be
  // present in the listing's specs. AND across labels; exact {label,value} match
  // via JSONB containment. Values come from real data so they always match.
  const specPairs = parseSpecFilter(filter.specs);
  if (specPairs.length > 0) {
    where.AND = specPairs.map(([label, value]) => ({
      specs: { array_contains: [{ label, value }] },
    }));
  }
  if (filter.location) where.location = { contains: filter.location, mode: 'insensitive' };
  // "Near me": bounding box around the buyer's coords (~25 km). Only geo-tagged
  // listings match — new ones captured via "Use my location".
  if (filter.lat != null && filter.lng != null) {
    const R_KM = 25;
    const dLat = R_KM / 111;
    const dLng = R_KM / (111 * Math.max(0.1, Math.cos((filter.lat * Math.PI) / 180)));
    where.latitude = { gte: filter.lat - dLat, lte: filter.lat + dLat };
    where.longitude = { gte: filter.lng - dLng, lte: filter.lng + dLng };
  }
  if (filter.verifiedOnly) where.seller = { isVerified: true };
  if (filter.minPrice != null || filter.maxPrice != null) {
    where.price = {};
    if (filter.minPrice != null) where.price.gte = filter.minPrice * 100;
    if (filter.maxPrice != null) where.price.lte = filter.maxPrice * 100;
  }
  if (filter.hotDeals) {
    // Active-discount filter — correctness never depends on a background cleanup job
    where.discountPrice = { not: null };
    const hotDealsOr: Prisma.ListingWhereInput = {
      OR: [{ discountEndsAt: null }, { discountEndsAt: { gt: new Date() } }],
    };
    where.AND = Array.isArray(where.AND)
      ? [...(where.AND as Prisma.ListingWhereInput[]), hotDealsOr]
      : [hotDealsOr];
  }

  // "Near me": sort by actual distance and attach it. The bounding box already
  // caps the set, so we sort in JS (nearest-first) rather than reach for PostGIS.
  if (filter.lat != null && filter.lng != null) {
    const rows = await prisma.listing.findMany({
      where,
      select: listingCardSelect,
      take: 300, // bounded by the ~25 km box
    });
    const ranked = rows
      .map((r) => ({
        ...r,
        distanceKm:
          r.latitude != null && r.longitude != null
            ? haversineKm(filter.lat!, filter.lng!, r.latitude, r.longitude)
            : Number.POSITIVE_INFINITY,
      }))
      .sort((a, b) => a.distanceKm - b.distanceKm);
    const start = (filter.page - 1) * PAGE_SIZE;
    return {
      items: ranked.slice(start, start + PAGE_SIZE),
      total: ranked.length,
      page: filter.page,
      pageSize: PAGE_SIZE,
    };
  }

  const orderBy: Prisma.ListingOrderByWithRelationInput[] =
    filter.sort === 'price_asc'
      ? [{ price: 'asc' }]
      : filter.sort === 'price_desc'
        ? [{ price: 'desc' }]
        : [{ isFeatured: 'desc' }, { createdAt: 'desc' }];

  const [items, total] = await Promise.all([
    prisma.listing.findMany({
      where,
      orderBy,
      skip: (filter.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: listingCardSelect,
    }),
    prisma.listing.count({ where }),
  ]);

  return { items, total, page: filter.page, pageSize: PAGE_SIZE };
}

/** Great-circle distance in km between two lat/lng points (haversine). */
function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export async function getListing(id: string) {
  const listing = await prisma.listing.findUnique({
    where: { id },
    include: {
      images: { orderBy: { position: 'asc' } },
      category: true,
      storeProduct: {
        select: {
          id: true,
          hasVariants: true,
          physicalStock: true,
          reservedStock: true,
          variants: {
            where: { isActive: true },
            orderBy: { createdAt: 'asc' },
            select: {
              id: true,
              name: true,
              sellingPrice: true,
              physicalStock: true,
              reservedStock: true,
            },
          },
        },
      },
      seller: {
        select: {
          id: true,
          fullName: true,
          businessName: true,
          phone: true,
          paymentNumber: true, // gates "Buy Now" (seller must have a payout number)
          avatarUrl: true,
          location: true,
          isVerified: true,
          verificationStatus: true,
          createdAt: true,
          lastActiveAt: true,
          _count: { select: { listings: true, reviewsReceived: true } },
        },
      },
    },
  });
  // Defense-in-depth: the seller's phone is needed only when they've opted in
  // (showPhone). The detail page already gates *rendering* on showPhone; nulling
  // it here means the number never rides along in the returned object for a
  // non-opted-in seller, so a future client-prop change can't leak it.
  if (listing && !listing.showPhone) listing.seller.phone = '';
  return listing;
}

/** Similar active listings in the same category (for the buyer "Similar" carousel). */
export async function getSimilarListings(listing: {
  id: string;
  categoryId: string | null;
  location: string;
}) {
  return prisma.listing.findMany({
    where: {
      status: 'ACTIVE',
      id: { not: listing.id },
      ...(listing.categoryId ? { categoryId: listing.categoryId } : {}),
    },
    orderBy: [{ isFeatured: 'desc' }, { createdAt: 'desc' }],
    take: 6,
    select: {
      id: true,
      title: true,
      price: true,
      location: true,
      status: true,
      isFeatured: true,
      images: { take: 1, orderBy: { position: 'asc' }, select: { url: true } },
      seller: { select: { fullName: true, isVerified: true, verificationStatus: true } },
    },
  });
}

const jobCardSelect = {
  id: true,
  title: true,
  type: true,
  payMin: true,
  payMax: true,
  payPeriod: true,
  location: true,
  skills: true,
  createdAt: true,
  employer: { select: { fullName: true, isVerified: true } },
} satisfies Prisma.JobSelect;

/** An employer's currently-open jobs, for their public company page. */
export async function getEmployerOpenJobs(employerId: string, take = 30) {
  return prisma.job.findMany({
    where: { employerId, status: 'OPEN' },
    orderBy: { createdAt: 'desc' },
    take,
    select: jobCardSelect,
  });
}

export const getLatestJobs = unstable_cache(
  async (take = 6) =>
    prisma.job.findMany({
      where: { status: 'OPEN' },
      orderBy: { createdAt: 'desc' },
      take,
      select: jobCardSelect,
    }),
  ['home-latest-jobs'],
  { revalidate: 30 }
);

export async function searchJobs(filter: JobFilter) {
  const where: Prisma.JobWhereInput = { status: 'OPEN' };
  if (filter.q) {
    where.OR = [
      { title: { contains: filter.q, mode: 'insensitive' } },
      { description: { contains: filter.q, mode: 'insensitive' } },
      // Searching a company name returns every job that employer has posted.
      { employer: { businessName: { contains: filter.q, mode: 'insensitive' } } },
      { employer: { fullName: { contains: filter.q, mode: 'insensitive' } } },
    ];
  }
  if (filter.type) where.type = filter.type;
  if (filter.location) where.location = { contains: filter.location, mode: 'insensitive' };
  if (filter.minPay != null) where.payMax = { gte: filter.minPay * 100 };

  const [items, total] = await Promise.all([
    prisma.job.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (filter.page - 1) * PAGE_SIZE,
      take: PAGE_SIZE,
      select: jobCardSelect,
    }),
    prisma.job.count({ where }),
  ]);

  return { items, total, page: filter.page, pageSize: PAGE_SIZE };
}

export async function getJob(id: string) {
  return prisma.job.findUnique({
    where: { id },
    include: {
      employer: {
        select: {
          id: true,
          fullName: true,
          businessName: true,
          avatarUrl: true,
          location: true,
          isVerified: true,
          verificationStatus: true,
          createdAt: true,
          lastActiveAt: true,
        },
      },
      _count: { select: { applications: true } },
    },
  });
}

// Six COUNTs — cached 60s so the homepage poll doesn't re-count on every tick
// for every viewer. Counters tolerate a minute of staleness.
export const getPlatformStats = unstable_cache(
  async () => {
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [rawUsers, rawListings, rawTransactions, jobs, filled, newToday] = await Promise.all([
      prisma.user.count(),
      prisma.listing.count({ where: { status: 'ACTIVE' } }),
      prisma.transaction.count({ where: { status: 'SUCCESS' } }),
      prisma.job.count(),
      prisma.application.count({ where: { status: 'HIRED' } }),
      // Freshness signal — climbs as sellers post.
      prisma.listing.count({ where: { status: 'ACTIVE', createdAt: { gte: since } } }),
    ]);

    // Social proof baselines: start at 100+ for youth reached and active listings,
    // and 1000+ for transactions so the platform displays credible scale on live,
    // and increases from these numbers with real user activity.
    const BASE_USERS = 100;
    const BASE_LISTINGS = 100;
    const BASE_TRANSACTIONS = 1000;

    const users = BASE_USERS + rawUsers;
    const listings = BASE_LISTINGS + rawListings;
    const transactions = BASE_TRANSACTIONS + rawTransactions;

    return { users, listings, transactions, jobs, filled, newToday };
  },
  ['platform-stats'],
  { revalidate: 60 }
);

/**
 * Personalized buyer-home data (Section 2): recently viewed, active orders, and
 * a "For You" feed drawn from the categories the buyer has actually engaged with
 * — no manual preferences (Section 9). All from real data, cheaply.
 */
export async function getBuyerHome(userId: string, location?: string | null) {
  const recentViews = await prisma.listingView.findMany({
    where: { userId, listing: { status: 'ACTIVE' } },
    orderBy: { viewedAt: 'desc' },
    take: 10,
    select: { listing: { select: { categoryId: true, ...listingCardSelect } } },
  });
  const recentlyViewed = recentViews.map((v) => v.listing);

  const categoryIds = [...new Set(recentlyViewed.map((l) => l.categoryId).filter(Boolean))] as string[];
  const seenIds = recentlyViewed.map((l) => l.id);

  const [activeOrders, forYou] = await Promise.all([
    prisma.order.findMany({
      where: { buyerId: userId, status: { in: ['PAYMENT_SENT', 'SELLER_CONFIRMED'] } },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: {
        id: true,
        status: true,
        amount: true,
        itemTitle: true,
        listing: { select: { title: true, images: { take: 1, orderBy: { position: 'asc' }, select: { url: true } } } },
      },
    }),
    categoryIds.length
      ? prisma.listing.findMany({
          where: { status: 'ACTIVE', sellerId: { not: userId }, categoryId: { in: categoryIds }, id: { notIn: seenIds } },
          orderBy: [{ isFeatured: 'desc' }, { createdAt: 'desc' }],
          take: 8,
          select: listingCardSelect,
        })
      : Promise.resolve([]),
  ]);

  const [trending, recommendedSellers] = await Promise.all([
    getTrending(location, seenIds),
    getRecommendedSellers(userId, categoryIds),
  ]);

  return {
    recentlyViewed,
    activeOrders: activeOrders.map((o) => ({
      id: o.id,
      status: o.status,
      amount: o.amount,
      title: o.listing?.title ?? o.itemTitle ?? 'Store item',
      image: o.listing?.images[0]?.url ?? null,
    })),
    forYou,
    trending,
    recommendedSellers,
  };
}

/** Popular active listings in the buyer's district (Section 2 — Trending Near You). */
export async function getTrending(location?: string | null, exclude: string[] = []) {
  const district = location ? location.split(',').slice(-1)[0]!.trim() : null;
  const base = { status: 'ACTIVE' as const, id: { notIn: exclude } };
  let items = await prisma.listing.findMany({
    where: district ? { ...base, location: { contains: district, mode: 'insensitive' } } : base,
    orderBy: [{ viewCount: 'desc' }, { createdAt: 'desc' }],
    take: 8,
    select: listingCardSelect,
  });
  if (items.length < 4) {
    items = await prisma.listing.findMany({
      where: base,
      orderBy: [{ viewCount: 'desc' }, { createdAt: 'desc' }],
      take: 8,
      select: listingCardSelect,
    });
  }
  return items;
}

/** Verified, highly-rated sellers in the buyer's categories (builds trust — Section 2). */
export async function getRecommendedSellers(buyerId: string, categoryIds: string[]) {
  const candidates = await prisma.listing.findMany({
    where: {
      status: 'ACTIVE',
      sellerId: { not: buyerId },
      seller: { isVerified: true },
      ...(categoryIds.length ? { categoryId: { in: categoryIds } } : {}),
    },
    select: { sellerId: true },
    distinct: ['sellerId'],
    take: 20,
  });
  const ids = candidates.map((c) => c.sellerId);
  if (ids.length === 0) return [];

  const [sellers, ratings, sales] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, fullName: true, avatarUrl: true, location: true },
    }),
    prisma.review.groupBy({ by: ['revieweeId'], where: { revieweeId: { in: ids } }, _avg: { rating: true }, _count: true }),
    prisma.order.groupBy({ by: ['sellerId'], where: { sellerId: { in: ids }, status: 'COMPLETED' }, _count: true }),
  ]);
  const ratingMap = new Map(ratings.map((r) => [r.revieweeId, { avg: r._avg.rating ?? 0, count: r._count }]));
  const salesMap = new Map(sales.map((s) => [s.sellerId, s._count]));

  return sellers
    .map((s) => ({
      id: s.id,
      fullName: s.fullName,
      avatarUrl: s.avatarUrl,
      location: s.location,
      rating: ratingMap.get(s.id)?.avg ?? 0,
      reviews: ratingMap.get(s.id)?.count ?? 0,
      sales: salesMap.get(s.id) ?? 0,
    }))
    .sort((a, b) => b.rating - a.rating || b.sales - a.sales)
    .slice(0, 4);
}

/** Which of the given listing ids the user has favourited (for card hearts). */
export async function favoritedSet(userId: string, listingIds: string[]): Promise<Set<string>> {
  if (listingIds.length === 0) return new Set();
  const rows = await prisma.favorite.findMany({
    where: { userId, listingId: { in: listingIds } },
    select: { listingId: true },
  });
  return new Set(rows.map((r) => r.listingId));
}

// ─────────────────────── Job seeker ───────────────────────

/** The stored skill keys on a user's CV (empty if no CV). Powers match scoring. */
export async function getCvSkills(userId: string): Promise<string[]> {
  const cv = await prisma.cV.findFirst({ where: { userId }, orderBy: { updatedAt: 'desc' }, select: { structuredData: true } });
  const data = cv?.structuredData as { skills?: unknown } | null;
  const skills = Array.isArray(data?.skills) ? (data!.skills as unknown[]) : [];
  return skills.filter((s): s is string => typeof s === 'string');
}

/** Rough CV completeness 0..1 from which optional sections are filled (§2 card). */
export function cvCompleteness(data: {
  skills?: unknown;
  experience?: unknown;
  education?: unknown;
  headline?: unknown;
  summary?: unknown;
} | null): { percent: number; nextStep: string | null } {
  if (!data) return { percent: 0, nextStep: 'skills' };
  const has = (v: unknown) => (Array.isArray(v) ? v.length > 0 : Boolean(v && String(v).trim()));
  // Weighted: skills carry the most (§3 — only headline + skills are required).
  const steps: [string, boolean, number][] = [
    ['skills', has(data.skills), 0.35],
    ['headline', has(data.headline), 0.15],
    ['experience', has(data.experience), 0.2],
    ['education', has(data.education), 0.15],
    ['summary', has(data.summary), 0.15],
  ];
  const percent = Math.round(steps.reduce((a, [, ok, w]) => a + (ok ? w : 0), 0) * 100);
  const nextStep = steps.find(([, ok]) => !ok)?.[0] ?? null;
  return { percent, nextStep };
}

/**
 * Job Seeker home data (§2): CV completeness, application counts by stage,
 * skill-matched "Recommended for you", and time-sensitive "Nearby gigs today".
 * All from real data — recommendations reflect true CV↔job skill overlap (§4).
 */
export async function getSeekerHome(userId: string, location?: string | null) {
  const cv = await prisma.cV.findFirst({ where: { userId }, orderBy: { updatedAt: 'desc' }, select: { structuredData: true } });
  const cvData = (cv?.structuredData ?? null) as Parameters<typeof cvCompleteness>[0];
  const completeness = cvCompleteness(cvData);
  const skills = (Array.isArray(cvData?.skills) ? cvData!.skills : []).filter(
    (s): s is string => typeof s === 'string'
  );

  const district = location ? location.split(',').slice(-1)[0]!.trim() : null;

  const [statusRows, recommended, nearbyGigs] = await Promise.all([
    prisma.application.groupBy({
      by: ['status'],
      where: { applicantId: userId },
      _count: true,
    }),
    // Recommend open jobs whose required skills overlap the seeker's CV skills.
    skills.length
      ? prisma.job.findMany({
          where: { status: 'OPEN', employerId: { not: userId }, skills: { hasSome: skills } },
          orderBy: { createdAt: 'desc' },
          take: 8,
          select: jobCardSelect,
        })
      : Promise.resolve([]),
    // Time-sensitive: recent gigs near the seeker (§2 Nearby Gigs Today).
    prisma.job.findMany({
      where: {
        status: 'OPEN',
        type: 'GIG',
        employerId: { not: userId },
        ...(district ? { location: { contains: district, mode: 'insensitive' } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 6,
      select: jobCardSelect,
    }),
  ]);

  const statusCounts: Record<string, number> = {};
  for (const r of statusRows) statusCounts[r.status] = r._count;

  return { skills, completeness, statusCounts, recommended, nearbyGigs };
}

/**
 * Category list is read on nearly every marketplace view but changes rarely,
 * so it is cached (Section 9.3 — "cache read-heavy data"). Tagged 'categories'
 * so it can be revalidated with revalidateTag('categories') on any write.
 */
export const getCategories = unstable_cache(
  async () => prisma.category.findMany({ orderBy: { nameEn: 'asc' } }),
  ['categories'],
  { tags: ['categories'], revalidate: 3600 }
);

/**
 * Public testimonials for the community section on the landing page.
 */
export async function getLandingFeedbacks() {
  try {
    return await prisma.landingFeedback.findMany({
      where: { status: 'APPROVED' },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: {
        id: true,
        name: true,
        comment: true,
        rating: true,
        createdAt: true,
      },
    });
  } catch {
    return [];
  }
}

