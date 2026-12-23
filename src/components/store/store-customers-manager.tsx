'use client';

import { useState, useEffect, useCallback } from 'react';
import { UserPlus, Search, Loader2, Eye } from 'lucide-react';
import { useTranslations, useLocale } from 'next-intl';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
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

type CustomerRow = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  saleCount: number;
  totalSpent: number;
  totalPaid: number;
  outstandingBalance: number;
  openCreditSales: number;
  lastPurchaseAt: string | null;
};

type CustomerDetail = {
  customer: {
    id: string;
    name: string;
    phone: string | null;
    email: string | null;
    address: string | null;
    sales: Array<{
      id: string;
      receiptNumber: string;
      totalAmount: number;
      paidAmount: number;
      paymentStatus: string;
      dueDate: string | null;
      soldAt: string;
    }>;
  };
  outstandingBalance: number;
};

export function StoreCustomersManager() {
  const t = useTranslations('storeMgmt');
  const locale = useLocale();
  const { toast } = useToast();

  const [customers, setCustomers] = useState<CustomerRow[]>([]);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const [detail, setDetail] = useState<CustomerDetail | null>(null);

  const loadCustomers = useCallback(async () => {
    setLoading(true);
    try {
      const qs = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
      const res = await apiFetch<{ customers: CustomerRow[] }>(`/api/store/customers${qs}`);
      setCustomers(res.data.customers);
    } catch {
      // handled
    } finally {
      setLoading(false);
    }
  }, [q]);

  useEffect(() => {
    const tmr = setTimeout(() => void loadCustomers(), 180);
    return () => clearTimeout(tmr);
  }, [loadCustomers]);

  async function addCustomer(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/store/customers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          phone: phone || null,
          email: email || null,
          notes: notes || null,
        }),
      });
      toast(t('customerSaved'), 'success');
      setName('');
      setPhone('');
      setEmail('');
      setNotes('');
      setCreateOpen(false);
      await loadCustomers();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to create customer', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function openHistory(customerId: string) {
    try {
      const res = await apiFetch<CustomerDetail>(`/api/store/customers/${customerId}`);
      setDetail(res.data);
    } catch {
      toast('Could not load customer history', 'error');
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('searchCustomersPlaceholder')}
            className="pl-9"
          />
        </div>
        <Button size="sm" onClick={() => setCreateOpen(true)}>
          <UserPlus className="h-4 w-4" /> {t('newCustomerBtn')}
        </Button>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-12 text-muted-foreground">
          <Loader2 className="mr-2 h-5 w-5 animate-spin" /> {t('loading')}
        </div>
      ) : customers.length === 0 ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">{t('noCustomersYet')}</Card>
      ) : (
        <Card className="divide-y divide-border overflow-hidden">
          {customers.map((c) => (
            <div
              key={c.id}
              className="flex flex-col gap-2 p-3.5 sm:flex-row sm:items-center sm:justify-between"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-foreground">{c.name}</span>
                  {c.outstandingBalance > 0 && (
                    <Badge variant="accent">
                      {t('balanceTag')}: {formatRWF(c.outstandingBalance, locale)}
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  {c.phone || '—'} · {c.saleCount} purchases · Spent {formatRWF(c.totalSpent, locale)}
                  {c.lastPurchaseAt ? ` · Last ${timeAgo(c.lastPurchaseAt, locale)}` : ''}
                </p>
              </div>
              <Button size="sm" variant="outline" onClick={() => openHistory(c.id)}>
                <Eye className="h-3.5 w-3.5" /> {t('viewHistoryBtn')}
              </Button>
            </div>
          ))}
        </Card>
      )}

      {/* Add Customer Modal */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('newCustomerBtn')}</DialogTitle>
          </DialogHeader>
          <form onSubmit={addCustomer} className="space-y-3">
            <div className="space-y-1">
              <Label>{t('customerNameLabel')} *</Label>
              <Input required value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>{t('phoneLabel')}</Label>
              <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>{t('emailLabel')}</Label>
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>{t('note')}</Label>
              <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            <Button type="submit" className="w-full" disabled={busy}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {t('saveCustomerBtn')}
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      {/* Customer Purchase History Dialog */}
      <Dialog open={Boolean(detail)} onOpenChange={(v) => !v && setDetail(null)}>
        <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{detail?.customer.name}</DialogTitle>
          </DialogHeader>
          {detail && (
            <div className="space-y-3 text-sm">
              <div className="flex items-center justify-between rounded-lg bg-secondary/40 p-3">
                <span>{t('outstandingBalancesTitle')}</span>
                <span className="font-bold text-primary">
                  {formatRWF(detail.outstandingBalance, locale)}
                </span>
              </div>
              <div className="divide-y divide-border">
                {detail.customer.sales.map((s) => (
                  <div key={s.id} className="flex items-center justify-between py-2 text-xs">
                    <div>
                      <p className="font-semibold">{s.receiptNumber}</p>
                      <p className="text-muted-foreground">
                        {timeAgo(s.soldAt, locale)}
                        {s.dueDate ? ` · Due ${s.dueDate.slice(0, 10)}` : ''}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="font-semibold">{formatRWF(s.totalAmount, locale)}</p>
                      <p className="text-muted-foreground">
                        Paid {formatRWF(s.paidAmount, locale)} ({s.paymentStatus})
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
