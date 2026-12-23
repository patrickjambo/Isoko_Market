import { describe, it, expect, beforeAll, vi } from 'vitest';

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    cache: <T extends (...args: never[]) => unknown>(fn: T) => fn,
  };
});

vi.mock('next/cache', () => ({
  unstable_cache: <T extends (...args: never[]) => unknown>(fn: T) => fn,
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
  redirect: vi.fn(),
  useRouter: vi.fn(),
  usePathname: vi.fn(() => '/'),
  useSearchParams: vi.fn(() => new URLSearchParams()),
}));

vi.mock('next-intl/server', () => ({
  getTranslations: vi.fn(async () => (k: string) => k),
  setRequestLocale: vi.fn(),
  getLocale: vi.fn(async () => 'en'),
}));

vi.mock('@/i18n/routing', () => ({
  routing: { locales: ['rw', 'en', 'fr'], defaultLocale: 'rw', localePrefix: 'always' },
  Link: 'a',
  redirect: vi.fn(),
  usePathname: vi.fn(() => '/'),
  useRouter: vi.fn(),
  getPathname: vi.fn(),
}));

const BASE_PROD_URL = 'https://www.zenova.rw';

describe('SEO, Crawler & AI Discoverability', () => {
  beforeAll(() => {
    process.env.DATABASE_URL = 'postgresql://isoko:pass@localhost:5544/isoko';
    process.env.AUTH_SECRET = 'dev-only-secret-change-me-in-production-0123456789abcdef';
  });

  it('normalizes apex zenova.rw to www.zenova.rw, builds locale-specific canonicals, and prevents duplicate title suffixes', async () => {
    vi.resetModules();
    process.env.NEXT_PUBLIC_APP_URL = 'https://zenova.rw/';
    const seo = await import('@/lib/seo');

    expect(seo.getCanonicalBaseUrl()).toBe(BASE_PROD_URL);
    expect(seo.normalizeCanonicalOrigin('http://localhost:3000/')).toBe('http://localhost:3000');

    const rwAlt = seo.buildLocaleAlternates('rw', '/marketplace');
    expect(rwAlt.canonical).toBe(`${BASE_PROD_URL}/rw/marketplace`);
    expect(rwAlt.languages?.rw).toBe(`${BASE_PROD_URL}/rw/marketplace`);
    expect(rwAlt.languages?.en).toBe(`${BASE_PROD_URL}/en/marketplace`);
    expect(rwAlt.languages?.fr).toBe(`${BASE_PROD_URL}/fr/marketplace`);
    expect(rwAlt.languages?.['x-default']).toBe(`${BASE_PROD_URL}/rw/marketplace`);

    const frAlt = seo.buildLocaleAlternates('fr', '/about');
    expect(frAlt.canonical).toBe(`${BASE_PROD_URL}/fr/about`);

    expect(seo.cleanPageTitle('Laptop HP | Zenova Rwanda')).toBe('Laptop HP');
    expect(seo.socialTitle('Laptop HP')).toBe('Laptop HP | Zenova Rwanda');
  });

  it('configures robots.ts cleanly for search engines, bingbot, OAI-SearchBot, ChatGPT-User & private exclusions', async () => {
    vi.resetModules();
    process.env.NEXT_PUBLIC_APP_URL = 'https://zenova.rw';
    const { default: robots } = await import('@/app/robots');
    const out = robots();

    expect(out.host).toBe(BASE_PROD_URL);
    expect(out.sitemap).toBe(`${BASE_PROD_URL}/sitemap.xml`);

    const rules = Array.isArray(out.rules) ? out.rules : [out.rules];
    const wildcard = rules.find((r) => r.userAgent === '*');
    expect(wildcard).toBeDefined();
    expect(wildcard?.allow).toContain('/llms.txt');
    expect(wildcard?.disallow).toContain('/*/login');
    expect(wildcard?.disallow).toContain('/*/dashboard/*');
    expect(wildcard?.disallow).toContain('/*/verify');
    expect(wildcard?.disallow).toContain('/uploads/private/');

    // bingbot must NOT have an image-only override that drops private disallows
    const bingOverride = rules.find((r) =>
      Array.isArray(r.userAgent) ? r.userAgent.includes('bingbot') : r.userAgent === 'bingbot'
    );
    expect(bingOverride).toBeUndefined();

    // Dedicated AI search group includes OAI-SearchBot & ChatGPT-User with full private disallows
    const aiSearchRule = rules.find(
      (r) => Array.isArray(r.userAgent) && r.userAgent.includes('OAI-SearchBot')
    );
    expect(aiSearchRule).toBeDefined();
    expect(aiSearchRule?.userAgent).toContain('ChatGPT-User');
    expect(aiSearchRule?.userAgent).toContain('PerplexityBot');
    expect(aiSearchRule?.disallow).toContain('/*/login');
    expect(aiSearchRule?.disallow).toContain('/*/messages/*');
    expect(aiSearchRule?.disallow).toContain('/*/cv');
  });

  it('generates llms.txt accurately without exposing private data', async () => {
    vi.resetModules();
    process.env.NEXT_PUBLIC_APP_URL = 'https://www.zenova.rw';
    const { GET } = await import('@/app/llms.txt/route');
    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toContain('# Zenova Rwanda');
    expect(body).toContain('https://www.zenova.rw');
    expect(body).toContain('/en/marketplace');
    expect(body).toContain('https://www.zenova.rw/sitemap.xml');
    expect(body).not.toContain('costPrice');
  });

  it('gates sitemap job URLs on feature flags and includes active listings, categories & verified Store storefronts', async () => {
    vi.resetModules();
    process.env.NEXT_PUBLIC_APP_URL = 'https://zenova.rw';
    const { prisma } = await import('@/lib/prisma');
    const { getOrCreateSellerStore } = await import('@/lib/store/service');
    const stamp = `seo_${Date.now()}`;

    const cat =
      (await prisma.category.findFirst({ where: { kind: 'PRODUCT' }, select: { id: true } })) ??
      (await prisma.category.create({
        data: { slug: `${stamp}_cat`, nameEn: 'SEO Gadgets', nameRw: 'Ibikoresho', nameFr: 'Gadgets', kind: 'PRODUCT' },
      }));

    const verifiedStoreOwner = await prisma.user.create({
      data: {
        fullName: 'SEO Storefront Seller',
        businessName: 'Kigali SEO Depot',
        email: `${stamp}_seller@zenova.test`,
        passwordHash: 'hash',
        role: 'SELLER',
        isVerified: true,
        verificationStatus: 'VERIFIED',
      },
    });
    const unverifiedBuyer = await prisma.user.create({
      data: {
        fullName: 'Private Buyer SEO',
        email: `${stamp}_buyer@zenova.test`,
        passwordHash: 'hash',
        role: 'BUYER',
        isVerified: false,
      },
    });

    const store = await getOrCreateSellerStore(verifiedStoreOwner);
    await prisma.storeProduct.create({
      data: {
        storeId: store.id,
        branchId: store.defaultBranch.id,
        categoryId: cat.id,
        name: 'SEO Store Product',
        sellingPrice: 12000_00,
        physicalStock: 3,
        visibility: 'STORE_CATALOG',
      },
    });

    const activeListing = await prisma.listing.create({
      data: {
        sellerId: verifiedStoreOwner.id,
        categoryId: cat.id,
        kind: 'PRODUCT',
        title: 'SEO Active Camera',
        description: '4K mirrorless',
        price: 150000_00,
        location: 'Kigali',
        status: 'ACTIVE',
      },
    });
    const removedListing = await prisma.listing.create({
      data: {
        sellerId: verifiedStoreOwner.id,
        categoryId: cat.id,
        kind: 'PRODUCT',
        title: 'SEO Removed Item',
        description: 'Hidden',
        price: 50000_00,
        location: 'Kigali',
        status: 'REMOVED',
      },
    });
    const openJob = await prisma.job.create({
      data: {
        employerId: verifiedStoreOwner.id,
        title: 'SEO Open Role',
        description: 'Full time',
        type: 'JOB',
        location: 'Kigali',
        status: 'OPEN',
        skills: [],
      },
    });

    const settings = await prisma.platformSettings.findUnique({ where: { id: 'singleton' } });
    const origJobsEnabled = settings?.jobsEnabled ?? false;

    try {
      // 1. jobsEnabled = false -> no /jobs or job IDs in sitemap
      await prisma.platformSettings.upsert({
        where: { id: 'singleton' },
        create: { id: 'singleton', jobsEnabled: false },
        update: { jobsEnabled: false },
      });

      const { default: sitemap } = await import('@/app/sitemap');
      const disabledEntries = await sitemap();
      const disabledUrls = disabledEntries.map((e) => e.url);

      expect(disabledUrls.every((u) => u.startsWith(BASE_PROD_URL))).toBe(true);
      expect(disabledUrls.some((u) => u.includes(`/marketplace/${activeListing.id}`))).toBe(true);
      expect(disabledUrls.some((u) => u.includes(`/marketplace/${removedListing.id}`))).toBe(false);
      expect(disabledUrls.some((u) => u.includes(`/marketplace?categoryId=${cat.id}`))).toBe(true);
      expect(disabledUrls.some((u) => u.includes(`/profile/${verifiedStoreOwner.id}`))).toBe(true);
      expect(disabledUrls.some((u) => u.includes(`/profile/${unverifiedBuyer.id}`))).toBe(false);
      expect(disabledUrls.some((u) => u.endsWith('/jobs') || u.includes(`/jobs/${openJob.id}`))).toBe(false);

      // 2. profile/[id] metadata returns noindex for unverified buyer and indexable canonical for verified seller
      const { generateMetadata: profileMeta } = await import('@/app/[locale]/(app)/profile/[id]/page');
      const buyerMeta = await profileMeta({ params: { locale: 'rw', id: unverifiedBuyer.id } });
      expect(buyerMeta.robots).toEqual({ index: false, follow: false });

      const sellerMeta = await profileMeta({ params: { locale: 'rw', id: verifiedStoreOwner.id } });
      expect(sellerMeta.robots).toBeUndefined();
      expect(sellerMeta.alternates?.canonical).toBe(`${BASE_PROD_URL}/rw/profile/${verifiedStoreOwner.id}`);
      expect(String(sellerMeta.title)).not.toContain('Zenova Rwanda');

      // 3. Disabled job pages emit robots: noindex in metadata
      const { generateMetadata: jobsMeta } = await import('@/app/[locale]/(app)/jobs/page');
      const disabledJobsMeta = await jobsMeta({ params: { locale: 'en' } });
      expect(disabledJobsMeta.robots).toEqual({ index: false, follow: false });

      const { generateMetadata: jobDetailMeta } = await import('@/app/[locale]/(app)/jobs/[id]/page');
      const disabledJobDetailMeta = await jobDetailMeta({ params: { locale: 'en', id: openJob.id } });
      expect(disabledJobDetailMeta.robots).toEqual({ index: false, follow: false });
    } finally {
      await prisma.platformSettings.update({
        where: { id: 'singleton' },
        data: { jobsEnabled: origJobsEnabled },
      });
      await prisma.job.deleteMany({ where: { id: openJob.id } });
      await prisma.listing.deleteMany({ where: { sellerId: verifiedStoreOwner.id } });
      await prisma.user.deleteMany({ where: { id: { in: [verifiedStoreOwner.id, unverifiedBuyer.id] } } });
    }
  });

  it('serves IndexNow key route safely and handles non-blocking IndexNow pings', async () => {
    vi.resetModules();
    process.env.NEXT_PUBLIC_APP_URL = 'https://www.zenova.rw';
    process.env.INDEXNOW_KEY = '';
    const { GET: getKeyUnset } = await import('@/app/api/indexnow-key/route');
    expect(getKeyUnset().status).toBe(404);

    vi.resetModules();
    process.env.INDEXNOW_KEY = 'zenova-indexnow-test-key';
    const { GET: getKeySet } = await import('@/app/api/indexnow-key/route');
    const res = getKeySet();
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('zenova-indexnow-test-key');

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('', { status: 200 }));
    const { pingIndexNow } = await import('@/lib/indexnow');
    pingIndexNow(['https://www.zenova.rw/en/marketplace/abc', 'https://other.example/x']);
    await new Promise((r) => setTimeout(r, 20));
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [endpoint, init] = fetchSpy.mock.calls[0]!;
    expect(endpoint).toBe('https://api.indexnow.org/indexnow');
    const payload = JSON.parse(String(init?.body));
    expect(payload.host).toBe('www.zenova.rw');
    expect(payload.key).toBe('zenova-indexnow-test-key');
    expect(payload.keyLocation).toBe('https://www.zenova.rw/zenova-indexnow-test-key.txt');
    expect(payload.urlList).toEqual(['https://www.zenova.rw/en/marketplace/abc']);
    fetchSpy.mockRestore();
  });
});
