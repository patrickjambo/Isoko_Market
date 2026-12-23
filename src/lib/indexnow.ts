import 'server-only';
import { revalidatePath } from 'next/cache';
import { env } from './env';
import { background } from './background';
import { SEO_LOCALES, buildLocaleUrl, getCanonicalBaseUrl } from './seo';

const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';

/**
 * Notify Bing / Yandex / IndexNow-participating search engines about public
 * URL additions, updates, or removals when `INDEXNOW_KEY` is configured on an
 * HTTPS production host. Runs in the background so user requests never block.
 */
export function pingIndexNow(urls: string[]): void {
  const key = env.INDEXNOW_KEY.trim();
  const baseUrl = getCanonicalBaseUrl();
  if (!key || !baseUrl.startsWith('https://')) return;

  const uniqueUrls = Array.from(
    new Set(urls.filter((u) => u.startsWith(baseUrl)))
  ).slice(0, 100);
  if (uniqueUrls.length === 0) return;

  const host = new URL(baseUrl).host;
  const keyLocation = `${baseUrl}/${key}.txt`;

  background(async () => {
    try {
      await fetch(INDEXNOW_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ host, key, keyLocation, urlList: uniqueUrls }),
        signal: AbortSignal.timeout(4000),
      });
    } catch {
      // Best-effort discovery ping — never break mutations on upstream timeout
    }
  });
}

/**
 * Revalidate `/sitemap.xml` safely and fan out locale URLs to IndexNow for
 * any created, updated, or removed public listing, job, or storefront path.
 */
export function notifyPublicDiscovery(paths: string[]): void {
  try {
    revalidatePath('/sitemap.xml');
  } catch {
    // Safe no-op outside a Next.js request context (e.g. direct service tests)
  }

  const urls = paths.flatMap((path) =>
    SEO_LOCALES.map((locale) => buildLocaleUrl(locale, path))
  );
  pingIndexNow(urls);
}
