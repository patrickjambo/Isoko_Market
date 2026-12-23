'use client';

import { useState, useEffect, useCallback } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslations, useLocale } from 'next-intl';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { apiFetch } from '@/lib/admin-client';
import { formatRWF } from '@/lib/utils';

type ReportPayload = {
  range: string;
  summary: {
    salesCount: number;
    totalSalesAmount: number;
    posSalesAmount: number;
    onlineSalesAmount: number;
    paymentsCollected: number;
    outstandingCredit: number;
    estimatedGrossProfit: number;
    totalPhysicalUnits: number;
    totalAvailableUnits: number;
    inventoryRetailValue: number;
    inventoryCostValue: number;
  };
  paymentBreakdown: Array<{ method: string; amount: number }>;
  topProducts: Array<{ productName: string; quantity: number; revenue: number }>;
};

export function StoreReportsManager() {
  const t = useTranslations('storeMgmt');
  const locale = useLocale();
  const [range, setRange] = useState<'7d' | '30d' | 'all'>('30d');
  const [data, setData] = useState<ReportPayload | null>(null);
  const [loading, setLoading] = useState(true);

  const loadReports = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<ReportPayload>(`/api/store/reports?range=${range}`);
      setData(res.data);
    } catch {
      // handled
    } finally {
      setLoading(false);
    }
  }, [range]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  if (loading || !data) {
    return (
      <div className="flex items-center justify-center py-12 text-muted-foreground">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" /> {t('loading')}
      </div>
    );
  }

  const s = data.summary;

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        {(['7d', '30d', 'all'] as const).map((r) => (
          <Button
            key={r}
            size="sm"
            variant={range === r ? 'default' : 'outline'}
            onClick={() => setRange(r)}
          >
            {r === '7d' ? t('range7d') : r === '30d' ? t('range30d') : t('rangeAll')}
          </Button>
        ))}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        <Metric title={t('repTotalSales')} value={formatRWF(s.totalSalesAmount, locale)} sub={`${s.salesCount} sales`} />
        <Metric title={t('repPosVsOnline')} value={`${formatRWF(s.posSalesAmount, locale)} / ${formatRWF(s.onlineSalesAmount, locale)}`} />
        <Metric title={t('repCollected')} value={formatRWF(s.paymentsCollected, locale)} />
        <Metric title={t('repOutstanding')} value={formatRWF(s.outstandingCredit, locale)} />
        <Metric title={t('repEstMargin')} value={formatRWF(s.estimatedGrossProfit, locale)} />
        <Metric title={t('repStockUnits')} value={`${s.totalAvailableUnits} / ${s.totalPhysicalUnits}`} sub={t('repAvailPhys')} />
        <Metric title={t('repRetailValue')} value={formatRWF(s.inventoryRetailValue, locale)} />
        <Metric title={t('repCostValue')} value={formatRWF(s.inventoryCostValue, locale)} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <h3 className="mb-3 font-semibold">{t('repByPaymentMethod')}</h3>
          {data.paymentBreakdown.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('noPaymentsRecorded')}</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {data.paymentBreakdown.map((m) => (
                <li key={m.method} className="flex justify-between py-2">
                  <span>{m.method}</span>
                  <span className="font-semibold text-primary">{formatRWF(m.amount, locale)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="p-4">
          <h3 className="mb-3 font-semibold">{t('repTopProducts')}</h3>
          {data.topProducts.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('noSalesYet')}</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {data.topProducts.map((p, i) => (
                <li key={i} className="flex items-center justify-between py-2">
                  <div>
                    <p className="font-medium">{p.productName}</p>
                    <p className="text-xs text-muted-foreground">{p.quantity} sold</p>
                  </div>
                  <span className="font-semibold text-primary">{formatRWF(p.revenue, locale)}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

function Metric({ title, value, sub }: { title: string; value: string; sub?: string }) {
  return (
    <Card className="p-3.5">
      <p className="text-xs text-muted-foreground">{title}</p>
      <p className="mt-1 text-base font-bold text-foreground">{value}</p>
      {sub && <p className="mt-0.5 text-[11px] text-muted-foreground">{sub}</p>}
    </Card>
  );
}
