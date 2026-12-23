'use client';

import { useState, useMemo, useEffect, useRef } from 'react';
import Image from 'next/image';
import { Search, Package, Tag, Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link } from '@/i18n/routing';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { BuyNowButton } from '@/components/orders/buy-now-button';
import { formatRWF, cn } from '@/lib/utils';

export type PublicStoreProductItem = {
  id: string;
  name: string;
  description: string | null;
  sellingPrice: number;
  photoUrls: string[];
  availableStock: number;
  hasVariants: boolean;
  visibility: 'PRIVATE' | 'STORE_CATALOG' | 'MARKETPLACE';
  listingId: string | null;
  category: { id: string; slug: string; name: string } | null;
  variants: Array<{
    id: string;
    name: string;
    sellingPrice: number | null;
    availableStock: number;
  }>;
};

export function PublicStoreCatalog({
  products: initialProducts,
  categories: initialCategories,
  locale,
  isOwner,
  storeName,
  storeTagline,
  ownerId,
  totalCount,
}: {
  products: PublicStoreProductItem[];
  categories?: Array<{ id: string; name: string }>;
  locale: string;
  isOwner: boolean;
  storeName?: string | null;
  storeTagline?: string | null;
  ownerId: string;
  totalCount?: number;
}) {
  const t = useTranslations('storeMgmt');
  const tm = useTranslations('marketplace');
  const initialTotal = totalCount ?? initialProducts.length;
  const [products, setProducts] = useState<PublicStoreProductItem[]>(initialProducts);
  const [total, setTotal] = useState<number>(initialTotal);
  const [page, setPage] = useState(1);
  const [loadingMore, setLoadingMore] = useState(false);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [categoryId, setCategoryId] = useState<string>('ALL');
  const hasInteractedRef = useRef(false);

  // Debounce typed search input so rapid keystrokes do not fire excessive queries
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(query.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [query]);

  // Server-side search & category filtering across the complete store catalogue
  useEffect(() => {
    const isDefault = debouncedQuery === '' && categoryId === 'ALL';
    if (isDefault) {
      if (hasInteractedRef.current) {
        setProducts(initialProducts);
        setTotal(initialTotal);
        setPage(1);
        setSearching(false);
      }
      return;
    }

    hasInteractedRef.current = true;
    const controller = new AbortController();
    setSearching(true);

    const sp = new URLSearchParams({
      page: '1',
      pageSize: '40',
      locale,
    });
    if (debouncedQuery) sp.set('q', debouncedQuery);
    if (categoryId !== 'ALL') sp.set('categoryId', categoryId);

    fetch(`/api/store/public/${ownerId}?${sp.toString()}`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) return;
        const json = await res.json();
        if (controller.signal.aborted) return;
        const incoming = (json?.products ?? json?.data?.products ?? []) as PublicStoreProductItem[];
        const metaTotal = json?.meta?.total ?? json?.data?.meta?.total;
        setProducts(incoming);
        setPage(1);
        setTotal(typeof metaTotal === 'number' ? metaTotal : incoming.length);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      })
      .finally(() => {
        if (!controller.signal.aborted) setSearching(false);
      });

    return () => controller.abort();
  }, [debouncedQuery, categoryId, ownerId, locale, initialProducts, initialTotal]);

  async function loadMore() {
    if (loadingMore) return;
    setLoadingMore(true);
    try {
      const nextPage = page + 1;
      const sp = new URLSearchParams({
        page: String(nextPage),
        pageSize: '40',
        locale,
      });
      if (debouncedQuery) sp.set('q', debouncedQuery);
      if (categoryId !== 'ALL') sp.set('categoryId', categoryId);

      const res = await fetch(`/api/store/public/${ownerId}?${sp.toString()}`);
      if (res.ok) {
        const json = await res.json();
        const incoming = (json?.products ?? json?.data?.products ?? []) as PublicStoreProductItem[];
        const metaTotal = json?.meta?.total ?? json?.data?.meta?.total;
        setProducts((prev) => {
          const seen = new Set(prev.map((x) => x.id));
          return [...prev, ...incoming.filter((x) => !seen.has(x.id))];
        });
        setPage(nextPage);
        if (typeof metaTotal === 'number') {
          setTotal(metaTotal);
        }
      }
    } finally {
      setLoadingMore(false);
    }
  }

  const categories = useMemo(() => {
    if (initialCategories && initialCategories.length > 0) return initialCategories;
    const map = new Map<string, string>();
    for (const p of initialProducts) {
      if (p.category) map.set(p.category.id, p.category.name);
    }
    return [...map.entries()].map(([id, name]) => ({ id, name }));
  }, [initialCategories, initialProducts]);

  if (initialProducts.length === 0) return null;

  return (
    <div className="space-y-4">
      {storeName && (
        <div className="rounded-xl border border-border bg-secondary/30 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-semibold text-foreground">{storeName}</p>
              {storeTagline && <p className="text-xs text-muted-foreground">{storeTagline}</p>}
            </div>
            <span className="text-xs text-muted-foreground">
              {t('publicCatalogCount', { count: total })}
            </span>
          </div>
        </div>
      )}

      {/* Search & Category filters */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('searchCatalogPlaceholder')}
            className="pl-9 pr-8"
          />
          {searching && (
            <Loader2 className="absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />
          )}
        </div>

        {categories.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setCategoryId('ALL')}
              className={cn(
                'rounded-full px-3 py-1 text-xs font-medium transition-colors',
                categoryId === 'ALL'
                  ? 'bg-primary text-primary-foreground'
                  : 'border border-border bg-card text-muted-foreground hover:bg-secondary'
              )}
            >
              {t('filterAllCategories')}
            </button>
            {categories.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCategoryId(c.id)}
                className={cn(
                  'rounded-full px-3 py-1 text-xs font-medium transition-colors',
                  categoryId === c.id
                    ? 'bg-primary text-primary-foreground'
                    : 'border border-border bg-card text-muted-foreground hover:bg-secondary'
                )}
              >
                {c.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {products.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          {searching ? <Loader2 className="mx-auto h-5 w-5 animate-spin" /> : t('noCatalogMatch')}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {products.map((item) => {
            const photo = item.photoUrls[0];
            const outOfStock = item.availableStock <= 0;

            return (
              <div
                key={item.id}
                className="flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-sm"
              >
                <div className="relative aspect-square bg-secondary/50">
                  {photo ? (
                    <Image
                      src={photo}
                      alt={item.name}
                      fill
                      sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
                      className={cn(
                        'object-cover',
                        outOfStock && 'opacity-60 grayscale'
                      )}
                    />
                  ) : (
                    <div
                      className={cn(
                        'flex h-full w-full flex-col items-center justify-center gap-1.5 p-3 text-center text-muted-foreground',
                        outOfStock && 'opacity-60'
                      )}
                    >
                      <Package className="h-8 w-8 opacity-50" />
                      <span className="text-[11px] font-medium">
                        {item.category ? item.category.name : t('noPhotoLabel')}
                      </span>
                    </div>
                  )}
                  {outOfStock ? (
                    <Badge
                      variant="secondary"
                      className="absolute left-2 top-2 bg-destructive/90 text-destructive-foreground"
                    >
                      {tm('outOfStock')}
                    </Badge>
                  ) : item.availableStock <= 5 ? (
                    <Badge variant="secondary" className="absolute left-2 top-2 bg-card/90 text-foreground">
                      {tm('stockLow', { count: item.availableStock })}
                    </Badge>
                  ) : null}
                  {photo && item.category && (
                    <span className="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded bg-card/90 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                      <Tag className="h-2.5 w-2.5" /> {item.category.name}
                    </span>
                  )}
                </div>

                <div className="flex flex-1 flex-col gap-1.5 p-3">
                  <p className="text-base font-bold text-primary">
                    {formatRWF(item.sellingPrice, locale)}
                  </p>
                  {item.listingId ? (
                    <Link
                      href={`/marketplace/${item.listingId}`}
                      className="line-clamp-2 text-sm font-medium leading-snug text-foreground hover:text-primary"
                    >
                      {item.name}
                    </Link>
                  ) : (
                    <h3 className="line-clamp-2 text-sm font-medium leading-snug text-foreground">
                      {item.name}
                    </h3>
                  )}

                  {item.hasVariants && item.variants.length > 0 && (
                    <p className="text-[11px] text-muted-foreground">
                      {item.variants.length} {t('optionsLabel')}
                    </p>
                  )}

                  <div className="mt-auto pt-2">
                    {outOfStock ? (
                      <span className="inline-flex w-full items-center justify-center rounded-lg border border-border bg-secondary/60 px-2.5 py-1.5 text-xs font-medium text-muted-foreground">
                        <Package className="mr-1 h-3.5 w-3.5" /> {tm('outOfStock')}
                      </span>
                    ) : isOwner ? (
                      <Link
                        href="/dashboard/store/products"
                        className="inline-flex w-full items-center justify-center rounded-lg border border-border px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-secondary"
                      >
                        {t('manageStock')}
                      </Link>
                    ) : (
                      <BuyNowButton
                        storeProductId={item.id}
                        listingId={item.listingId ?? undefined}
                        price={item.sellingPrice}
                        maxQuantity={item.availableStock}
                        variants={item.hasVariants ? item.variants : undefined}
                        compact
                        label={t('orderItem')}
                        locale={locale}
                      />
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {products.length < total && (
        <div className="flex justify-center pt-2">
          <Button type="button" variant="outline" size="sm" onClick={loadMore} disabled={loadingMore}>
            {loadingMore && <Loader2 className="h-4 w-4 animate-spin" />}
            {t('loadMoreProducts', { remaining: total - products.length })}
          </Button>
        </div>
      )}
    </div>
  );
}
