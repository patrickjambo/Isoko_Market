'use client';

import { useState, useEffect } from 'react';
import { Loader2, Save } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/components/ui/toast';
import { apiFetch } from '@/lib/admin-client';

type StoreSettingsPayload = {
  store: {
    name: string;
    description: string | null;
    phone: string | null;
    location: string | null;
    receiptFooter: string | null;
    defaultLowStockThreshold: number;
    defaultBranch?: { name: string; location: string | null };
    branches?: Array<{ name: string; location: string | null; isDefault: boolean }>;
  };
};

export function StoreSettingsManager() {
  const t = useTranslations('storeMgmt');
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [phone, setPhone] = useState('');
  const [location, setLocation] = useState('');
  const [branchName, setBranchName] = useState('Main Shop');
  const [receiptFooter, setReceiptFooter] = useState('');
  const [threshold, setThreshold] = useState('5');

  useEffect(() => {
    apiFetch<StoreSettingsPayload>('/api/store')
      .then((res) => {
        const s = res.data.store;
        setName(s.name ?? '');
        setDescription(s.description ?? '');
        setPhone(s.phone ?? '');
        setLocation(s.location ?? '');
        setBranchName(s.defaultBranch?.name ?? s.branches?.[0]?.name ?? 'Main Shop');
        setReceiptFooter(s.receiptFooter ?? '');
        setThreshold(String(s.defaultLowStockThreshold ?? 5));
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiFetch('/api/store', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          description: description || null,
          phone: phone || null,
          location: location || null,
          branchName,
          receiptFooter: receiptFooter || null,
          lowStockDefaultThreshold: Number(threshold || 5),
        }),
      });
      toast(t('settingsSavedMsg'), 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setSaving(false);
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
    <Card className="max-w-2xl p-5">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label>{t('storeNameLabel')} *</Label>
            <Input required value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>{t('branchNameLabel')}</Label>
            <Input value={branchName} onChange={(e) => setBranchName(e.target.value)} />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label>{t('description')}</Label>
            <Input value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>{t('phoneLabel')}</Label>
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>{t('defaultLowStockLabel')}</Label>
            <Input
              type="number"
              min={0}
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
            />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label>{t('shopLocationLabel')}</Label>
            <Input value={location} onChange={(e) => setLocation(e.target.value)} />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label>{t('receiptFooterLabel')}</Label>
            <Textarea
              rows={2}
              value={receiptFooter}
              onChange={(e) => setReceiptFooter(e.target.value)}
              placeholder="Thank you for shopping with us!"
            />
          </div>
        </div>

        <Button type="submit" disabled={saving}>
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          {t('saveChanges')}
        </Button>
      </form>
    </Card>
  );
}
