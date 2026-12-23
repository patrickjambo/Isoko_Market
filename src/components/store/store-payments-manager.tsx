'use client';

import { useState, useEffect, useCallback } from 'react';
import { CreditCard, Plus, Loader2 } from 'lucide-react';
import { useTranslations, useLocale } from 'next-intl';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useToast } from '@/components/ui/toast';
import { apiFetch } from '@/lib/admin-client';
import { formatRWF, timeAgo } from '@/lib/utils';

type OutstandingSale = {
  id: string;
  receiptNumber: string;
  totalAmount: number;
  paidAmount: number;
  paymentStatus: string;
  dueDate: string | null;
  soldAt: string;
  customer: { id: string; name: string; phone: string | null } | null;
};

type PaymentLedgerRow = {
  id: string;
  amount: number;
  method: string;
  isRefund: boolean;
  reference: string | null;
  note: string | null;
  paidAt: string;
  sale: { id: string; receiptNumber: string; source: string };
  customer: { name: string } | null;
  recordedBy: { fullName: string } | null;
};

export function StorePaymentsManager() {
  const t = useTranslations('storeMgmt');
  const locale = useLocale();
  const { toast } = useToast();

  const [outstanding, setOutstanding] = useState<OutstandingSale[]>([]);
  const [ledger, setLedger] = useState<PaymentLedgerRow[]>([]);
  const [loading, setLoading] = useState(true);

  const [payTarget, setPayTarget] = useState<OutstandingSale | null>(null);
  const [amountFrancs, setAmountFrancs] = useState('');
  const [method, setMethod] = useState<'CASH' | 'MTN_MOMO' | 'AIRTEL_MONEY' | 'BANK_TRANSFER' | 'CARD'>('CASH');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [openRes, allRes] = await Promise.all([
        apiFetch<{ sales: OutstandingSale[] }>('/api/store/sales?paymentStatus=PARTIAL&pageSize=30'),
        apiFetch<{ sales: OutstandingSale[]; recentPayments: PaymentLedgerRow[] }>(
          '/api/store/sales?paymentStatus=UNPAID&pageSize=30'
        ),
      ]);
      const merged = [...openRes.data.sales, ...allRes.data.sales].sort(
        (a, b) => new Date(b.soldAt).getTime() - new Date(a.soldAt).getTime()
      );
      setOutstanding(merged);
      setLedger(allRes.data.recentPayments);
    } catch {
      // handled
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  function openPayModal(s: OutstandingSale) {
    setPayTarget(s);
    setAmountFrancs(String(Math.round(Math.max(0, s.totalAmount - s.paidAmount) / 100)));
    setMethod('CASH');
    setReference('');
    setNote('');
  }

  async function submitPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!payTarget) return;
    setBusy(true);
    try {
      await apiFetch(`/api/store/sales/${payTarget.id}/payments`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          amountFrancs: Number(amountFrancs),
          method,
          reference: reference.trim() || undefined,
          note: note.trim() || undefined,
        }),
      });
      toast(t('paymentRecordedMsg'), 'success');
      setPayTarget(null);
      await loadData();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to record payment', 'error');
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12 text-muted-foreground">
        <Loader2 className="mr-2 h-5 w-5 animate-spin" /> {t('loading')}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <p className="text-xs text-muted-foreground">{t('paymentsDisclaimer')}</p>

      {/* Open Credit / Partial Balances */}
      <Card className="p-4">
        <h2 className="mb-3 font-semibold">{t('outstandingBalancesTitle')}</h2>
        {outstanding.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('noOutstandingBalances')}</p>
        ) : (
          <div className="divide-y divide-border text-sm">
            {outstanding.map((s) => {
              const bal = Math.max(0, s.totalAmount - s.paidAmount);
              return (
                <div
                  key={s.id}
                  className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold">{s.receiptNumber}</span>
                      <Badge variant="accent">{s.paymentStatus}</Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {s.customer?.name ?? t('walkInCustomer')} · Total {formatRWF(s.totalAmount, locale)} · Paid{' '}
                      {formatRWF(s.paidAmount, locale)}
                      {s.dueDate ? ` · Due ${s.dueDate.slice(0, 10)}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-destructive">{formatRWF(bal, locale)}</span>
                    <Button size="sm" onClick={() => openPayModal(s)}>
                      <Plus className="h-3.5 w-3.5" /> {t('recordPaymentBtn')}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Payment Ledger */}
      <Card className="p-4">
        <h2 className="mb-3 flex items-center gap-2 font-semibold">
          <CreditCard className="h-4 w-4 text-primary" /> {t('paymentLedgerTitle')}
        </h2>
        {ledger.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('noPaymentsRecorded')}</p>
        ) : (
          <div className="divide-y divide-border text-sm">
            {ledger.map((p) => (
              <div key={p.id} className="flex items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium">{p.sale.receiptNumber}</span>
                    <Badge variant="outline" className="text-[10px]">
                      {p.method}
                    </Badge>
                    {p.isRefund && <Badge variant="destructive">REFUND</Badge>}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {p.customer?.name ?? t('walkInCustomer')}
                    {p.reference ? ` · Ref: ${p.reference}` : ''} · {timeAgo(p.paidAt, locale)}
                  </p>
                </div>
                <span className={p.isRefund ? 'font-bold text-destructive' : 'font-bold text-success'}>
                  {p.isRefund ? '-' : '+'}
                  {formatRWF(p.amount, locale)}
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Record Balance Payment Dialog */}
      <Dialog open={Boolean(payTarget)} onOpenChange={(v) => !v && setPayTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t('recordPaymentBtn')} — {payTarget?.receiptNumber}
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={submitPayment} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>{t('amountRwf')} *</Label>
                <Input
                  type="number"
                  min={1}
                  required
                  value={amountFrancs}
                  onChange={(e) => setAmountFrancs(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label>{t('paymentMethodLabel')}</Label>
                <Select
                  value={method}
                  onChange={(e) => setMethod(e.target.value as typeof method)}
                >
                  <option value="CASH">Cash</option>
                  <option value="MTN_MOMO">MTN MoMo</option>
                  <option value="AIRTEL_MONEY">Airtel Money</option>
                  <option value="BANK_TRANSFER">Bank Transfer</option>
                  <option value="CARD">Card</option>
                </Select>
              </div>
            </div>
            <div className="space-y-1">
              <Label>{t('referenceNo')}</Label>
              <Input
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="MoMo / bank reference"
              />
            </div>
            <div className="space-y-1">
              <Label>{t('note')}</Label>
              <Input value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            <Button type="submit" className="w-full" disabled={busy}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {t('confirmPaymentBtn')}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
