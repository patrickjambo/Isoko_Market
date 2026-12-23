import type { MetadataRoute } from 'next';
import { prisma } from '@/lib/prisma';
import { getFeatureFlags } from '@/lib/feature-flags';
import {
  DEFAULT_CANONICAL_LOCALE,
  SEO_LOCALES,
  buildLocaleUrl,
  getCanonicalBaseUrl,
} from '@/lib/seo';

/**
 * Dynamic XML sitemap served at `/sitemap.xml`.
 *
 * - Always uses `getCanonicalBaseUrl()` (`https://www.zenova.rw` in prod).
 * - Excludes `/jobs` & job detail URLs whenever `jobsEnabled` is false so no
 *   `noindex` pages are ever submitted in the sitemap.
 * - Includes populated category URLs, `ACTIVE` listings, `OPEN` jobs (when
 *   enabled), and verified active storefronts (both Listings & Store Products).
 */
export const revalidate = 43200;

function alternatesFor(path: string, base: string) {
  return {
    languages: {
      ...Object.fromEntries(SEO_LOCALES.map((l) => [l, buildLocaleUrl(l, path)])),
      'x-default': path ? buildLocaleUrl(DEFAULT_CANONICAL_LOCALE, path) : base,
    },
  };
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const BASE = getCanonicalBaseUrl();
  const now = new Date();

  let jobsEnabled = false;
  try {
    const flags = await getFeatureFlags();
    jobsEnabled = flags.jobsEnabled;
  } catch {
    jobsEnabled = false;
  }

  const staticPaths = [
    '',
    '/marketplace',
    ...(jobsEnabled ? ['/jobs'] : []),
    '/about',
    '/how-it-works',
    '/privacy',
    '/terms',
    '/safety',
  ];

  const staticEntries: MetadataRoute.Sitemap = staticPaths.flatMap((path) =>
    SEO_LOCALES.map((locale) => ({
      url: buildLocaleUrl(locale, path),
      lastModified: now,
      changeFrequency: path === '' ? ('daily' as const) : ('weekly' as const),
      priority: path === '' ? 1.0 : 0.8,
      alternates: alternatesFor(path, BASE),
    }))
  );

  // Active populated categories (no empty/thin category pages)
  let categoryEntries: MetadataRoute.Sitemap = [];
  try {
    const categories = await prisma.category.findMany({
      where: {
        OR: [
          { listings: { some: { status: 'ACTIVE' } } },
          {
            storeProducts: {
              some: { isActive: true, visibility: { in: ['STORE_CATALOG', 'MARKETPLACE'] } },
            },
          },
        ],
      },
      select: { id: true },
      orderBy: { nameEn: 'asc' },
    });

    categoryEntries = categories.flatMap((cat) => {
      const catPath = `/marketplace?categoryId=${cat.id}`;
      return SEO_LOCALES.map((locale) => ({
        url: buildLocaleUrl(locale, catPath),
        lastModified: now,
        changeFrequency: 'daily' as const,
        priority: 0.75,
        alternates: alternatesFor(catPath, BASE),
      }));
    });
  } catch (err) {
    console.error('[sitemap] Failed to load categories:', err);
  }

  // Active public listings (NEVER REMOVED / DRAFT / SOLD)
  let listingEntries: MetadataRoute.Sitemap = [];
  try {
    const listings = await prisma.listing.findMany({
      where: { status: 'ACTIVE' },
      select: { id: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' },
      take: 40000,
    });

    listingEntries = listings.flatMap((listing) => {
      const p = `/marketplace/${listing.id}`;
      return SEO_LOCALES.map((locale) => ({
        url: buildLocaleUrl(locale, p),
        lastModified: listing.updatedAt,
        changeFrequency: 'weekly' as const,
        priority: 0.7,
        alternates: alternatesFor(p, BASE),
      }));
    });
  } catch (err) {
    console.error('[sitemap] Failed to load listings:', err);
  }

  // Open public jobs — strictly omitted when jobsEnabled is false
  let jobEntries: MetadataRoute.Sitemap = [];
  if (jobsEnabled) {
    try {
      const jobs = await prisma.job.findMany({
        where: { status: 'OPEN' },
        select: { id: true, updatedAt: true },
        orderBy: { updatedAt: 'desc' },
        take: 10000,
      });

      jobEntries = jobs.flatMap((job) => {
        const p = `/jobs/${job.id}`;
        return SEO_LOCALES.map((locale) => ({
          url: buildLocaleUrl(locale, p),
          lastModified: job.updatedAt,
          changeFrequency: 'weekly' as const,
          priority: 0.7,
          alternates: alternatesFor(p, BASE),
        }));
      });
    } catch (err) {
      console.error('[sitemap] Failed to load jobs:', err);
    }
  }

  // Verified active storefronts (Marketplace listings OR public Store catalog)
  let profileEntries: MetadataRoute.Sitemap = [];
  try {
    const sellers = await prisma.user.findMany({
      where: {
        accountStatus: 'ACTIVE',
        isVerified: true,
        OR: [
          { listings: { some: { status: 'ACTIVE' } } },
          {
            store: {
              isActive: true,
              products: {
                some: {
                  isActive: true,
                  visibility: { in: ['STORE_CATALOG', 'MARKETPLACE'] },
                },
              },
            },
          },
        ],
      },
      select: { id: true, updatedAt: true },
      orderBy: { updatedAt: 'desc' },
      take: 5000,
    });

    profileEntries = sellers.flatMap((seller) => {
      const p = `/profile/${seller.id}`;
      return SEO_LOCALES.map((locale) => ({
        url: buildLocaleUrl(locale, p),
        lastModified: seller.updatedAt,
        changeFrequency: 'weekly' as const,
        priority: 0.65,
        alternates: alternatesFor(p, BASE),
      }));
    });
  } catch (err) {
    console.error('[sitemap] Failed to load seller profiles:', err);
  }

  return [
    ...staticEntries,
    ...categoryEntries,
    ...listingEntries,
    ...jobEntries,
    ...profileEntries,
  ];
}
