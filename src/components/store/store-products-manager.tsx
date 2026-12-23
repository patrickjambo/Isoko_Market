'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import Image from 'next/image';
import {
  Plus,
  Table2,
  Upload,
  Link2,
  Search,
  Package,
  PackagePlus,
  Pencil,
  History,
  Loader2,
  ChevronLeft,
  ChevronRight,
  Tag,
  Trash2,
} from 'lucide-react';
import { useTranslations, useLocale } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useToast } from '@/components/ui/toast';
import { apiFetch } from '@/lib/admin-client';
import { formatRWF } from '@/lib/utils';
import {
  QuickAddProductDialog,
  BulkAddProductDialog,
  SpreadsheetImportDialog,
  ConnectListingsDialog,
  type StoreCategoryOption,
} from './product-entry-modals';
import {
  AddStockDialog,
  EditProductDialog,
  MovementsDialog,
  type ManagedStoreProduct,
} from './product-detail-modals';

export function StoreProductsManager({ categories }: { categories: StoreCategoryOption[] }) {
  const t = useTranslations('storeMgmt');
  const locale = useLocale();
  const searchParams = useSearchParams();
  const { toast } = useToast();

  const [products, setProducts] = useState<ManagedStoreProduct[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);

  const [q, setQ] = useState('');
  const [stockFilter, setStockFilter] = useState(searchParams.get('stock') ?? 'all');
  const [categoryId, setCategoryId] = useState('');
  const [visibility, setVisibility] = useState('');

  const [quickOpen, setQuickOpen] = useState(searchParams.get('action') === 'quick-add');
  const [bulkOpen, setBulkOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [connectOpen, setConnectOpen] = useState(searchParams.get('action') === 'connect');

  const [restockTarget, setRestockTarget] = useState<ManagedStoreProduct | null>(null);
  const handledRestockIdRef = useRef<string | null>(null);
  const [editTarget, setEditTarget] = useState<ManagedStoreProduct | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ManagedStoreProduct | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [movementsTarget, setMovementsTarget] = useState<{ open: boolean; productId?: string; name?: string }>({
    open: false,
  });

  const loadProducts = useCallback(async () => {
    setLoading(true);
    try {
      const sp = new URLSearchParams();
      if (q.trim()) sp.set('q', q.trim());
      if (stockFilter && stockFilter !== 'all') sp.set('stock', stockFilter);
      if (categoryId) sp.set('categoryId', categoryId);
      if (visibility) sp.set('visibility', visibility);
      sp.set('page', String(page));
      sp.set('pageSize', '25');

      const res = await apiFetch<{
        products: ManagedStoreProduct[];
        defaultThreshold: number;
      }>(`/api/store/products?${sp.toString()}`);

      setProducts(res.data.products);
      setTotal(Number(res.meta?.total ?? res.data.products.length));
      setTotalPages(Number(res.meta?.totalPages ?? 1));

      const restockId = searchParams.get('restockId');
      if (restockId && handledRestockIdRef.current !== restockId) {
        const hit = res.data.products.find((p) => p.id === restockId);
        if (hit) {
          handledRestockIdRef.current = restockId;
          setRestockTarget(hit);
        }
      }
    } catch {
      // handled gracefully
    } finally {
      setLoading(false);
    }
  }, [q, stockFilter, categoryId, visibility, page, searchParams]);

  useEffect(() => {
    const handle = setTimeout(() => {
      void loadProducts();
    }, 180);
    return () => clearTimeout(handle);
  }, [loadProducts]);

  return (
    <div className="space-y-4">
      {/* Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => setQuickOpen(true)}>
            <Plus className="h-4 w-4" /> {t('quickAddBtn')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setBulkOpen(true)}>
            <Table2 className="h-4 w-4" /> {t('bulkAddBtn')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}>
            <Upload className="h-4 w-4" /> {t('importBtn')}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setConnectOpen(true)}>
            <Link2 className="h-4 w-4" /> {t('connectBtn')}
          </Button>
        </div>

        <Button
          size="sm"
          variant="ghost"
          onClick={() => setMovementsTarget({ open: true })}
        >
          <History className="h-4 w-4" /> {t('movementLogBtn')}
        </Button>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            placeholder={t('searchProductsPlaceholder')}
            className="pl-9"
          />
        </div>
        <Select
          value={stockFilter}
          onChange={(e) => {
            setStockFilter(e.target.value);
            setPage(1);
          }}
        >
          <option value="all">{t('filterAllStock')}</option>
          <option value="in_stock">{t('filterInStock')}</option>
          <option value="low_stock">{t('filterLowStock')}</option>
          <option value="out_of_stock">{t('filterOutOfStock')}</option>
        </Select>
        <Select
          value={visibility}
          onChange={(e) => {
            setVisibility(e.target.value);
            setPage(1);
          }}
        >
          <option value="">{t('filterAllVisibility')}</option>
          <option value="STORE_CATALOG">{t('visStoreCatalog')}</option>
          <option value="MARKETPLACE">{t('visMarketplace')}</option>
          <option value="PRIVATE">{t('visPrivate')}</option>
        </Select>
        <Select
          value={categoryId}
          onChange={(e) => {
            setCategoryId(e.target.value);
            setPage(1);
          }}
        >
          <option value="">{t('filterAllCategories')}</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      </div>

      {/* Inventory Table / Mobile List */}
      {loading ? (
        <div className="flex items-center justify-center py-12 text-muted-foreground">
          <Loader2 className="mr-2 h-5 w-5 animate-spin" /> {t('loading')}
        </div>
      ) : products.length === 0 ? (
        <Card className="p-8 text-center">
          <p className="font-medium">{t('noProductsYet')}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t('noProductsHint')}</p>
          <div className="mt-4 flex justify-center gap-2">
            <Button size="sm" onClick={() => setQuickOpen(true)}>
              <Plus className="h-4 w-4" /> {t('quickAddBtn')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}>
              <Upload className="h-4 w-4" /> {t('importBtn')}
            </Button>
          </div>
        </Card>
      ) : (
        <>
          <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {products.map((p) => {
              const photo = p.photoUrls[0];
              return (
                <div
                  key={p.id}
                  className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="relative flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border bg-secondary/50 text-muted-foreground">
                      {photo ? (
                        <Image src={photo} alt={p.name} fill sizes="48px" className="object-cover" />
                      ) : (
                        <Package className="h-5 w-5" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate font-semibold text-foreground">{p.name}</span>
                        <Badge variant="outline" className="text-[10px]">
                          {p.visibility === 'MARKETPLACE'
                            ? t('visMarketplaceShort')
                            : p.visibility === 'STORE_CATALOG'
                              ? t('visStoreShort')
                              : t('visPrivateShort')}
                        </Badge>
                        {p.hasVariants && (
                          <Badge variant="secondary" className="text-[10px]">
                            {p.variants.length} {t('optionsLabel')}
                          </Badge>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                        <span className="font-semibold text-primary">
                          {formatRWF(p.sellingPrice, locale)}
                        </span>
                        {p.costPrice != null && (
                          <span>
                            {t('costLabel')}: {formatRWF(p.costPrice, locale)}
                          </span>
                        )}
                        {p.sku && <span>SKU: {p.sku}</span>}
                        {p.category && (
                          <span className="inline-flex items-center gap-0.5">
                            <Tag className="h-3 w-3" /> {p.category.nameEn}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Stock breakdown + actions */}
                  <div className="flex flex-wrap items-center justify-between gap-3 sm:justify-end">
                    <div className="text-left text-xs sm:text-right">
                      <div className="flex items-center gap-1.5 sm:justify-end">
                        {p.isOutOfStock ? (
                          <Badge variant="destructive">{t('outOfStockTag')}</Badge>
                        ) : p.isLowStock ? (
                          <Badge variant="accent">
                            {p.availableStock} {t('availableShort')} ({t('lowTag')})
                          </Badge>
                        ) : (
                          <Badge variant="success">
                            {p.availableStock} {t('availableShort')}
                          </Badge>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {t('stockBreakdown', {
                          physical: p.physicalStock,
                          reserved: p.reservedStock,
                        })}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setRestockTarget(p)}
                        title={t('restock')}
                      >
                        <PackagePlus className="h-3.5 w-3.5" />
                        <span className="hidden md:inline">{t('restock')}</span>
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setEditTarget(p)}
                        title={t('edit')}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                        <span className="hidden md:inline">{t('edit')}</span>
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          setMovementsTarget({ open: true, productId: p.id, name: p.name })
                        }
                        title={t('stockHistoryTitle')}
                        aria-label={t('stockHistoryTitle')}
                      >
                        <History className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => setDeleteTarget(p)}
                        title={t('deleteProductBtn')}
                        aria-label={t('deleteProductBtn')}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{t('paginationSummary', { total, page, totalPages })}</span>
              <div className="flex gap-1.5">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      {/* Dialogs */}
      <QuickAddProductDialog
        open={quickOpen}
        onOpenChange={setQuickOpen}
        categories={categories}
        onCreated={loadProducts}
      />
      <BulkAddProductDialog
        open={bulkOpen}
        onOpenChange={setBulkOpen}
        categories={categories}
        onCreated={loadProducts}
      />
      <SpreadsheetImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={loadProducts}
      />
      <ConnectListingsDialog
        open={connectOpen}
        onOpenChange={setConnectOpen}
        onConnected={loadProducts}
      />
      <AddStockDialog
        product={restockTarget}
        onClose={() => setRestockTarget(null)}
        onSaved={loadProducts}
      />
      <EditProductDialog
        product={editTarget}
        categories={categories}
        onClose={() => setEditTarget(null)}
        onSaved={loadProducts}
        onRequestDelete={(prod) => setDeleteTarget(prod)}
      />
      <MovementsDialog
        productId={movementsTarget.productId}
        productName={movementsTarget.name}
        open={movementsTarget.open}
        onClose={() => setMovementsTarget({ open: false })}
      />
      <Dialog open={Boolean(deleteTarget)} onOpenChange={(v) => !v && !deleting && setDeleteTarget(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('deleteProductConfirmTitle')}</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {t('deleteProductConfirmBody', { name: deleteTarget?.name ?? '' })}
            </p>
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
              >
                {t('cancel')}
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={deleting}
                onClick={async () => {
                  if (!deleteTarget) return;
                  setDeleting(true);
                  try {
                    await apiFetch(`/api/store/products/${deleteTarget.id}`, {
                      method: 'DELETE',
                    });
                    toast(t('productDeletedMsg'), 'success');
                    setDeleteTarget(null);
                    await loadProducts();
                  } catch (err) {
                    toast(err instanceof Error ? err.message : 'Failed to delete product', 'error');
                  } finally {
                    setDeleting(false);
                  }
                }}
              >
                {deleting && <Loader2 className="h-4 w-4 animate-spin" />}
                {deleting ? t('deletingLabel') : t('deleteProductBtn')}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
