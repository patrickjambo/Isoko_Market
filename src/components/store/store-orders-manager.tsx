'use client';

import { useEffect, useState, useCallback } from 'react';
import {
  CheckCircle2,
  XCircle,
  Clock,
  ExternalLink,
  Loader2,
  ShoppingCart,
} from 'lucide-react';
import { useTranslations, useLocale } from 'next-intl';
import { Link } from '@/i18n/routing';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select } from '@/components/ui/select';
import { useToast } from '@/components/ui/toast';
import { apiFetch } from '@/lib/admin-client';
import { formatRWF, timeAgo } from '@/lib/utils';

type StoreOrderRow = {
  id: string;
  status: string;
  amount: number;
  quantity: number;
  itemTitle: string;
  variantName: string | null;
  buyer: { id: string; fullName: string; phone: string | null };
  paymentMethod: string;
  deliveryMethod: string | null;
  reservation: {
    status: string;
    expiresAt: string | null;
    confirmedAt: string | null;
  } | null;
  sale: {
    id: string;
    receiptNumber: string;
    paymentStatus: string;
    paidAmount: number;
  } | null;
  createdAt: string;
};

export function StoreOrdersManager() {
  const t = useTranslations('storeMgmt');
  const locale = useLocale();
  const { toast } = useToast();
  const [orders, setOrders] = useState<StoreOrderRow[]>([]);
  const [statusFilter, setStatusFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    try {
      const qs = statusFilter !== 'all' ? `?status=${statusFilter}` : '';
      const res = await apiFetch<{ orders: StoreOrderRow[] }>(`/api/store/orders${qs}`);
      setOrders(res.data.orders);
    } catch {
      // handled
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    void loadOrders();
    const onLiveNotif = () => void loadOrders();
    window.addEventListener('zenova:notification', onLiveNotif);
    return () => window.removeEventListener('zenova:notification', onLiveNotif);
  }, [loadOrders]);

  async function runAction(orderId: string, action: 'confirm' | 'cancel') {
    setBusyId(orderId);
    try {
      await apiFetch(`/api/orders/${orderId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      toast(action === 'confirm' ? t('orderConfirmedMsg') : t('orderCancelledMsg'), 'success');
      await loadOrders();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Action failed', 'error');
    } finally {
      setBusyId(null);
    }
  }

  function expiresLabel(expiresAt: string | null) {
    if (!expiresAt) return null;
    const ms = new Date(expiresAt).getTime() - Date.now();
    if (ms <= 0) return t('reservationExpired');
    const hrs = Math.floor(ms / 3_600_000);
    const mins = Math.floor((ms % 3_600_000) / 60_000);
    return t('reservationHoldLeft', { hours: hrs, minutes: mins });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">{t('ordersReservationNote')}</p>
        <Select
          className="w-48"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="all">{t('filterAllOrders')}</option>
          <option value="PENDING_PAYMENT">{t('statusPendingPayment')}</option>
          <option value="BUYER_MARKED_PAID">{t('statusBuyerPaid')}</option>
          <option value="SELLER_CONFIRMED">{t('statusConfirmed')}</option>
          <option value="COMPLETED">{t('statusCompleted')}</option>
          <option value="CANCELLED">{t('statusCancelled')}</option>
        </Select>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-12 text-muted-foreground">
          <Loader2 className="mr-2 h-5 w-5 animate-spin" /> {t('loading')}
        </div>
      ) : orders.length === 0 ? (
        <Card className="p-8 text-center">
          <ShoppingCart className="mx-auto mb-2 h-6 w-6 text-muted-foreground" />
          <p className="text-sm font-medium">{t('noOrdersFound')}</p>
        </Card>
      ) : (
        <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
          {orders.map((o) => {
            const hold = o.reservation?.status === 'ACTIVE' ? expiresLabel(o.reservation.expiresAt) : null;
            const canConfirm = o.status === 'PENDING_PAYMENT' || o.status === 'BUYER_MARKED_PAID';
            const canCancel = o.status !== 'COMPLETED' && o.status !== 'CANCELLED';

            return (
              <div
                key={o.id}
                className="flex flex-col gap-3 p-3.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/orders/${o.id}`} className="font-semibold hover:text-primary">
                      {o.itemTitle}
                      {o.variantName ? ` (${o.variantName})` : ''} × {o.quantity}
                    </Link>
                    <Badge variant="outline">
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
                    {o.sale && (
                      <Badge
                        variant={
                          o.sale.paymentStatus === 'PAID'
                            ? 'success'
                            : o.sale.paymentStatus === 'VOID'
                              ? 'muted'
                              : 'secondary'
                        }
                      >
                        {o.sale.paymentStatus}
                      </Badge>
                    )}
                  </div>

                  <p className="text-xs text-muted-foreground">
                    {o.buyer.fullName}
                    {o.buyer.phone ? ` · ${o.buyer.phone}` : ''} · {timeAgo(o.createdAt, locale)}
                    {o.deliveryMethod ? ` · ${o.deliveryMethod}` : ''}
                  </p>

                  {hold && (
                    <p className="inline-flex items-center gap-1 text-xs font-medium text-accent">
                      <Clock className="h-3.5 w-3.5" /> {hold}
                    </p>
                  )}
                  {o.reservation?.status === 'CONFIRMED' && (
                    <p className="text-xs font-medium text-success">
                      {t('reservationConfirmedHold')}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                  <span className="mr-1 text-base font-bold text-primary">
                    {formatRWF(o.amount, locale)}
                  </span>
                  {canConfirm && (
                    <Button
                      size="sm"
                      disabled={busyId === o.id}
                      onClick={() => runAction(o.id, 'confirm')}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> {t('confirmPaymentBtn')}
                    </Button>
                  )}
                  {canCancel && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === o.id}
                      onClick={() => runAction(o.id, 'cancel')}
                    >
                      <XCircle className="h-3.5 w-3.5" /> {t('cancelOrderBtn')}
                    </Button>
                  )}
                  <Link href={`/orders/${o.id}`}>
                    <Button size="sm" variant="ghost">
                      <ExternalLink className="h-3.5 w-3.5" />
                    </Button>
                  </Link>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
