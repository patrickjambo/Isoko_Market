import type { MetadataRoute } from 'next';
import { getCanonicalBaseUrl } from '@/lib/seo';

const PUBLIC_ALLOW = [
  '/',
  '/en/',
  '/rw/',
  '/fr/',
  '/en/marketplace',
  '/rw/marketplace',
  '/fr/marketplace',
  '/en/marketplace/*',
  '/rw/marketplace/*',
  '/fr/marketplace/*',
  '/en/jobs',
  '/rw/jobs',
  '/fr/jobs',
  '/en/jobs/*',
  '/rw/jobs/*',
  '/fr/jobs/*',
  '/en/profile/*',
  '/rw/profile/*',
  '/fr/profile/*',
  '/en/about',
  '/rw/about',
  '/fr/about',
  '/en/how-it-works',
  '/rw/how-it-works',
  '/fr/how-it-works',
  '/en/privacy',
  '/rw/privacy',
  '/fr/privacy',
  '/en/terms',
  '/rw/terms',
  '/fr/terms',
  '/en/safety',
  '/rw/safety',
  '/fr/safety',
  '/en/delete-account',
  '/rw/delete-account',
  '/fr/delete-account',
  '/llms.txt',
  '/uploads/public/',
  '/_next/image',
  '/_next/static/',
];

const PRIVATE_DISALLOW = [
  '/*/login',
  '/*/register',
  '/*/get-started',
  '/*/magic-link',
  '/*/welcome',
  '/*/dashboard',
  '/*/dashboard/*',
  '/*/profile',
  '/*/profile/settings',
  '/*/profile/applications',
  '/*/messages',
  '/*/messages/*',
  '/*/notifications',
  '/*/orders',
  '/*/orders/*',
  '/*/wallet',
  '/*/saved',
  '/*/alerts',
  '/*/referrals',
  '/*/verify',
  '/*/cv',
  '/*/post',
  '/*/support',
  '/*/support/*',
  '/*/employer',
  '/*/employer/*',
  '/*/jobs/*/edit',
  '/*/jobs/*/applicants',
  '/*/marketplace/*/edit',
  '/*/admin',
  '/*/admin/*',
  '/api/',
  '/uploads/private/',
];

/**
 * Crawler guidance (`robots.txt`):
 * - `bingbot` inherits `*` so it receives full public Allow + full private Disallow.
 * - Search crawlers (`OAI-SearchBot`, `ChatGPT-User`, `PerplexityBot`, `Claude-SearchBot`)
 *   and general AI crawlers are separated cleanly with identical private-route exclusions.
 */
export default function robots(): MetadataRoute.Robots {
  const baseUrl = getCanonicalBaseUrl();

  return {
    rules: [
      {
        userAgent: '*',
        allow: PUBLIC_ALLOW,
        disallow: PRIVATE_DISALLOW,
      },
      {
        userAgent: 'Googlebot-Image',
        allow: [
          '/uploads/public/',
          '/_next/image',
          '/icon*',
          '/og-*',
          '/*.jpg',
          '/*.jpeg',
          '/*.png',
          '/*.webp',
          '/*.avif',
          '/*.svg',
        ],
        disallow: PRIVATE_DISALLOW,
      },
      {
        // AI search & live retrieval bots (ChatGPT Search, Perplexity, Claude Search)
        userAgent: ['OAI-SearchBot', 'ChatGPT-User', 'PerplexityBot', 'Claude-SearchBot'],
        allow: PUBLIC_ALLOW,
        disallow: PRIVATE_DISALLOW,
      },
      {
        // AI model & ecosystem crawlers (Google Gemini/Vertex, OpenAI, Anthropic, Apple)
        userAgent: [
          'GPTBot',
          'Google-Extended',
          'ClaudeBot',
          'anthropic-ai',
          'Claude-Web',
          'CCBot',
          'cohere-ai',
          'Applebot',
        ],
        allow: PUBLIC_ALLOW,
        disallow: PRIVATE_DISALLOW,
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
    host: baseUrl,
  };
}
