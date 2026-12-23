import type { Metadata } from 'next';
import { env } from './env';

export const SEO_LOCALES = ['en', 'rw', 'fr'] as const;
export type SeoLocale = (typeof SEO_LOCALES)[number];
export const DEFAULT_CANONICAL_LOCALE: SeoLocale = 'rw';

/**
 * Normalize the public canonical origin.
 * In production, `zenova.rw` permanently 308-redirects to `www.zenova.rw`,
 * so any bare `zenova.rw` value is normalized to `https://www.zenova.rw`
 * while preserving `http://localhost:...` or custom staging domains.
 */
export function normalizeCanonicalOrigin(rawUrl: string): string {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  if (trimmed === 'https://zenova.rw' || trimmed === 'http://zenova.rw') {
    return 'https://www.zenova.rw';
  }
  return trimmed;
}

export function getCanonicalBaseUrl(): string {
  return normalizeCanonicalOrigin(env.NEXT_PUBLIC_APP_URL);
}

function normalizePath(path = ''): string {
  if (!path || path === '/') return '';
  return path.startsWith('/') ? path : `/${path}`;
}

export function buildLocaleUrl(locale: string, path = ''): string {
  const safeLocale = SEO_LOCALES.includes(locale as SeoLocale) ? locale : 'en';
  return `${getCanonicalBaseUrl()}/${safeLocale}${normalizePath(path)}`;
}

/**
 * Locale-accurate canonical + hreflang alternates (`rw`, `en`, `fr`, `x-default`).
 * Ensures `/rw/...`, `/en/...`, and `/fr/...` each self-canonicalize rather
 * than collapsing every language onto `/en/...`.
 */
export function buildLocaleAlternates(
  locale: string,
  path = '',
  canonicalOverride?: string
): NonNullable<Metadata['alternates']> {
  const cleanPath = normalizePath(path);
  return {
    canonical: canonicalOverride ?? buildLocaleUrl(locale, cleanPath),
    languages: {
      en: buildLocaleUrl('en', cleanPath),
      rw: buildLocaleUrl('rw', cleanPath),
      fr: buildLocaleUrl('fr', cleanPath),
      'x-default': cleanPath
        ? buildLocaleUrl(DEFAULT_CANONICAL_LOCALE, cleanPath)
        : getCanonicalBaseUrl(),
    },
  };
}

/**
 * Strip duplicate trailing brand suffixes when the root layout template
 * (`%s | Zenova Rwanda`) already appends ` | Zenova Rwanda`.
 */
export function cleanPageTitle(title: string): string {
  return title.replace(/\s*\|\s*Zenova Rwanda\s*$/i, '').trim();
}

export function socialTitle(title: string): string {
  const base = cleanPageTitle(title);
  return base.toLowerCase().includes('zenova') ? base : `${base} | Zenova Rwanda`;
}

export const NOINDEX_ROBOTS: NonNullable<Metadata['robots']> = {
  index: false,
  follow: false,
};
