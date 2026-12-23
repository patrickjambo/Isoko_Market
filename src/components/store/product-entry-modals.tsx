'use client';

import { useState, useEffect } from 'react';
import {
  Plus,
  Trash2,
  Upload,
  Download,
  Loader2,
  Link2,
  ChevronDown,
  ChevronUp,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import { useTranslations, useLocale } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useToast } from '@/components/ui/toast';
import { ImageUploader } from '@/components/shared/image-uploader';
import { apiFetch } from '@/lib/admin-client';
import { formatRWF } from '@/lib/utils';

export type StoreCategoryOption = {
  id: string;
  slug: string;
  name: string;
};

/* -------------------------------------------------------------------------- */
/* 1. Quick Add Product Modal (Only 3 required fields + optional drawer)      */
/* -------------------------------------------------------------------------- */

export function QuickAddProductDialog({
  open,
  onOpenChange,
  categories,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  categories: StoreCategoryOption[];
  onCreated: () => void;
}) {
  const t = useTranslations('storeMgmt');
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [qty, setQty] = useState('1');
  const [showMore, setShowMore] = useState(false);

  const [costPrice, setCostPrice] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [lowThreshold, setLowThreshold] = useState('');
  const [visibility, setVisibility] = useState<'PRIVATE' | 'STORE_CATALOG' | 'MARKETPLACE'>('STORE_CATALOG');
  const [description, setDescription] = useState('');
  const [photoUrls, setPhotoUrls] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  function reset() {
    setName('');
    setPrice('');
    setQty('1');
    setCostPrice('');
    setCategoryId('');
    setSku('');
    setBarcode('');
    setLowThreshold('');
    setVisibility('STORE_CATALOG');
    setDescription('');
    setPhotoUrls([]);
    setShowMore(false);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await apiFetch('/api/store/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          sellingPriceFrancs: Number(price),
          physicalStock: Number(qty || 0),
          costPriceFrancs: costPrice.trim() ? Number(costPrice) : null,
          categoryId: categoryId || null,
          sku: sku.trim() || null,
          barcode: barcode.trim() || null,
          lowStockThreshold: lowThreshold.trim() ? Number(lowThreshold) : null,
          visibility,
          description: description.trim() || null,
          photoUrls,
        }),
      });
      toast(t('productAdded'), 'success');
      reset();
      onOpenChange(false);
      onCreated();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to save product', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('quickAddTitle')}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="qa-name">{t('productName')} *</Label>
            <Input
              id="qa-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t('productNamePlaceholder')}
              autoFocus
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="qa-price">{t('sellingPriceRwf')} *</Label>
              <Input
                id="qa-price"
                type="number"
                min={0}
                required
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="25000"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="qa-qty">{t('availableQty')} *</Label>
              <Input
                id="qa-qty"
                type="number"
                min={0}
                required
                value={qty}
                onChange={(e) => setQty(e.target.value)}
              />
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowMore((v) => !v)}
            className="flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
          >
            {showMore ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            {t('optionalDetailsToggle')}
          </button>

          {showMore && (
            <div className="space-y-3 rounded-lg border border-border bg-secondary/30 p-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="qa-cost">{t('purchaseCostRwf')}</Label>
                  <Input
                    id="qa-cost"
                    type="number"
                    min={0}
                    value={costPrice}
                    onChange={(e) => setCostPrice(e.target.value)}
                    placeholder="18000"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="qa-cat">{t('category')}</Label>
                  <Select
                    id="qa-cat"
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                  >
                    <option value="">{t('noCategory')}</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="qa-sku">{t('sku')}</Label>
                  <Input
                    id="qa-sku"
                    value={sku}
                    onChange={(e) => setSku(e.target.value)}
                    placeholder="SKU-001"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="qa-barcode">{t('barcode')}</Label>
                  <Input
                    id="qa-barcode"
                    value={barcode}
                    onChange={(e) => setBarcode(e.target.value)}
                    placeholder="8806094..."
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="qa-vis">{t('visibility')}</Label>
                  <Select
                    id="qa-vis"
                    value={visibility}
                    onChange={(e) =>
                      setVisibility(e.target.value as 'PRIVATE' | 'STORE_CATALOG' | 'MARKETPLACE')
                    }
                  >
                    <option value="STORE_CATALOG">{t('visStoreCatalog')}</option>
                    <option value="PRIVATE">{t('visPrivate')}</option>
                    <option value="MARKETPLACE">{t('visMarketplace')}</option>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="qa-thresh">{t('lowStockThreshold')}</Label>
                  <Input
                    id="qa-thresh"
                    type="number"
                    min={0}
                    value={lowThreshold}
                    onChange={(e) => setLowThreshold(e.target.value)}
                    placeholder="5"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="qa-desc">{t('description')}</Label>
                <Textarea
                  id="qa-desc"
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label>{t('photosOptionalLabel')}</Label>
                <ImageUploader value={photoUrls} onChange={setPhotoUrls} max={6} />
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {t('saveProduct')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. Bulk Add Modal (Desktop Table + Mobile Responsive Cards)                */
/* -------------------------------------------------------------------------- */

type BulkRow = {
  id: string;
  name: string;
  sellingPriceFrancs: string;
  physicalStock: string;
  costPriceFrancs: string;
  categoryId: string;
  sku: string;
  visibility: 'PRIVATE' | 'STORE_CATALOG';
};

const blankBulkRow = (): BulkRow => ({
  id: Math.random().toString(36).slice(2),
  name: '',
  sellingPriceFrancs: '',
  physicalStock: '1',
  costPriceFrancs: '',
  categoryId: '',
  sku: '',
  visibility: 'STORE_CATALOG',
});

export function BulkAddProductDialog({
  open,
  onOpenChange,
  categories,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  categories: StoreCategoryOption[];
  onCreated: () => void;
}) {
  const t = useTranslations('storeMgmt');
  const { toast } = useToast();
  const [rows, setRows] = useState<BulkRow[]>(() => [blankBulkRow(), blankBulkRow(), blankBulkRow()]);
  const [busy, setBusy] = useState(false);

  function updateRow(id: string, patch: Partial<BulkRow>) {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  }

  function removeRow(id: string) {
    setRows((prev) => (prev.length <= 1 ? prev : prev.filter((r) => r.id !== id)));
  }

  async function submitAll() {
    const filled = rows.filter((r) => r.name.trim() !== '');
    if (filled.length === 0) {
      toast(t('bulkNeedOneRow'), 'error');
      return;
    }
    for (const r of filled) {
      const price = Number(r.sellingPriceFrancs);
      const qty = Number(r.physicalStock);
      if (!Number.isFinite(price) || price <= 0) {
        toast(`${r.name}: ${t('invalidPrice')}`, 'error');
        return;
      }
      if (!Number.isInteger(qty) || qty < 0) {
        toast(`${r.name}: ${t('invalidQty')}`, 'error');
        return;
      }
    }

    setBusy(true);
    try {
      const res = await apiFetch<{ createdCount: number }>('/api/store/products/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: filled.map((r) => ({
            name: r.name.trim(),
            sellingPriceFrancs: Number(r.sellingPriceFrancs),
            physicalStock: Number(r.physicalStock),
            costPriceFrancs: r.costPriceFrancs.trim() ? Number(r.costPriceFrancs) : null,
            categoryId: r.categoryId || null,
            sku: r.sku.trim() || null,
            visibility: r.visibility,
          })),
        }),
      });
      toast(t('bulkSavedCount', { count: res.data.createdCount }), 'success');
      setRows([blankBulkRow(), blankBulkRow(), blankBulkRow()]);
      onOpenChange(false);
      onCreated();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Bulk add failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{t('bulkAddTitle')}</DialogTitle>
        </DialogHeader>

        <p className="text-xs text-muted-foreground">{t('bulkAddHint')}</p>

        {/* Desktop editable grid */}
        <div className="hidden overflow-x-auto rounded-lg border border-border md:block">
          <table className="w-full text-sm">
            <thead className="bg-secondary/50 text-left text-xs text-muted-foreground">
              <tr>
                <th className="p-2">{t('productName')} *</th>
                <th className="w-28 p-2">{t('sellingPriceRwf')} *</th>
                <th className="w-20 p-2">{t('qtyShort')} *</th>
                <th className="w-28 p-2">{t('purchaseCostRwf')}</th>
                <th className="w-28 p-2">{t('sku')}</th>
                <th className="w-36 p-2">{t('category')}</th>
                <th className="w-10 p-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="p-1.5">
                    <Input
                      value={r.name}
                      onChange={(e) => updateRow(r.id, { name: e.target.value })}
                      placeholder={t('productNamePlaceholder')}
                    />
                  </td>
                  <td className="p-1.5">
                    <Input
                      type="number"
                      min={0}
                      value={r.sellingPriceFrancs}
                      onChange={(e) => updateRow(r.id, { sellingPriceFrancs: e.target.value })}
                      placeholder="15000"
                    />
                  </td>
                  <td className="p-1.5">
                    <Input
                      type="number"
                      min={0}
                      value={r.physicalStock}
                      onChange={(e) => updateRow(r.id, { physicalStock: e.target.value })}
                    />
                  </td>
                  <td className="p-1.5">
                    <Input
                      type="number"
                      min={0}
                      value={r.costPriceFrancs}
                      onChange={(e) => updateRow(r.id, { costPriceFrancs: e.target.value })}
                      placeholder="—"
                    />
                  </td>
                  <td className="p-1.5">
                    <Input
                      value={r.sku}
                      onChange={(e) => updateRow(r.id, { sku: e.target.value })}
                      placeholder={t('optional')}
                    />
                  </td>
                  <td className="p-1.5">
                    <Select
                      value={r.categoryId}
                      onChange={(e) => updateRow(r.id, { categoryId: e.target.value })}
                    >
                      <option value="">—</option>
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </Select>
                  </td>
                  <td className="p-1.5 text-center">
                    <button
                      type="button"
                      onClick={() => removeRow(r.id)}
                      className="rounded p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      aria-label={t('removeRow')}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Mobile responsive card stack (no horizontal overflow) */}
        <div className="space-y-2.5 md:hidden">
          {rows.map((r, idx) => (
            <div key={r.id} className="space-y-2 rounded-xl border border-border bg-secondary/20 p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-muted-foreground">#{idx + 1}</span>
                <button
                  type="button"
                  onClick={() => removeRow(r.id)}
                  className="text-xs text-destructive hover:underline"
                >
                  {t('removeRow')}
                </button>
              </div>
              <Input
                value={r.name}
                onChange={(e) => updateRow(r.id, { name: e.target.value })}
                placeholder={`${t('productName')} *`}
              />
              <div className="grid grid-cols-2 gap-2">
                <Input
                  type="number"
                  min={0}
                  value={r.sellingPriceFrancs}
                  onChange={(e) => updateRow(r.id, { sellingPriceFrancs: e.target.value })}
                  placeholder={`${t('sellingPriceRwf')} *`}
                />
                <Input
                  type="number"
                  min={0}
                  value={r.physicalStock}
                  onChange={(e) => updateRow(r.id, { physicalStock: e.target.value })}
                  placeholder={`${t('qtyShort')} *`}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <Input
                  type="number"
                  min={0}
                  value={r.costPriceFrancs}
                  onChange={(e) => updateRow(r.id, { costPriceFrancs: e.target.value })}
                  placeholder={t('purchaseCostRwf')}
                />
                <Input
                  value={r.sku}
                  onChange={(e) => updateRow(r.id, { sku: e.target.value })}
                  placeholder={t('sku')}
                />
              </div>
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setRows((prev) => [...prev, blankBulkRow()])}
            >
              <Plus className="h-4 w-4" /> {t('addRow')}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                setRows((prev) => [...prev, blankBulkRow(), blankBulkRow(), blankBulkRow(), blankBulkRow(), blankBulkRow()])
              }
            >
              +5
            </Button>
          </div>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t('cancel')}
            </Button>
            <Button type="button" onClick={submitAll} disabled={busy}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {t('saveAllRows')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Excel / CSV Import Modal                                                */
/* -------------------------------------------------------------------------- */

type PreviewImportRow = {
  rowNumber: number;
  name: string;
  sellingPrice: number;
  quantity: number;
  costPrice: number | null;
  category: string;
  sku: string;
  barcode: string;
  visibility: 'PRIVATE' | 'STORE_CATALOG' | 'MARKETPLACE';
  lowStockThreshold: number | null;
  description: string;
  duplicateReason: string | null;
};

export function SpreadsheetImportDialog({
  open,
  onOpenChange,
  onImported,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onImported: () => void;
}) {
  const t = useTranslations('storeMgmt');
  const { toast } = useToast();
  const [parsing, setParsing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [previewRows, setPreviewRows] = useState<PreviewImportRow[]>([]);
  const [errors, setErrors] = useState<Array<{ rowNumber: number; message: string }>>([]);

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setParsing(true);
    setProgress(0);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await fetch('/api/store/products/import', {
        method: 'POST',
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error?.message || 'Could not read file');
      setPreviewRows(json.data.rows ?? []);
      setErrors(json.data.errors ?? []);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Upload failed', 'error');
    } finally {
      setParsing(false);
      e.target.value = '';
    }
  }

  async function confirmImport() {
    const targetRows = skipDuplicates
      ? previewRows.filter((r) => !r.duplicateReason)
      : previewRows;
    if (targetRows.length === 0) {
      toast(t('importNoRowsToCommit'), 'error');
      return;
    }

    setImporting(true);
    setProgress(0);
    const BATCH_SIZE = 50;
    let totalImported = 0;
    let totalSkipped = 0;

    try {
      for (let i = 0; i < targetRows.length; i += BATCH_SIZE) {
        const chunk = targetRows.slice(i, i + BATCH_SIZE);
        const { data } = await apiFetch<{ imported: number; skipped: number }>(
          '/api/store/products/import',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              mode: 'commit',
              skipDuplicates,
              rows: chunk,
            }),
          }
        );
        totalImported += data.imported;
        totalSkipped += data.skipped;
        setProgress(Math.round(((i + chunk.length) / targetRows.length) * 100));
      }
      toast(t('importSuccess', { imported: totalImported, skipped: totalSkipped }), 'success');
      setPreviewRows([]);
      setErrors([]);
      onOpenChange(false);
      onImported();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Import failed', 'error');
    } finally {
      setImporting(false);
    }
  }

  const dupCount = previewRows.filter((r) => r.duplicateReason).length;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t('importTitle')}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-secondary/30 p-3">
            <p className="text-xs text-muted-foreground">{t('importDownloadHint')}</p>
            <div className="flex flex-wrap gap-2">
              <a href="/api/store/products/template?format=xlsx" download>
                <Button type="button" size="sm" variant="outline">
                  <Download className="h-3.5 w-3.5" /> .XLSX {t('template')}
                </Button>
              </a>
              <a href="/api/store/products/template?format=csv" download>
                <Button type="button" size="sm" variant="outline">
                  <Download className="h-3.5 w-3.5" /> .CSV {t('template')}
                </Button>
              </a>
            </div>
          </div>

          <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-border bg-card p-6 text-center hover:border-primary/50">
            {parsing ? (
              <Loader2 className="h-6 w-6 animate-spin text-primary" />
            ) : (
              <Upload className="h-6 w-6 text-primary" />
            )}
            <span className="mt-2 text-sm font-medium">{t('importDropLabel')}</span>
            <span className="text-xs text-muted-foreground">.xlsx / .csv (max 6 MB)</span>
            <input
              type="file"
              accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              onChange={handleFileChange}
              className="hidden"
            />
          </label>

          {errors.length > 0 && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-xs">
              <p className="mb-1 flex items-center gap-1.5 font-semibold text-destructive">
                <AlertCircle className="h-4 w-4" />
                {t('importErrorsFound', { count: errors.length })}
              </p>
              <ul className="max-h-28 space-y-0.5 overflow-y-auto text-muted-foreground">
                {errors.slice(0, 20).map((er, i) => (
                  <li key={i}>
                    Row {er.rowNumber}: {er.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {previewRows.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <Badge variant="success">
                    <CheckCircle2 className="mr-1 h-3 w-3" /> {previewRows.length} valid
                  </Badge>
                  {dupCount > 0 && <Badge variant="accent">{dupCount} potential duplicates</Badge>}
                </div>
                <label className="flex items-center gap-1.5 text-xs">
                  <input
                    type="checkbox"
                    checked={skipDuplicates}
                    onChange={(e) => setSkipDuplicates(e.target.checked)}
                  />
                  {t('skipDuplicatesLabel')}
                </label>
              </div>

              <div className="max-h-56 overflow-auto rounded-lg border border-border">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-secondary text-left">
                    <tr>
                      <th className="p-2">#</th>
                      <th className="p-2">{t('productName')}</th>
                      <th className="p-2">{t('sellingPriceRwf')}</th>
                      <th className="p-2">{t('qtyShort')}</th>
                      <th className="p-2">{t('sku')}</th>
                      <th className="p-2">{t('status')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {previewRows.slice(0, 100).map((r) => (
                      <tr key={r.rowNumber} className={r.duplicateReason ? 'bg-accent/5' : ''}>
                        <td className="p-2 text-muted-foreground">{r.rowNumber}</td>
                        <td className="p-2 font-medium">{r.name}</td>
                        <td className="p-2">{r.sellingPrice.toLocaleString()} RWF</td>
                        <td className="p-2">{r.quantity}</td>
                        <td className="p-2">{r.sku || '—'}</td>
                        <td className="p-2">
                          {r.duplicateReason ? (
                            <span className="text-accent">{r.duplicateReason}</span>
                          ) : (
                            <span className="text-success">{t('readyStatus')}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {previewRows.length > 100 && (
                <p className="text-xs text-muted-foreground">
                  {t('importMoreRowsNotice', { shown: 100, total: previewRows.length })}
                </p>
              )}

              {importing && (
                <div className="space-y-1">
                  <div className="h-2 overflow-hidden rounded-full bg-secondary">
                    <div
                      className="h-full bg-primary transition-all"
                      style={{ width: `${progress}%` }}
                    />
                  </div>
                  <p className="text-right text-xs text-muted-foreground">{progress}%</p>
                </div>
              )}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {t('cancel')}
            </Button>
            <Button
              type="button"
              onClick={confirmImport}
              disabled={importing || previewRows.length === 0}
            >
              {importing && <Loader2 className="h-4 w-4 animate-spin" />}
              {t('confirmImportBtn')}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* 4. Connect Existing Marketplace Listings Modal                             */
/* -------------------------------------------------------------------------- */

type UnlinkedListing = {
  id: string;
  title: string;
  price: number;
  stockQty: number | null;
  category: { id: string; nameEn: string } | null;
};

export function ConnectListingsDialog({
  open,
  onOpenChange,
  onConnected,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onConnected: () => void;
}) {
  const t = useTranslations('storeMgmt');
  const locale = useLocale();
  const { toast } = useToast();
  const [listings, setListings] = useState<UnlinkedListing[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<Record<string, { checked: boolean; stock: string; cost: string; sku: string }>>({});

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    apiFetch<{ listings: UnlinkedListing[] }>('/api/store/products/connect-listings')
      .then((res) => {
        setListings(res.data.listings);
        const init: Record<string, { checked: boolean; stock: string; cost: string; sku: string }> = {};
        for (const l of res.data.listings) {
          init[l.id] = {
            checked: true,
            stock: String(l.stockQty ?? 1),
            cost: '',
            sku: '',
          };
        }
        setSelected(init);
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [open]);

  async function submit() {
    const items = listings
      .filter((l) => selected[l.id]?.checked)
      .map((l) => ({
        listingId: l.id,
        physicalStock: Math.max(0, Number(selected[l.id]?.stock || 0)),
        costPriceFrancs: selected[l.id]?.cost.trim() ? Number(selected[l.id]!.cost) : null,
        sku: selected[l.id]?.sku.trim() || null,
      }));
    if (items.length === 0) {
      toast(t('connectSelectOne'), 'error');
      return;
    }

    setSaving(true);
    try {
      const { data } = await apiFetch<{ connectedCount: number }>(
        '/api/store/products/connect-listings',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items }),
        }
      );
      toast(t('connectedSuccess', { count: data.connectedCount }), 'success');
      onOpenChange(false);
      onConnected();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to connect', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Link2 className="h-4 w-4 text-primary" />
            {t('connectListingsTitle')}
          </DialogTitle>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center py-10 text-muted-foreground">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> {t('loading')}
          </div>
        ) : listings.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t('noUnlinkedListings')}</p>
        ) : (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">{t('connectListingsDesc')}</p>
            <div className="max-h-72 space-y-2 overflow-y-auto">
              {listings.map((l) => {
                const st = selected[l.id] ?? { checked: false, stock: '1', cost: '', sku: '' };
                return (
                  <div
                    key={l.id}
                    className="space-y-2 rounded-lg border border-border bg-card p-3"
                  >
                    <label className="flex items-center gap-2 text-sm font-medium">
                      <input
                        type="checkbox"
                        checked={st.checked}
                        onChange={(e) =>
                          setSelected((p) => ({ ...p, [l.id]: { ...st, checked: e.target.checked } }))
                        }
                      />
                      <span className="flex-1 truncate">{l.title}</span>
                      <span className="text-primary">{formatRWF(l.price, locale)}</span>
                    </label>
                    {st.checked && (
                      <div className="grid grid-cols-3 gap-2 pl-6">
                        <div>
                          <Label className="text-[11px]">{t('availableQty')}</Label>
                          <Input
                            type="number"
                            min={0}
                            value={st.stock}
                            onChange={(e) =>
                              setSelected((p) => ({ ...p, [l.id]: { ...st, stock: e.target.value } }))
                            }
                          />
                        </div>
                        <div>
                          <Label className="text-[11px]">{t('purchaseCostRwf')}</Label>
                          <Input
                            type="number"
                            min={0}
                            placeholder={t('optional')}
                            value={st.cost}
                            onChange={(e) =>
                              setSelected((p) => ({ ...p, [l.id]: { ...st, cost: e.target.value } }))
                            }
                          />
                        </div>
                        <div>
                          <Label className="text-[11px]">{t('sku')}</Label>
                          <Input
                            placeholder={t('optional')}
                            value={st.sku}
                            onChange={(e) =>
                              setSelected((p) => ({ ...p, [l.id]: { ...st, sku: e.target.value } }))
                            }
                          />
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                {t('cancel')}
              </Button>
              <Button type="button" onClick={submit} disabled={saving}>
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                {t('connectSelectedBtn')}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
