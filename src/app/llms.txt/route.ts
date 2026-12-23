import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getFeatureFlags } from '@/lib/feature-flags';
import { getCanonicalBaseUrl } from '@/lib/seo';

export const revalidate = 3600;

/**
 * `/llms.txt` — concise, factual overview of Zenova Rwanda for AI search &
 * retrieval assistants (ChatGPT Search, Perplexity, Gemini, Claude, Copilot).
 */
export async function GET() {
  const baseUrl = getCanonicalBaseUrl();

  let jobsEnabled = false;
  let productCategories: string[] = [];
  let serviceCategories: string[] = [];

  try {
    const [flags, categories] = await Promise.all([
      getFeatureFlags(),
      prisma.category.findMany({
        select: { nameEn: true, kind: true },
        orderBy: { nameEn: 'asc' },
      }),
    ]);
    jobsEnabled = flags.jobsEnabled;
    productCategories = categories.filter((c) => c.kind === 'PRODUCT').map((c) => c.nameEn);
    serviceCategories = categories.filter((c) => c.kind === 'SERVICE').map((c) => c.nameEn);
  } catch {
    // Graceful static fallback during offline builds
  }

  const lines = [
    '# Zenova Rwanda',
    '',
    '> Rwanda\'s trust-first online marketplace connecting buyers, sellers, verified shops, and service providers across Kigali and all 30 districts of Rwanda.',
    '',
    `- **Canonical Website:** ${baseUrl}`,
    '- **Primary Languages:** Kinyarwanda (`/rw`), English (`/en`), French (`/fr`)',
    '- **Currency:** Rwandan Francs (RWF)',
    '- **Geographic Coverage:** Kigali (Gasabo, Kicukiro, Nyarugenge) and all provinces/districts of Rwanda (Musanze, Rubavu, Huye, Rwamagana, Muhanga, Rusizi, etc.)',
    '- **Payments & Trust:** Peer-to-peer Mobile Money (MTN MoMo and Airtel Money), escrow options, optional National ID verification badges, seller ratings, and Rwanda Data Protection Law No. 058/2021 compliance.',
    '',
    '## Key Public Entry Points',
    `- [Homepage (English)](${baseUrl}/en)`,
    `- [Homepage (Kinyarwanda)](${baseUrl}/rw)`,
    `- [Homepage (French)](${baseUrl}/fr)`,
    `- [Browse Marketplace](${baseUrl}/en/marketplace)`,
    `- [About Zenova Rwanda](${baseUrl}/en/about)`,
    `- [How Zenova Works](${baseUrl}/en/how-it-works)`,
    `- [Trust & Safety](${baseUrl}/en/safety)`,
    ...(jobsEnabled ? [`- [Jobs & Gigs in Rwanda](${baseUrl}/en/jobs)`] : []),
    `- [XML Sitemap](${baseUrl}/sitemap.xml)`,
    '',
    '## Marketplace Scope',
    productCategories.length > 0
      ? `- **Product Categories:** ${productCategories.join(', ')}`
      : '- **Products:** Electronics, Smartphones, Vehicles, Fashion, Home & Furniture, Agriculture, Real Estate, and verified local shop catalogues.',
    serviceCategories.length > 0
      ? `- **Service Categories:** ${serviceCategories.join(', ')}`
      : '- **Services:** Artisans, Technicians, Repairs, Rentals, Beauty, Transport, and Professional Services.',
    '- **Seller Storefronts:** Verified Rwandan sellers and shops maintain public catalogues (`/en/profile/<sellerId>`) powered by live Store Management inventory.',
    '',
    '## Crawling Boundaries',
    '- Public marketplace listings, verified shop storefronts, and informational pages are open for search indexing and factual citation.',
    '- User accounts, seller dashboards, POS ledgers, private messages, orders, admin areas, and `/api/` endpoints are private and disallowed.',
  ];

  return new NextResponse(lines.join('\n') + '\n', {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=3600, s-maxage=3600',
    },
  });
}
