import createNextIntlPlugin from 'next-intl/plugin';

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  images: {
    // Listing photos, avatars, ID docs are served from local /uploads in dev.
    // In production they come from the configured object store (STORAGE_DRIVER):
    // Vercel Blob (*.public.blob.vercel-storage.com) or S3/R2.
    formats: ['image/avif', 'image/webp'],
    remotePatterns: [
      { protocol: 'https', hostname: '**.public.blob.vercel-storage.com' },
      { protocol: 'https', hostname: '**.r2.cloudflarestorage.com' },
      { protocol: 'https', hostname: 'images.unsplash.com' },
      // Deterministic placeholder photos used by the dev seed script.
      { protocol: 'https', hostname: 'picsum.photos' },
      // "Add photo by URL" may reference the source image directly when object
      // storage isn't configured yet (see saveFileFromUrl), so allow any https
      // host. next/image still only serves valid images and caps their size.
      { protocol: 'https', hostname: '**' },
    ],
  },
  async redirects() {
    // The old single-page "new listing" form is retired in favour of the guided
    // wizard at /dashboard/sell (the one flow used everywhere else). Forward any
    // old link/bookmark there with a clean server-side redirect, per locale.
    return [
      {
        source: '/:locale/marketplace/new',
        destination: '/:locale/dashboard/sell',
        permanent: false,
      },
    ];
  },
  async rewrites() {
    const key = process.env.INDEXNOW_KEY?.trim();
    if (!key) return [];
    return [
      {
        source: `/${key}.txt`,
        destination: '/api/indexnow-key',
      },
    ];
  },
  async headers() {
    // Enterprise security headers (Section 10). HSTS enforces HTTPS browser-side.
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-XSS-Protection', value: '1; mode=block' },
          { key: 'X-DNS-Prefetch-Control', value: 'on' },
          {
            key: 'Strict-Transport-Security',
            value: 'max-age=63072000; includeSubDomains; preload',
          },
          {
            key: 'Permissions-Policy',
            value: 'camera=(self), microphone=(), geolocation=(self)',
          },
        ],
      },
      {
        source:
          '/:locale(en|rw|fr)/(login|register|get-started|magic-link|dashboard|dashboard/:path*|admin|admin/:path*|employer|employer/:path*|messages|messages/:path*|orders|orders/:path*|wallet|saved|alerts|referrals|verify|cv|post|notifications|welcome|support|support/:path*|profile|profile/settings|profile/applications)',
        headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }],
      },
      {
        source: '/:locale(en|rw|fr)/(marketplace|jobs)/:id/(edit|applicants)',
        headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }],
      },
      {
        source: '/api/:path*',
        headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }],
      },
    ];
  },
};

export default withNextIntl(nextConfig);
