import Image from 'next/image';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Package, Plus, ImageOff, Eye, MessageCircle, Wrench, Store, ArrowRight } from 'lucide-react';
import type { ListingStatus } from '@prisma/client';
import { Link } from '@/i18n/routing';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/shared/empty-state';
import { PageHeader } from '@/components/shared/page-header';
import { SellerListingActions } from '@/components/seller/seller-listing-actions';
import { requireWorkspace } from '@/lib/workspace-guard';
import { prisma } from '@/lib/prisma';
import { formatRWF } from '@/lib/utils';
import { isDiscountActive } from '@/lib/discount';

export const dynamic = 'force-dynamic';

const statusVariant: Record<string, 'success' | 'secondary' | 'muted' | 'destructive' | 'accent'> = {
  ACTIVE: 'success',
  SOLD: 'secondary',
  PAUSED: 'muted',
  DRAFT: 'accent',
  REMOVED: 'destructive',
};

export default async function MyListingsPage({ params }: { params: { locale: string } }) {
  setRequestLocale(params.locale);
  const t = await getTranslations('seller');
  const ts = await getTranslations('storeMgmt');
  const tm = await getTranslations('marketplace');

  const user = await requireWorkspace('seller', params.locale);
  const [listings, storeOnlyProducts, storeOnlyTotal] = await Promise.all([
    prisma.listing.findMany({
      where: { sellerId: user.id, status: { not: 'REMOVED' } },
      orderBy: { createdAt: 'desc' },
      include: {
        images: { take: 1, orderBy: { position: 'asc' }, select: { url: true } },
        _count: { select: { conversations: true, favorites: true } },
        storeProduct: { select: { id: true, physicalStock: true, reservedStock: true, isActive: true } },
      },
    }),
    prisma.storeProduct.findMany({
      where: { store: { ownerId: user.id }, isActive: true, listingId: null },
      orderBy: { updatedAt: 'desc' },
      take: 24,
      select: {
        id: true,
        name: true,
        sellingPrice: true,
        physicalStock: true,
        reservedStock: true,
        visibility: true,
        photoUrls: true,
      },
    }),
    prisma.storeProduct.count({
      where: { store: { ownerId: user.id }, isActive: true, listingId: null },
    }),
  ]);
  const totalProductsCount = listings.length + storeOnlyTotal;

  return (
    <div className="space-y-4">
      <PageHeader
        icon={Package}
        title={`${t('myListings')}${totalProductsCount > 0 ? ` (${totalProductsCount})` : ''}`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="accent" size="sm">
              <Link href="/dashboard/sell">
                <Plus className="h-4 w-4" />{' '}
                {totalProductsCount > 0 ? t('addAnotherProduct') : t('sell')}
              </Link>
            </Button>
            {totalProductsCount > 0 && (
              <Button asChild variant="outline" size="sm">
                <Link href="/dashboard/sell?kind=service">
                  <Wrench className="h-4 w-4" /> {t('addService')}
                </Link>
              </Button>
            )}
          </div>
        }
      />

      {listings.length === 0 && storeOnlyProducts.length === 0 ? (
        <EmptyState
          icon={Package}
          title={t('noListings')}
          action={
            <Button asChild variant="accent">
              <Link href="/dashboard/sell">
                <Plus className="h-4 w-4" /> {t('sell')}
              </Link>
            </Button>
          }
        />
      ) : (
        <div className="space-y-6">
          {listings.length > 0 && (
            <ul className="space-y-2">
              {listings.map((l) => {
                const storeAvail = l.storeProduct?.isActive
                  ? Math.max(0, l.storeProduct.physicalStock - l.storeProduct.reservedStock)
                  : null;
                return (
                  <li key={l.id} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3">
                    <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-muted">
                      {l.images[0] ? (
                        <Image src={l.images[0].url} alt="" fill sizes="64px" className="object-cover" />
                      ) : (
                        <div className="flex h-full items-center justify-center text-muted-foreground">
                          <ImageOff className="h-5 w-5" />
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="truncate font-medium">{l.title}</p>
                        <Badge variant={statusVariant[l.status]}>{t(`status_${l.status}`)}</Badge>
                        {isDiscountActive(l) && <Badge variant="destructive">🏷️ SALE</Badge>}
                        {storeAvail !== null && (
                          <Badge variant="outline" className="text-[10px]">
                            <Store className="mr-1 h-2.5 w-2.5" /> {storeAvail} {ts('availableShort')}
                          </Badge>
                        )}
                      </div>
                      <p className="text-sm font-semibold text-primary">{formatRWF(l.price, params.locale)}</p>
                      <p className="flex items-center gap-3 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1">
                          <Eye className="h-3 w-3" /> {l.viewCount}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <MessageCircle className="h-3 w-3" /> {l._count.conversations}
                        </span>
                        {l.isFeatured && <Badge variant="accent">{tm('featured')}</Badge>}
                      </p>
                    </div>
                    <SellerListingActions
                      listingId={l.id}
                      status={l.status}
                      isFeatured={l.isFeatured}
                      price={l.price}
                      discountPrice={l.discountPrice}
                      discountEndsAt={l.discountEndsAt?.toISOString() ?? null}
                    />
                  </li>
                );
              })}
            </ul>
          )}

          {storeOnlyProducts.length > 0 && (
            <section className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <Store className="h-4 w-4 text-primary" />
                  {t('storeProductsSectionTitle', { count: storeOnlyTotal })}
                </h2>
                <Link
                  href="/dashboard/store/products"
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                >
                  {ts('manageStock')} <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
              <ul className="space-y-2">
                {storeOnlyProducts.map((sp) => {
                  const avail = Math.max(0, sp.physicalStock - sp.reservedStock);
                  const photo = sp.photoUrls[0];
                  return (
                    <li key={sp.id} className="flex items-center gap-3 rounded-xl border border-border bg-card p-3">
                      <div className="relative flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-secondary/50 text-muted-foreground">
                        {photo ? (
                          <Image src={photo} alt="" fill sizes="56px" className="object-cover" />
                        ) : (
                          <Package className="h-5 w-5" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="truncate font-medium">{sp.name}</p>
                          <Badge variant="outline" className="text-[10px]">
                            {sp.visibility === 'STORE_CATALOG' ? ts('visStoreShort') : ts('visPrivateShort')}
                          </Badge>
                        </div>
                        <p className="text-sm font-semibold text-primary">
                          {formatRWF(sp.sellingPrice, params.locale)}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {avail} {ts('availableShort')} ·{' '}
                          {ts('stockBreakdown', {
                            physical: sp.physicalStock,
                            reserved: sp.reservedStock,
                          })}
                        </p>
                      </div>
                      <Button asChild size="sm" variant="outline">
                        <Link href="/dashboard/store/products">{ts('manageStock')}</Link>
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      )}
    </div>
  );
}
