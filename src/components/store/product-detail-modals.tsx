'use client';

import { useState, useEffect } from 'react';
import {
  PackagePlus,
  Loader2,
  Plus,
  Trash2,
  Megaphone,
  History,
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
import { formatRWF, timeAgo } from '@/lib/utils';
import type { StoreCategoryOption } from './product-entry-modals';

export type ManagedStoreProduct = {
  id: string;
  name: string;
  description: string | null;
  sku: string | null;
  barcode: string | null;
  sellingPrice: number;
  costPrice: number | null;
  physicalStock: number;
  reservedStock: number;
  availableStock: number;
  lowStockThreshold: number | null;
  effectiveThreshold: number;
  isLowStock: boolean;
  isOutOfStock: boolean;
  visibility: 'PRIVATE' | 'STORE_CATALOG' | 'MARKETPLACE';
  hasVariants: boolean;
  photoUrls: string[];
  categoryId: string | null;
  category: { id: string; slug: string; nameEn: string } | null;
  listingId: string | null;
  listing: { id: string; status: string; title: string } | null;
  variants: Array<{
    id: string;
    name: string;
    sku: string | null;
    barcode: string | null;
    sellingPrice: number | null;
    costPrice: number | null;
    physicalStock: number;
    reservedStock: number;
    availableStock: number;
  }>;
};

/* -------------------------------------------------------------------------- */
/* 1. Add Stock (Restock) Dialog                                              */
/* -------------------------------------------------------------------------- */

export function AddStockDialog({
  product,
  onClose,
  onSaved,
}: {
  product: ManagedStoreProduct | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations('storeMgmt');
  const { toast } = useToast();
  const [variantId, setVariantId] = useState('');
  const [quantity, setQuantity] = useState('10');
  const [unitCost, setUnitCost] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [supplierContact, setSupplierContact] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [updateCurrentCost, setUpdateCurrentCost] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!product) return;
    setVariantId(product.hasVariants ? (product.variants[0]?.id ?? '') : '');
    setUnitCost(product.costPrice ? String(Math.round(product.costPrice / 100)) : '');
    setQuantity('10');
    setSupplierName('');
    setSupplierContact('');
    setReference('');
    setNote('');
  }, [product]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!product) return;
    setBusy(true);
    try {
      await apiFetch('/api/store/restocks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productId: product.id,
          variantId: product.hasVariants && variantId ? variantId : null,
          quantity: Number(quantity),
          unitCostFrancs: Number(unitCost || 0),
          supplierName: supplierName.trim() || undefined,
          supplierContact: supplierContact.trim() || undefined,
          reference: reference.trim() || undefined,
          note: note.trim() || undefined,
          updateCurrentCost,
        }),
      });
      toast(t('restockSaved'), 'success');
      onClose();
      onSaved();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Restock failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={Boolean(product)} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <PackagePlus className="h-4 w-4 text-primary" />
            {t('addStockTitle')} — {product?.name}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          {product?.hasVariants && product.variants.length > 0 && (
            <div className="space-y-1">
              <Label>{t('variantLabel')}</Label>
              <Select value={variantId} onChange={(e) => setVariantId(e.target.value)}>
                {product.variants.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({t('qtyShort')}: {v.physicalStock})
                  </option>
                ))}
              </Select>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="rs-qty">{t('qtyReceived')} *</Label>
              <Input
                id="rs-qty"
                type="number"
                min={1}
                required
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rs-cost">{t('unitCostRwf')} *</Label>
              <Input
                id="rs-cost"
                type="number"
                min={0}
                required
                value={unitCost}
                onChange={(e) => setUnitCost(e.target.value)}
                placeholder="12000"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="rs-sup">{t('supplierName')}</Label>
              <Input
                id="rs-sup"
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
                placeholder={t('optional')}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="rs-ref">{t('referenceNo')}</Label>
              <Input
                id="rs-ref"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="INV-104"
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="rs-note">{t('note')}</Label>
            <Input id="rs-note" value={note} onChange={(e) => setNote(e.target.value)} />
          </div>

          <label className="flex items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={updateCurrentCost}
              onChange={(e) => setUpdateCurrentCost(e.target.checked)}
            />
            {t('updateCurrentCostCheck')}
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              {t('confirmRestock')}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. Edit Product / Variants / Promote to Marketplace Dialog                 */
/* -------------------------------------------------------------------------- */

type VariantDraft = {
  id?: string;
  name: string;
  sellingPriceFrancs: string;
  costPriceFrancs: string;
  physicalStock: string;
  sku: string;
};

export function EditProductDialog({
  product,
  categories,
  onClose,
  onSaved,
  onRequestDelete,
}: {
  product: ManagedStoreProduct | null;
  categories: StoreCategoryOption[];
  onClose: () => void;
  onSaved: () => void;
  onRequestDelete?: (product: ManagedStoreProduct) => void;
}) {
  const t = useTranslations('storeMgmt');
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [sellingPrice, setSellingPrice] = useState('');
  const [costPrice, setCostPrice] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [lowThreshold, setLowThreshold] = useState('');
  const [visibility, setVisibility] = useState<'PRIVATE' | 'STORE_CATALOG' | 'MARKETPLACE'>('STORE_CATALOG');
  const [description, setDescription] = useState('');
  const [photoUrls, setPhotoUrls] = useState<string[]>([]);
  const [variants, setVariants] = useState<VariantDraft[]>([]);
  const [adjustVariantId, setAdjustVariantId] = useState('');
  const [adjustDelta, setAdjustDelta] = useState('');
  const [adjustType, setAdjustType] = useState<'MANUAL_ADJUST' | 'DAMAGE'>('MANUAL_ADJUST');
  const [adjustNote, setAdjustNote] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!product) return;
    setName(product.name);
    setSellingPrice(String(Math.round(product.sellingPrice / 100)));
    setCostPrice(product.costPrice ? String(Math.round(product.costPrice / 100)) : '');
    setCategoryId(product.categoryId ?? '');
    setSku(product.sku ?? '');
    setBarcode(product.barcode ?? '');
    setLowThreshold(product.lowStockThreshold != null ? String(product.lowStockThreshold) : '');
    setVisibility(product.visibility);
    setDescription(product.description ?? '');
    setPhotoUrls(product.photoUrls ?? []);
    setAdjustVariantId(product.hasVariants ? (product.variants[0]?.id ?? '') : '');
    setAdjustDelta('');
    setAdjustNote('');
    setVariants(
      product.variants.map((v) => ({
        id: v.id,
        name: v.name,
        sellingPriceFrancs: v.sellingPrice ? String(Math.round(v.sellingPrice / 100)) : '',
        costPriceFrancs: v.costPrice ? String(Math.round(v.costPrice / 100)) : '',
        physicalStock: String(v.physicalStock),
        sku: v.sku ?? '',
      }))
    );
  }, [product]);

  async function saveChanges(promote = false) {
    if (!product) return;
    setBusy(true);
    try {
      const cleanedVariants = variants
        .filter((v) => v.name.trim())
        .map((v) => ({
          ...(v.id ? { id: v.id } : {}),
          name: v.name.trim(),
          sellingPriceFrancs: v.sellingPriceFrancs.trim() ? Number(v.sellingPriceFrancs) : null,
          costPriceFrancs: v.costPriceFrancs.trim() ? Number(v.costPriceFrancs) : null,
          physicalStock: Math.max(0, Number(v.physicalStock || 0)),
          sku: v.sku.trim() || null,
        }));

      await apiFetch(`/api/store/products/${product.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          sellingPriceFrancs: Number(sellingPrice),
          costPriceFrancs: costPrice.trim() ? Number(costPrice) : null,
          categoryId: categoryId || null,
          sku: sku.trim() || null,
          barcode: barcode.trim() || null,
          lowStockThreshold: lowThreshold.trim() ? Number(lowThreshold) : null,
          visibility: promote ? 'MARKETPLACE' : visibility,
          description: description.trim() || null,
          photoUrls,
          hasVariants: cleanedVariants.length > 0,
          variants: cleanedVariants,
          ...(adjustDelta.trim() && Number(adjustDelta) !== 0
            ? {
                adjustStockDelta: Number(adjustDelta),
                adjustVariantId:
                  product.hasVariants && adjustVariantId ? adjustVariantId : null,
                adjustType,
                adjustNote: adjustNote.trim() || undefined,
              }
            : {}),
          ...(promote ? { promoteToMarketplace: { condition: 'NEW' } } : {}),
        }),
      });
      toast(promote ? t('promotedSuccess') : t('productUpdated'), 'success');
      onClose();
      onSaved();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Update failed', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={Boolean(product)} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t('editProductTitle')}</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1 sm:col-span-2">
              <Label>{t('productName')}</Label>
              <Input value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>{t('sellingPriceRwf')}</Label>
              <Input type="number" min={0} value={sellingPrice} onChange={(e) => setSellingPrice(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>{t('purchaseCostRwf')}</Label>
              <Input type="number" min={0} value={costPrice} onChange={(e) => setCostPrice(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>{t('category')}</Label>
              <Select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">{t('noCategory')}</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1">
              <Label>{t('visibility')}</Label>
              <Select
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
              <Label>{t('sku')}</Label>
              <Input value={sku} onChange={(e) => setSku(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>{t('barcode')}</Label>
              <Input value={barcode} onChange={(e) => setBarcode(e.target.value)} />
            </div>
            <div className="space-y-1">
              <Label>{t('lowStockThreshold')}</Label>
              <Input type="number" min={0} value={lowThreshold} onChange={(e) => setLowThreshold(e.target.value)} />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label>{t('description')}</Label>
              <Textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} />
            </div>
            <div className="space-y-1 sm:col-span-2">
              <Label>{t('photosOptionalLabel')}</Label>
              <ImageUploader value={photoUrls} onChange={setPhotoUrls} max={6} />
            </div>
          </div>

          {/* Optional Variants */}
          <div className="space-y-2 rounded-lg border border-border p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {t('variantsSection')}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() =>
                  setVariants((p) => [
                    ...p,
                    { name: '', sellingPriceFrancs: '', costPriceFrancs: '', physicalStock: '0', sku: '' },
                  ])
                }
              >
                <Plus className="h-3.5 w-3.5" /> {t('addVariant')}
              </Button>
            </div>
            {variants.length === 0 ? (
              <p className="text-xs text-muted-foreground">{t('noVariantsHint')}</p>
            ) : (
              <div className="space-y-2">
                {variants.map((v, idx) => (
                  <div key={idx} className="grid grid-cols-12 items-center gap-2">
                    <Input
                      className="col-span-5"
                      placeholder="e.g. 128GB / XL"
                      value={v.name}
                      onChange={(e) =>
                        setVariants((p) =>
                          p.map((row, i) => (i === idx ? { ...row, name: e.target.value } : row))
                        )
                      }
                    />
                    <Input
                      className="col-span-3"
                      type="number"
                      min={0}
                      placeholder={t('priceShort')}
                      value={v.sellingPriceFrancs}
                      onChange={(e) =>
                        setVariants((p) =>
                          p.map((row, i) =>
                            i === idx ? { ...row, sellingPriceFrancs: e.target.value } : row
                          )
                        )
                      }
                    />
                    <Input
                      className="col-span-3"
                      type="number"
                      min={0}
                      disabled={Boolean(v.id)}
                      placeholder={t('qtyShort')}
                      value={v.physicalStock}
                      onChange={(e) =>
                        setVariants((p) =>
                          p.map((row, i) =>
                            i === idx ? { ...row, physicalStock: e.target.value } : row
                          )
                        )
                      }
                    />
                    <button
                      type="button"
                      onClick={() => setVariants((p) => p.filter((_, i) => i !== idx))}
                      className="col-span-1 flex justify-center text-destructive"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Manual stock adjustment (supports both simple products & individual variants) */}
          <div className="space-y-2 rounded-lg border border-border bg-secondary/20 p-3">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t('manualAdjustmentSection')}
            </span>
            {product?.hasVariants && product.variants.length > 0 && (
              <Select value={adjustVariantId} onChange={(e) => setAdjustVariantId(e.target.value)}>
                {product.variants.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({t('qtyShort')}: {v.physicalStock})
                  </option>
                ))}
              </Select>
            )}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Input
                type="number"
                placeholder="+5 / -2"
                value={adjustDelta}
                onChange={(e) => setAdjustDelta(e.target.value)}
              />
              <Select
                value={adjustType}
                onChange={(e) => setAdjustType(e.target.value as 'MANUAL_ADJUST' | 'DAMAGE')}
              >
                <option value="MANUAL_ADJUST">{t('adjCorrection')}</option>
                <option value="DAMAGE">{t('adjDamaged')}</option>
              </Select>
              <Input
                placeholder={t('reason')}
                value={adjustNote}
                onChange={(e) => setAdjustNote(e.target.value)}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <div className="flex flex-wrap items-center gap-2">
              {!product?.listingId ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => saveChanges(true)}
                  disabled={busy}
                >
                  <Megaphone className="h-4 w-4" /> {t('promoteToMarketplaceBtn')}
                </Button>
              ) : (
                <Badge variant="success">{t('linkedToMarketplace')}</Badge>
              )}
              {product && onRequestDelete && (
                <Button
                  type="button"
                  variant="outline"
                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => {
                    onClose();
                    onRequestDelete(product);
                  }}
                  disabled={busy}
                >
                  <Trash2 className="h-4 w-4" /> {t('deleteProductBtn')}
                </Button>
              )}
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={onClose}>
                {t('cancel')}
              </Button>
              <Button type="button" onClick={() => saveChanges(false)} disabled={busy}>
                {busy && <Loader2 className="h-4 w-4 animate-spin" />}
                {t('saveChanges')}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* 3. Stock Movement Audit Dialog                                             */
/* -------------------------------------------------------------------------- */

type MovementRow = {
  id: string;
  type: string;
  quantityDelta: number;
  beforePhysical: number;
  afterPhysical: number;
  beforeReserved: number;
  afterReserved: number;
  unitCost: number | null;
  note: string | null;
  createdAt: string;
  product: { name: string };
  variant: { name: string } | null;
  actor: { fullName: string } | null;
};

export function MovementsDialog({
  productId,
  productName,
  open,
  onClose,
}: {
  productId?: string | null;
  productName?: string;
  open: boolean;
  onClose: () => void;
}) {
  const t = useTranslations('storeMgmt');
  const locale = useLocale();
  const [rows, setRows] = useState<MovementRow[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    const qs = productId ? `?productId=${encodeURIComponent(productId)}` : '';
    apiFetch<{ movements: MovementRow[] }>(`/api/store/movements${qs}`)
      .then((res) => setRows(res.data.movements))
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [open, productId]);

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <History className="h-4 w-4 text-primary" />
            {t('stockHistoryTitle')} {productName ? `— ${productName}` : ''}
          </DialogTitle>
        </DialogHeader>
        {loading ? (
          <div className="flex items-center justify-center py-8 text-muted-foreground">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> {t('loading')}
          </div>
        ) : rows.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t('noMovements')}</p>
        ) : (
          <div className="max-h-96 divide-y divide-border overflow-y-auto text-xs">
            {rows.map((m) => (
              <div key={m.id} className="flex items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="outline" className="text-[10px]">
                      {m.type}
                    </Badge>
                    <span className="font-medium text-foreground">
                      {m.product.name}
                      {m.variant ? ` (${m.variant.name})` : ''}
                    </span>
                  </div>
                  <p className="mt-0.5 text-muted-foreground">
                    {m.note || '—'} · {m.actor?.fullName ?? 'System'} · {timeAgo(m.createdAt, locale)}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p
                    className={
                      m.quantityDelta > 0
                        ? 'font-bold text-success'
                        : m.quantityDelta < 0
                          ? 'font-bold text-destructive'
                          : 'font-semibold text-muted-foreground'
                    }
                  >
                    {m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta}
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Phys: {m.beforePhysical}→{m.afterPhysical} · Res: {m.beforeReserved}→{m.afterReserved}
                  </p>
                  {m.unitCost != null && (
                    <p className="text-[10px] text-muted-foreground">
                      {t('costLabel')}: {formatRWF(m.unitCost, locale)}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
