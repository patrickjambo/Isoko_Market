'use client';

import { useEffect, useState, useCallback } from 'react';
import {
  Plus,
  Calculator,
  PackagePlus,
  ShoppingCart,
  AlertTriangle,
  Link2,
  Loader2,
  Boxes,
  ChevronRight,
} from 'lucide-react';
import { useTranslations, useLocale } from 'next-intl';
import { Link } from '@/i18n/routing';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { apiFetch } from '@/lib/admin-client';
import { formatRWF, timeAgo } from '@/lib/utils';

type OverviewData = {
  store: {
    id: string;
    name: string;
    defaultLowStockThreshold: number;
  };
  overview: {
    totalProducts: number;
    availableProducts: number;
    salesTodayCount: number;
    salesTodayAmount: number;
    paymentsReceivedToday: number;
    outstandingBalance: number;
    outstandingCount: number;
    pendingOnlineOrders: number;
    lowStockCount: number;
    outOfStockCount: number;
    unconnectedListingsCount: number;
    lowStockProducts: Array<{
      id: string;
      name: string;
      sku: string | null;
      availableStock: number;
      threshold: number;
    }>;
    outOfStockProducts: Array<{
      id: string;
      name: string;
      sku: string | null;
      availableStock: number;
      threshold: number;
    }>;
    recentOrders: Array<{
      id: string;
      status: string;
      amount: number;
      quantity: number;
      itemTitle: string;
      variantName: string | null;
      buyerName: string;
      createdAt: string;
    }>;
  };
};

export function StoreOverview() {
  const t = useTranslations('storeMgmt');
  const locale = useLocale();
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const loadOverview = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await apiFetch<OverviewData>('/api/store');
      setData(res.data);
      setErr(null);
    } catch (e) {
      if (!silent) setErr(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview(false);
    const onLiveNotif = () => void loadOverview(true);
    window.addEventListener('zenova:notification', onLiveNotif);
    return () => window.removeEventListener('zenova:notification', onLiveNotif);
  }, [loadOverview]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 text-muted-foreground">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" />
        {t('loading')}
      </div>
    );
  }

  if (err || !data) {
    return (
      <Card className="p-6 text-sm text-destructive">{err ?? 'Failed to load overview.'}</Card>
    );
  }

  const { overview } = data;

  return (
    <div className="space-y-5">
      {/* Shortcuts */}
      <div className="flex flex-wrap gap-2">
        <Link href="/dashboard/store/products?action=quick-add">
          <Button size="sm">
            <Plus className="h-4 w-4" /> {t('shortcutAddProduct')}
          </Button>
        </Link>
        <Link href="/dashboard/store/pos">
          <Button size="sm" variant="accent">
            <Calculator className="h-4 w-4" /> {t('shortcutRecordSale')}
          </Button>
        </Link>
        <Link href="/dashboard/store/products?action=restock">
          <Button size="sm" variant="outline">
            <PackagePlus className="h-4 w-4" /> {t('shortcutAddStock')}
          </Button>
        </Link>
        <Link href="/dashboard/store/orders">
          <Button size="sm" variant="outline">
            <ShoppingCart className="h-4 w-4" /> {t('shortcutViewOrders')}
          </Button>
        </Link>
      </div>

      {/* Existing Marketplace Listings Prompt */}
      {overview.unconnectedListingsCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 p-3.5">
          <div className="flex items-center gap-2.5 text-sm">
            <Link2 className="h-4 w-4 shrink-0 text-primary" />
            <span>{t('connectListingsBanner', { count: overview.unconnectedListingsCount })}</span>
          </div>
          <Link href="/dashboard/store/products?action=connect">
            <Button size="sm" variant="outline">
              {t('connectListingsBtn')}
            </Button>
          </Link>
        </div>
      )}

      {/* Compact, actionable KPIs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <KpiCard
          href="/dashboard/store/products"
          label={t('kpiAvailableProducts')}
          value={String(overview.availableProducts)}
        />
        <KpiCard
          href="/dashboard/store/pos?tab=history"
          label={t('kpiSalesToday')}
          value={formatRWF(overview.salesTodayAmount, locale)}
          hint={t('kpiSalesCount', { count: overview.salesTodayCount })}
        />
        <KpiCard
          href="/dashboard/store/payments"
          label={t('kpiPaymentsToday')}
          value={formatRWF(overview.paymentsReceivedToday, locale)}
        />
        <KpiCard
          href="/dashboard/store/payments"
          label={t('kpiOutstanding')}
          value={formatRWF(overview.outstandingBalance, locale)}
          hint={t('kpiOpenInvoices', { count: overview.outstandingCount })}
        />
        <KpiCard
          href="/dashboard/store/orders"
          label={t('kpiPendingOrders')}
          value={String(overview.pendingOnlineOrders)}
        />
        <KpiCard
          href="/dashboard/store/products?stock=low_stock"
          label={t('kpiStockAlerts')}
          value={`${overview.lowStockCount} / ${overview.outOfStockCount}`}
          hint={t('kpiLowOutHint')}
        />
      </div>

      {/* Alerts + Pending Orders */}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="h-4 w-4 text-accent" />
              {t('stockAlertsTitle')}
            </h2>
            <Link href="/dashboard/store/products?stock=low_stock" className="text-xs font-medium text-primary hover:underline">
              {t('manage')}
            </Link>
          </div>
          {overview.outOfStockProducts.length === 0 && overview.lowStockProducts.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">{t('noStockAlerts')}</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {overview.outOfStockProducts.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{p.name}</p>
                    {p.sku && <p className="text-xs text-muted-foreground">SKU: {p.sku}</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="destructive">{t('outOfStockTag')}</Badge>
                    <Link href={`/dashboard/store/products?restockId=${p.id}`}>
                      <Button size="sm" variant="outline">
                        {t('restock')}
                      </Button>
                    </Link>
                  </div>
                </li>
              ))}
              {overview.lowStockProducts.map((p) => (
                <li key={p.id} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{p.name}</p>
                    {p.sku && <p className="text-xs text-muted-foreground">SKU: {p.sku}</p>}
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge variant="accent">
                      {t('unitsLeftBadge', { count: p.availableStock })}
                    </Badge>
                    <Link href={`/dashboard/store/products?restockId=${p.id}`}>
                      <Button size="sm" variant="outline">
                        {t('restock')}
                      </Button>
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="flex items-center gap-2 font-semibold">
              <Boxes className="h-4 w-4 text-primary" />
              {t('pendingOrdersTitle')}
            </h2>
            <Link href="/dashboard/store/orders" className="text-xs font-medium text-primary hover:underline">
              {t('viewAll')}
            </Link>
          </div>
          {overview.recentOrders.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">{t('noPendingOrders')}</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {overview.recentOrders.map((o) => (
                <li key={o.id} className="flex items-center justify-between gap-2 py-2">
                  <div className="min-w-0">
                    <Link href={`/orders/${o.id}`} className="truncate font-medium hover:text-primary">
                      {o.itemTitle}
                      {o.variantName ? ` (${o.variantName})` : ''} × {o.quantity}
                    </Link>
                    <p className="text-xs text-muted-foreground">
                      {o.buyerName} · {timeAgo(o.createdAt, locale)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-semibold text-primary">{formatRWF(o.amount, locale)}</p>
                    <Badge variant="secondary" className="text-[10px]">
                      {o.status === 'PENDING_PAYMENT'
                        ? t('statusPendingPayment')
                        : o.status === 'BUYER_MARKED_PAID'
                          ? t('statusBuyerPaid')
                          : o.status === 'SELLER_CONFIRMED'
                            ? t('statusConfirmed')
                            : o.status === 'COMPLETED'
                              ? t('statusCompleted')
                              : o.status === 'CANCELLED'
                                ? t('statusCancelled')
                                : o.status}
                    </Badge>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

function KpiCard({
  label,
  value,
  hint,
  href,
}: {
  label: string;
  value: string;
  hint?: string;
  href: string;
}) {
  return (
    <Link
      href={href}
      className="group block rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Card className="h-full p-3.5 transition-colors hover:border-primary/50 hover:bg-secondary/30 group-active:scale-[0.99]">
        <div className="flex items-start justify-between gap-1">
          <p className="text-xs text-muted-foreground transition-colors group-hover:text-foreground">
            {label}
          </p>
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 group-hover:text-primary" />
        </div>
        <p className="mt-1 text-lg font-bold text-foreground">{value}</p>
        {hint && <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>}
      </Card>
    </Link>
  );
}
