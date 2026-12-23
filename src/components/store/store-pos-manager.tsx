'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Search,
  ScanBarcode,
  Plus,
  Minus,
  Trash2,
  Printer,
  Share2,
  RotateCcw,
  UserPlus,
  Loader2,
  CheckCircle2,
  CreditCard,
} from 'lucide-react';
import { useTranslations, useLocale } from 'next-intl';
import { useSearchParams } from 'next/navigation';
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
import { formatRWF, timeAgo, cn } from '@/lib/utils';
import type { StoreCategoryOption } from './product-entry-modals';
import type { ManagedStoreProduct } from './product-detail-modals';

type CustomerOption = {
  id: string;
  name: string;
  phone: string | null;
  outstandingBalance: number;
};

type CartItem = {
  key: string;
  productId: string;
  variantId: string | null;
  name: string;
  variantName: string | null;
  maxStock: number;
  listedUnitFrancs: number;
  unitPriceFrancs: number;
  discountFrancs: number;
  quantity: number;
};

type PaymentLine = {
  id: string;
  method: 'CASH' | 'MTN_MOMO' | 'AIRTEL_MONEY' | 'BANK_TRANSFER' | 'CARD' | 'OTHER';
  amountFrancs: string;
  reference: string;
};

type SaleHistoryRow = {
  id: string;
  receiptNumber: string;
  source: string;
  totalAmount: number;
  paidAmount: number;
  discountAmount: number;
  paymentStatus: string;
  dueDate: string | null;
  soldAt: string;
  customer: { id: string; name: string; phone: string | null } | null;
  performedBy: { fullName: string } | null;
  items: Array<{
    id: string;
    productId: string | null;
    variantId: string | null;
    productName: string;
    variantName: string | null;
    quantity: number;
    unitPrice: number;
    lineTotal: number;
  }>;
  payments: Array<{
    id: string;
    amount: number;
    method: string;
    isRefund: boolean;
    reference: string | null;
    paidAt: string;
  }>;
};

type ReturnRow = {
  id: string;
  reason: string;
  resolution: string;
  refundAmount: number;
  createdAt: string;
  sale: { receiptNumber: string; customer: { name: string } | null } | null;
  items: Array<{
    id: string;
    productName: string;
    quantity: number;
    condition: string;
    restocked: boolean;
  }>;
};

export function StorePosManager({ categories }: { categories: StoreCategoryOption[] }) {
  const t = useTranslations('storeMgmt');
  const locale = useLocale();
  const { toast } = useToast();
  const searchParams = useSearchParams();

  const [tab, setTab] = useState<'pos' | 'history'>(
    searchParams.get('tab') === 'history' ? 'history' : 'pos'
  );

  useEffect(() => {
    const requested = searchParams.get('tab');
    if (requested === 'history' || requested === 'pos') {
      setTab(requested);
    }
  }, [searchParams]);
  const [products, setProducts] = useState<ManagedStoreProduct[]>([]);
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(true);

  // POS Catalog Search
  const [q, setQ] = useState('');
  const [categoryId, setCategoryId] = useState('');

  // Variant Picker Modal
  const [variantModalProduct, setVariantModalProduct] = useState<ManagedStoreProduct | null>(null);

  // Camera Scanner Modal
  const [scannerOpen, setScannerOpen] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  // POS Cart & Payments
  const [cart, setCart] = useState<CartItem[]>([]);
  const [cartDiscountFrancs, setCartDiscountFrancs] = useState('0');
  const [customerId, setCustomerId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [notes, setNotes] = useState('');
  const [paymentMode, setPaymentMode] = useState<'full' | 'split' | 'credit'>('full');
  const [singleMethod, setSingleMethod] = useState<PaymentLine['method']>('CASH');
  const [singleRef, setSingleRef] = useState('');
  const [splitLines, setSplitLines] = useState<PaymentLine[]>([
    { id: '1', method: 'CASH', amountFrancs: '', reference: '' },
  ]);
  const [submittingSale, setSubmittingSale] = useState(false);

  // Inline Quick Customer
  const [newCustomerOpen, setNewCustomerOpen] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');

  // Receipt Modal
  const [receiptSale, setReceiptSale] = useState<SaleHistoryRow | null>(null);

  // Sales History & Returns
  const [sales, setSales] = useState<SaleHistoryRow[]>([]);
  const [returnsList, setReturnsList] = useState<ReturnRow[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [returnTargetSale, setReturnTargetSale] = useState<SaleHistoryRow | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [returnCondition, setReturnCondition] = useState<'RESALABLE' | 'DAMAGED' | 'INSPECTION_REQUIRED'>('RESALABLE');
  const [returnResolution, setReturnResolution] = useState<'REFUND' | 'EXCHANGE' | 'CREDIT'>('REFUND');
  const [returnRefundMethod, setReturnRefundMethod] = useState<PaymentLine['method']>('CASH');
  const [returnQtyMap, setReturnQtyMap] = useState<Record<string, number>>({});
  const [returnRefundMap, setReturnRefundMap] = useState<Record<string, string>>({});

  const loadPosCatalog = useCallback(async () => {
    setLoadingProducts(true);
    try {
      const sp = new URLSearchParams({ stock: 'in_stock', pageSize: '100' });
      if (q.trim()) sp.set('q', q.trim());
      if (categoryId) sp.set('categoryId', categoryId);
      const [prodRes, custRes] = await Promise.all([
        apiFetch<{ products: ManagedStoreProduct[] }>(`/api/store/products?${sp.toString()}`),
        apiFetch<{ customers: CustomerOption[] }>('/api/store/customers'),
      ]);
      setProducts(prodRes.data.products);
      setCustomers(custRes.data.customers);
    } catch {
      // ignore
    } finally {
      setLoadingProducts(false);
    }
  }, [q, categoryId]);

  const loadHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const [salesRes, retRes] = await Promise.all([
        apiFetch<{ sales: SaleHistoryRow[] }>('/api/store/sales?pageSize=40'),
        apiFetch<{ returns: ReturnRow[] }>('/api/store/returns'),
      ]);
      setSales(salesRes.data.sales);
      setReturnsList(retRes.data.returns);
    } catch {
      // ignore
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    const tmr = setTimeout(() => {
      void loadPosCatalog();
    }, 150);
    return () => clearTimeout(tmr);
  }, [loadPosCatalog]);

  useEffect(() => {
    if (tab === 'history') void loadHistory();
  }, [tab, loadHistory]);

  function addItemToCart(
    product: ManagedStoreProduct,
    variant: ManagedStoreProduct['variants'][number] | null
  ) {
    const avail = variant ? variant.availableStock : product.availableStock;
    if (avail <= 0) {
      toast(t('outOfStockTag'), 'error');
      return;
    }
    const key = variant ? `${product.id}:${variant.id}` : product.id;
    const unitFrancs = Math.round((variant?.sellingPrice ?? product.sellingPrice) / 100);

    setCart((prev) => {
      const existing = prev.find((c) => c.key === key);
      if (existing) {
        if (existing.quantity >= avail) {
          toast(t('maxStockReached'), 'error');
          return prev;
        }
        return prev.map((c) => (c.key === key ? { ...c, quantity: c.quantity + 1 } : c));
      }
      return [
        ...prev,
        {
          key,
          productId: product.id,
          variantId: variant?.id ?? null,
          name: product.name,
          variantName: variant?.name ?? null,
          maxStock: avail,
          listedUnitFrancs: unitFrancs,
          unitPriceFrancs: unitFrancs,
          discountFrancs: 0,
          quantity: 1,
        },
      ];
    });
  }

  function handleProductTap(p: ManagedStoreProduct) {
    if (p.hasVariants && p.variants.length > 0) {
      setVariantModalProduct(p);
    } else {
      addItemToCart(p, null);
    }
  }

  // Handle instant barcode/SKU Enter lookup across local & full server catalog (>100 SKUs)
  async function handleBarcodeHit(code: string) {
    const clean = code.trim().toLowerCase();
    if (!clean) return;

    const matchProduct = (list: ManagedStoreProduct[]) =>
      list.find(
        (p) =>
          p.barcode?.toLowerCase() === clean ||
          p.sku?.toLowerCase() === clean ||
          p.variants.some((v) => v.barcode?.toLowerCase() === clean || v.sku?.toLowerCase() === clean)
      );

    let hit = matchProduct(products);
    if (!hit) {
      try {
        const res = await apiFetch<{ products: ManagedStoreProduct[] }>(
          `/api/store/products?q=${encodeURIComponent(code.trim())}&stock=in_stock&pageSize=20`
        );
        hit = matchProduct(res.data.products) ?? res.data.products[0];
      } catch {
        hit = undefined;
      }
    }

    if (hit) {
      const matchedVar =
        hit.variants.find(
          (v) => v.barcode?.toLowerCase() === clean || v.sku?.toLowerCase() === clean
        ) ?? null;
      if (hit.hasVariants && !matchedVar) setVariantModalProduct(hit);
      else addItemToCart(hit, matchedVar);
      setQ('');
    } else {
      toast(t('posNoMatchingProducts'), 'error');
    }
  }

  // Camera BarcodeDetector loop when scanner modal opens
  useEffect(() => {
    if (!scannerOpen) return;
    let cancelled = false;
    let stream: MediaStream | null = null;

    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        if (videoRef.current && !cancelled) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        const Detector = (window as unknown as { BarcodeDetector?: new () => { detect: (el: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>> } }).BarcodeDetector;
        if (!Detector) return;
        const detector = new Detector();
        const tick = async () => {
          if (cancelled || !videoRef.current) return;
          try {
            const codes = await detector.detect(videoRef.current);
            const raw = codes[0]?.rawValue;
            if (raw) {
              setScannerOpen(false);
              setQ(raw);
              void handleBarcodeHit(raw);
              return;
            }
          } catch {
            // ignore frame detection error
          }
          if (!cancelled) requestAnimationFrame(() => void tick());
        };
        requestAnimationFrame(() => void tick());
      } catch {
        toast(t('cameraUnavailable'), 'error');
        setScannerOpen(false);
      }
    }
    void start();
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((tr) => tr.stop());
    };
  }, [scannerOpen]); // eslint-disable-line react-hooks/exhaustive-deps

  const cartSubtotalFrancs = useMemo(
    () =>
      cart.reduce(
        (s, it) => s + Math.max(0, it.unitPriceFrancs * it.quantity - it.discountFrancs),
        0
      ),
    [cart]
  );
  const cartTotalFrancs = Math.max(0, cartSubtotalFrancs - (Number(cartDiscountFrancs) || 0));

  const effectivePayments = useMemo(() => {
    if (paymentMode === 'credit') return [];
    if (paymentMode === 'full') {
      return cartTotalFrancs > 0
        ? [{ amountFrancs: cartTotalFrancs, method: singleMethod, reference: singleRef.trim() || undefined }]
        : [];
    }
    return splitLines
      .map((l) => ({
        amountFrancs: Number(l.amountFrancs || 0),
        method: l.method,
        reference: l.reference.trim() || undefined,
      }))
      .filter((l) => l.amountFrancs > 0);
  }, [paymentMode, cartTotalFrancs, singleMethod, singleRef, splitLines]);

  const paidTotalFrancs = effectivePayments.reduce((s, p) => s + p.amountFrancs, 0);
  const needsCustomer = paidTotalFrancs < cartTotalFrancs;

  async function completeCheckout() {
    if (cart.length === 0) {
      toast(t('posCartEmpty'), 'error');
      return;
    }
    if (needsCustomer && !customerId) {
      toast(t('creditNeedsCustomer'), 'error');
      return;
    }

    setSubmittingSale(true);
    try {
      const { data } = await apiFetch<{ sale: SaleHistoryRow }>('/api/store/sales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customerId: customerId || null,
          items: cart.map((c) => ({
            productId: c.productId,
            variantId: c.variantId,
            quantity: c.quantity,
            unitPriceFrancs: c.unitPriceFrancs,
            discountFrancs: c.discountFrancs,
          })),
          cartDiscountFrancs: Number(cartDiscountFrancs) || 0,
          payments: effectivePayments,
          dueDate: dueDate || null,
          notes: notes.trim() || undefined,
        }),
      });
      toast(t('saleCompletedMsg'), 'success');
      setReceiptSale(data.sale);
      setCart([]);
      setCartDiscountFrancs('0');
      setSingleRef('');
      setDueDate('');
      setNotes('');
      setPaymentMode('full');
      await loadPosCatalog();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Checkout failed', 'error');
    } finally {
      setSubmittingSale(false);
    }
  }

  async function createQuickCustomer(e: React.FormEvent) {
    e.preventDefault();
    try {
      const { data } = await apiFetch<{ customer: CustomerOption }>('/api/store/customers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newCustName, phone: newCustPhone || null }),
      });
      setCustomers((p) => [data.customer, ...p]);
      setCustomerId(data.customer.id);
      setNewCustName('');
      setNewCustPhone('');
      setNewCustomerOpen(false);
      toast(t('customerSaved'), 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to save customer', 'error');
    }
  }

  async function submitReturn() {
    if (!returnTargetSale) return;
    const selectedItems = returnTargetSale.items
      .filter((it) => (returnQtyMap[it.id] ?? 0) > 0 && it.productId)
      .map((it) => ({
        saleItemId: it.id,
        productId: it.productId!,
        variantId: it.variantId,
        quantity: returnQtyMap[it.id]!,
        condition: returnCondition,
        unitRefundFrancs:
          returnResolution === 'EXCHANGE'
            ? 0
            : Math.max(
                0,
                Number(
                  returnRefundMap[it.id] ??
                    Math.round(it.lineTotal / Math.max(1, it.quantity) / 100)
                ) || 0
              ),
      }));
    if (selectedItems.length === 0) {
      toast(t('selectReturnQty'), 'error');
      return;
    }

    try {
      await apiFetch('/api/store/returns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          saleId: returnTargetSale.id,
          reason: returnReason || 'Customer return',
          resolution: returnResolution,
          refundMethod: returnRefundMethod,
          items: selectedItems,
        }),
      });
      toast(t('returnRecordedMsg'), 'success');
      setReturnTargetSale(null);
      setReturnReason('');
      setReturnQtyMap({});
      setReturnRefundMap({});
      await loadHistory();
      await loadPosCatalog();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Return failed', 'error');
    }
  }

  async function inspectReturnItem(itemId: string, outcome: 'RESALABLE' | 'DAMAGED') {
    try {
      await apiFetch(`/api/store/returns/${itemId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ outcome }),
      });
      toast(t('inspectionSavedMsg'), 'success');
      await loadHistory();
      await loadPosCatalog();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Inspection failed', 'error');
    }
  }

  function shareReceiptWhatsapp(sale: SaleHistoryRow) {
    const lines = [
      `Receipt ${sale.receiptNumber}`,
      ...sale.items.map(
        (it) =>
          `- ${it.productName}${it.variantName ? ` (${it.variantName})` : ''} × ${it.quantity}: ${formatRWF(it.lineTotal, locale)}`
      ),
      `Total: ${formatRWF(sale.totalAmount, locale)}`,
      `Paid: ${formatRWF(sale.paidAmount, locale)}`,
      sale.totalAmount > sale.paidAmount
        ? `Balance: ${formatRWF(sale.totalAmount - sale.paidAmount, locale)}`
        : 'Status: PAID',
    ].join('\n');
    const url = `https://wa.me/?text=${encodeURIComponent(lines)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  return (
    <div className="space-y-4">
      {/* Sub-mode switcher: Fast Checkout vs Sales & Returns History */}
      <div className="flex gap-2">
        <Button
          size="sm"
          variant={tab === 'pos' ? 'default' : 'outline'}
          onClick={() => setTab('pos')}
        >
          {t('posTabCheckout')}
        </Button>
        <Button
          size="sm"
          variant={tab === 'history' ? 'default' : 'outline'}
          onClick={() => setTab('history')}
        >
          {t('posTabHistory')}
        </Button>
      </div>

      {tab === 'pos' ? (
        <div className="grid gap-4 lg:grid-cols-12">
          {/* Left: Product Picker (7 cols) */}
          <div className="min-w-0 space-y-3 lg:col-span-7">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleBarcodeHit(q);
                    }
                  }}
                  placeholder={t('posSearchPlaceholder')}
                  className="pl-9"
                />
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={() => setScannerOpen(true)}
                title={t('scanBarcodeBtn')}
              >
                <ScanBarcode className="h-4 w-4" />
                <span className="hidden sm:inline">{t('scanBarcodeBtn')}</span>
              </Button>
            </div>

            {/* Category filter chips */}
            <div className="flex gap-1.5 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setCategoryId('')}
                className={cn(
                  'shrink-0 rounded-full px-3 py-1 text-xs font-medium',
                  categoryId === ''
                    ? 'bg-primary text-primary-foreground'
                    : 'border border-border bg-card text-muted-foreground'
                )}
              >
                {t('filterAllCategories')}
              </button>
              {categories.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCategoryId(c.id)}
                  className={cn(
                    'shrink-0 rounded-full px-3 py-1 text-xs font-medium',
                    categoryId === c.id
                      ? 'bg-primary text-primary-foreground'
                      : 'border border-border bg-card text-muted-foreground'
                  )}
                >
                  {c.name}
                </button>
              ))}
            </div>

            {loadingProducts ? (
              <div className="flex items-center justify-center py-10 text-muted-foreground">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> {t('loading')}
              </div>
            ) : products.length === 0 ? (
              <Card className="p-6 text-center text-sm text-muted-foreground">
                {t('posNoMatchingProducts')}
              </Card>
            ) : (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {products.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleProductTap(p)}
                    className="min-w-0 flex flex-col justify-between rounded-xl border border-border bg-card p-3 text-left transition-colors hover:border-primary/50 hover:bg-secondary/30"
                  >
                    <div className="min-w-0">
                      <p className="line-clamp-2 break-words text-sm font-semibold text-foreground">{p.name}</p>
                      {p.sku && <p className="truncate text-[11px] text-muted-foreground">{p.sku}</p>}
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-1">
                      <span className="text-sm font-bold text-primary">
                        {formatRWF(p.sellingPrice, locale)}
                      </span>
                      <Badge variant="outline" className="text-[10px]">
                        {p.availableStock}
                      </Badge>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Right: Cart & Payment (5 cols) */}
          <Card id="pos-checkout-panel" className="space-y-4 p-4 scroll-mt-20 lg:col-span-5">
            <div className="flex items-center justify-between border-b border-border pb-2">
              <h2 className="font-semibold">{t('posCurrentSale')}</h2>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCart([])}
                  className="text-xs text-destructive hover:underline"
                >
                  {t('clearCart')}
                </button>
              )}
            </div>

            {cart.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">{t('posTapHint')}</p>
            ) : (
              <div className="max-h-64 space-y-2.5 overflow-y-auto pr-1">
                {cart.map((item) => (
                  <div
                    key={item.key}
                    className="space-y-1.5 rounded-lg border border-border bg-secondary/20 p-2.5 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-semibold text-foreground">
                        {item.name}
                        {item.variantName ? ` (${item.variantName})` : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => setCart((p) => p.filter((c) => c.key !== item.key))}
                        className="text-destructive"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div className="grid grid-cols-12 items-center gap-1.5">
                      <div className="col-span-5 flex items-center gap-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 w-7 p-0"
                          onClick={() =>
                            setCart((p) =>
                              p.map((c) =>
                                c.key === item.key
                                  ? { ...c, quantity: Math.max(1, c.quantity - 1) }
                                  : c
                              )
                            )
                          }
                        >
                          <Minus className="h-3 w-3" />
                        </Button>
                        <span className="w-7 text-center font-semibold">{item.quantity}</span>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 w-7 p-0"
                          onClick={() =>
                            setCart((p) =>
                              p.map((c) =>
                                c.key === item.key
                                  ? { ...c, quantity: Math.min(c.maxStock, c.quantity + 1) }
                                  : c
                              )
                            )
                          }
                        >
                          <Plus className="h-3 w-3" />
                        </Button>
                      </div>
                      <div className="col-span-4">
                        <Input
                          type="number"
                          min={0}
                          className="h-7 text-xs"
                          title={t('negotiatedPriceTitle')}
                          value={item.unitPriceFrancs}
                          onChange={(e) => {
                            const val = Math.max(0, Number(e.target.value) || 0);
                            setCart((p) =>
                              p.map((c) =>
                                c.key === item.key ? { ...c, unitPriceFrancs: val } : c
                              )
                            );
                          }}
                        />
                      </div>
                      <div className="col-span-3 text-right font-bold text-primary">
                        {(item.unitPriceFrancs * item.quantity - item.discountFrancs).toLocaleString()}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Cart Discount & Total */}
            <div className="space-y-2 border-t border-border pt-3 text-sm">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs text-muted-foreground">{t('cartDiscountRwf')}</Label>
                <Input
                  type="number"
                  min={0}
                  className="h-8 w-28 text-right"
                  value={cartDiscountFrancs}
                  onChange={(e) => setCartDiscountFrancs(e.target.value)}
                />
              </div>
              <div className="flex items-center justify-between text-base font-extrabold">
                <span>{t('totalLabel')}</span>
                <span className="text-primary">{cartTotalFrancs.toLocaleString()} RWF</span>
              </div>
            </div>

            {/* Payment Mode */}
            <div className="space-y-2 border-t border-border pt-3">
              <Label className="text-xs">{t('paymentModeLabel')}</Label>
              <div className="grid grid-cols-3 gap-1.5">
                {(['full', 'split', 'credit'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPaymentMode(m)}
                    className={cn(
                      'rounded-lg border px-2 py-1.5 text-xs font-medium',
                      paymentMode === m
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-border text-muted-foreground'
                    )}
                  >
                    {m === 'full' ? t('modeFull') : m === 'split' ? t('modeSplit') : t('modeCredit')}
                  </button>
                ))}
              </div>

              {paymentMode === 'full' && (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="min-w-0">
                    <Select
                      value={singleMethod}
                      onChange={(e) => setSingleMethod(e.target.value as PaymentLine['method'])}
                    >
                      <option value="CASH">Cash</option>
                      <option value="MTN_MOMO">MTN MoMo</option>
                      <option value="AIRTEL_MONEY">Airtel Money</option>
                      <option value="BANK_TRANSFER">Bank Transfer</option>
                      <option value="CARD">Card</option>
                    </Select>
                  </div>
                  <Input
                    placeholder={t('refOptional')}
                    value={singleRef}
                    onChange={(e) => setSingleRef(e.target.value)}
                  />
                </div>
              )}

              {paymentMode === 'split' && (
                <div className="space-y-2">
                  {splitLines.map((line, i) => (
                    <div key={line.id} className="grid grid-cols-1 gap-2 rounded-lg border border-border/70 bg-secondary/20 p-2 sm:grid-cols-12 sm:border-0 sm:bg-transparent sm:p-0">
                      <div className="min-w-0 sm:col-span-5">
                        <Select
                          value={line.method}
                          onChange={(e) =>
                            setSplitLines((p) =>
                              p.map((x, idx) =>
                                idx === i
                                  ? { ...x, method: e.target.value as PaymentLine['method'] }
                                  : x
                              )
                            )
                          }
                        >
                          <option value="CASH">Cash</option>
                          <option value="MTN_MOMO">MTN MoMo</option>
                          <option value="AIRTEL_MONEY">Airtel Money</option>
                          <option value="BANK_TRANSFER">Bank</option>
                          <option value="CARD">Card</option>
                        </Select>
                      </div>
                      <div className="flex min-w-0 items-center gap-1.5 sm:col-span-7">
                        <Input
                          className="min-w-0 flex-1"
                          type="number"
                          min={0}
                          placeholder="RWF"
                          value={line.amountFrancs}
                          onChange={(e) =>
                            setSplitLines((p) =>
                              p.map((x, idx) => (idx === i ? { ...x, amountFrancs: e.target.value } : x))
                            )
                          }
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setSplitLines((p) => (p.length > 1 ? p.filter((_, idx) => idx !== i) : p))
                          }
                          aria-label={t('deleteProductBtn')}
                          className="flex h-11 w-10 shrink-0 items-center justify-center rounded-lg border border-border text-destructive hover:bg-destructive/10"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setSplitLines((p) => [
                        ...p,
                        { id: String(Date.now()), method: 'MTN_MOMO', amountFrancs: '', reference: '' },
                      ])
                    }
                  >
                    <Plus className="h-3.5 w-3.5" /> {t('addPaymentLine')}
                  </Button>
                </div>
              )}

              {/* Customer (Required when unpaid/partial) */}
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between">
                  <Label className="text-xs">
                    {t('customerLabel')}{' '}
                    {needsCustomer ? (
                      <span className="font-semibold text-destructive">* ({t('creditCustomerReq')})</span>
                    ) : (
                      `(${t('optional')})`
                    )}
                  </Label>
                  <button
                    type="button"
                    onClick={() => setNewCustomerOpen(true)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                  >
                    <UserPlus className="h-3 w-3" /> {t('newCustomerBtn')}
                  </button>
                </div>
                <Select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                  <option value="">{t('walkInCustomer')}</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.phone ? ` (${c.phone})` : ''}
                    </option>
                  ))}
                </Select>
              </div>

              {needsCustomer && (
                <div className="space-y-1">
                  <Label className="text-xs">{t('agreedDueDateOptional')}</Label>
                  <Input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                  />
                </div>
              )}

              <Button
                type="button"
                className="mt-2 w-full"
                size="lg"
                disabled={submittingSale || cart.length === 0}
                onClick={completeCheckout}
              >
                {submittingSale ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CreditCard className="h-4 w-4" />
                )}
                {t('completeSaleBtn')}
              </Button>
            </div>
          </Card>

          {/* Sticky Mobile Checkout Shortcut Bar */}
          {cart.length > 0 && (
            <div className="fixed bottom-20 left-3 right-20 z-40 flex items-center justify-between gap-2 rounded-xl border border-primary/30 bg-card/95 p-3 shadow-lg backdrop-blur lg:hidden">
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">
                  {t('posMobileCartSummary', {
                    count: cart.reduce((s, c) => s + c.quantity, 0),
                  })}
                </p>
                <p className="text-base font-extrabold text-primary">
                  {cartTotalFrancs.toLocaleString()} RWF
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                onClick={() =>
                  document
                    .getElementById('pos-checkout-panel')
                    ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                }
              >
                <CreditCard className="h-4 w-4" /> {t('posJumpToCheckout')}
              </Button>
            </div>
          )}
        </div>
      ) : (
        /* Sales & Returns History */
        <div className="space-y-5">
          {historyLoading ? (
            <div className="flex items-center justify-center py-10 text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> {t('loading')}
            </div>
          ) : (
            <>
              <Card className="divide-y divide-border overflow-hidden">
                {sales.length === 0 ? (
                  <p className="p-6 text-center text-sm text-muted-foreground">{t('noSalesYet')}</p>
                ) : (
                  sales.map((s) => (
                    <div
                      key={s.id}
                      className="flex flex-col gap-2 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold">{s.receiptNumber}</span>
                          <Badge variant="outline">{s.source === 'POS' ? 'POS' : 'Online'}</Badge>
                          <Badge
                            variant={
                              s.paymentStatus === 'PAID'
                                ? 'success'
                                : s.paymentStatus === 'VOID' || s.paymentStatus === 'REFUNDED'
                                  ? 'muted'
                                  : 'accent'
                            }
                          >
                            {s.paymentStatus}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {s.customer?.name ?? t('walkInCustomer')} · {timeAgo(s.soldAt, locale)} ·{' '}
                          {s.items.map((it) => `${it.productName}×${it.quantity}`).join(', ')}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <div className="text-right">
                          <p className="font-bold text-primary">{formatRWF(s.totalAmount, locale)}</p>
                          {s.paidAmount < s.totalAmount && s.paymentStatus !== 'VOID' && (
                            <p className="text-[11px] text-destructive">
                              {t('balanceShort', { amount: formatRWF(s.totalAmount - s.paidAmount, locale) })}
                            </p>
                          )}
                        </div>
                        <Button size="sm" variant="outline" onClick={() => setReceiptSale(s)}>
                          <Printer className="h-3.5 w-3.5" /> {t('receiptBtn')}
                        </Button>
                        {s.paymentStatus !== 'VOID' && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setReturnTargetSale(s);
                              const initQty: Record<string, number> = {};
                              const initRefund: Record<string, string> = {};
                              for (const it of s.items) {
                                initQty[it.id] = 0;
                                initRefund[it.id] = String(
                                  Math.round(it.lineTotal / Math.max(1, it.quantity) / 100)
                                );
                              }
                              setReturnQtyMap(initQty);
                              setReturnRefundMap(initRefund);
                              setReturnResolution('REFUND');
                              setReturnRefundMethod('CASH');
                            }}
                          >
                            <RotateCcw className="h-3.5 w-3.5" /> {t('returnBtn')}
                          </Button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </Card>

              {returnsList.length > 0 && (
                <Card className="p-4">
                  <h3 className="mb-3 font-semibold">{t('returnsAuditTitle')}</h3>
                  <div className="divide-y divide-border text-xs">
                    {returnsList.map((r) => (
                      <div key={r.id} className="space-y-1 py-2.5">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold">
                            {r.sale?.receiptNumber ?? 'Order Return'} — {r.reason}
                          </span>
                          <span className="font-semibold text-primary">
                            {formatRWF(r.refundAmount, locale)}
                          </span>
                        </div>
                        {r.items.map((it) => (
                          <div key={it.id} className="flex flex-wrap items-center justify-between gap-2 pl-2">
                            <span>
                              {it.productName} × {it.quantity} ({it.condition})
                            </span>
                            {it.condition === 'INSPECTION_REQUIRED' && (
                              <div className="flex gap-1.5">
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => inspectReturnItem(it.id, 'RESALABLE')}
                                >
                                  {t('markResalable')}
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => inspectReturnItem(it.id, 'DAMAGED')}
                                >
                                  {t('markDamaged')}
                                </Button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                </Card>
              )}
            </>
          )}
        </div>
      )}

      {/* Variant Picker Dialog */}
      <Dialog
        open={Boolean(variantModalProduct)}
        onOpenChange={(v) => !v && setVariantModalProduct(null)}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{variantModalProduct?.name}</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            {variantModalProduct?.variants.map((v) => (
              <Button
                key={v.id}
                type="button"
                variant="outline"
                className="w-full justify-between"
                disabled={v.availableStock <= 0}
                onClick={() => {
                  addItemToCart(variantModalProduct, v);
                  setVariantModalProduct(null);
                }}
              >
                <span>{v.name}</span>
                <span>
                  {formatRWF(v.sellingPrice ?? variantModalProduct.sellingPrice, locale)} ·{' '}
                  {v.availableStock} left
                </span>
              </Button>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      {/* Camera Barcode Scanner Dialog */}
      <Dialog open={scannerOpen} onOpenChange={setScannerOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('scanBarcodeBtn')}</DialogTitle>
          </DialogHeader>
          <video ref={videoRef} className="w-full rounded-lg bg-black" muted playsInline />
          <p className="text-xs text-muted-foreground">{t('scannerTip')}</p>
        </DialogContent>
      </Dialog>

      {/* Quick Customer Creation Dialog */}
      <Dialog open={newCustomerOpen} onOpenChange={setNewCustomerOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t('newCustomerBtn')}</DialogTitle>
          </DialogHeader>
          <form onSubmit={createQuickCustomer} className="space-y-3">
            <div className="space-y-1">
              <Label>{t('customerNameLabel')} *</Label>
              <Input
                required
                value={newCustName}
                onChange={(e) => setNewCustName(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label>{t('phoneLabel')}</Label>
              <Input value={newCustPhone} onChange={(e) => setNewCustPhone(e.target.value)} />
            </div>
            <Button type="submit" className="w-full">
              {t('saveCustomerBtn')}
            </Button>
          </form>
        </DialogContent>
      </Dialog>

      {/* Printable / Shareable Receipt Modal */}
      <Dialog open={Boolean(receiptSale)} onOpenChange={(v) => !v && setReceiptSale(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-success" />
              {receiptSale?.receiptNumber}
            </DialogTitle>
          </DialogHeader>
          {receiptSale && (
            <div className="space-y-3 text-sm">
              <div className="rounded-lg border border-border bg-secondary/20 p-3 space-y-1.5">
                {receiptSale.items.map((it) => (
                  <div key={it.id} className="flex justify-between">
                    <span>
                      {it.productName}
                      {it.variantName ? ` (${it.variantName})` : ''} × {it.quantity}
                    </span>
                    <span className="font-medium">{formatRWF(it.lineTotal, locale)}</span>
                  </div>
                ))}
                <div className="border-t border-border pt-2 flex justify-between font-bold">
                  <span>{t('totalLabel')}</span>
                  <span>{formatRWF(receiptSale.totalAmount, locale)}</span>
                </div>
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>{t('paidLabel')}</span>
                  <span>{formatRWF(receiptSale.paidAmount, locale)}</span>
                </div>
              </div>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="flex-1"
                  onClick={() => window.print()}
                >
                  <Printer className="h-4 w-4" /> {t('printBtn')}
                </Button>
                <Button
                  type="button"
                  className="flex-1"
                  onClick={() => shareReceiptWhatsapp(receiptSale)}
                >
                  <Share2 className="h-4 w-4" /> {t('shareBtn')}
                </Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Return Recording Modal */}
      <Dialog
        open={Boolean(returnTargetSale)}
        onOpenChange={(v) => !v && setReturnTargetSale(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {t('returnBtn')} — {returnTargetSale?.receiptNumber}
            </DialogTitle>
          </DialogHeader>
          {returnTargetSale && (
            <div className="space-y-3">
              <div className="space-y-2">
                {returnTargetSale.items
                  .filter((it) => Boolean(it.productId))
                  .map((it) => (
                    <div key={it.id} className="grid grid-cols-12 items-center gap-2 text-sm">
                      <span className="col-span-6 truncate">
                        {it.productName} (max {it.quantity})
                      </span>
                      <Input
                        type="number"
                        min={0}
                        max={it.quantity}
                        className="col-span-2"
                        value={returnQtyMap[it.id] ?? 0}
                        onChange={(e) =>
                          setReturnQtyMap((p) => ({
                            ...p,
                            [it.id]: Math.min(it.quantity, Math.max(0, Number(e.target.value) || 0)),
                          }))
                        }
                      />
                      <Input
                        type="number"
                        min={0}
                        disabled={returnResolution === 'EXCHANGE'}
                        className="col-span-4"
                        title={t('unitRefundRwfTitle')}
                        value={returnRefundMap[it.id] ?? ''}
                        onChange={(e) =>
                          setReturnRefundMap((p) => ({
                            ...p,
                            [it.id]: e.target.value,
                          }))
                        }
                      />
                    </div>
                  ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label>{t('returnResolutionLabel')}</Label>
                  <Select
                    value={returnResolution}
                    onChange={(e) =>
                      setReturnResolution(e.target.value as 'REFUND' | 'EXCHANGE' | 'CREDIT')
                    }
                  >
                    <option value="REFUND">{t('resRefund')}</option>
                    <option value="EXCHANGE">{t('resExchange')}</option>
                    <option value="CREDIT">{t('resCredit')}</option>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label>{t('paymentMethodLabel')}</Label>
                  <Select
                    disabled={returnResolution !== 'REFUND'}
                    value={returnRefundMethod}
                    onChange={(e) => setReturnRefundMethod(e.target.value as PaymentLine['method'])}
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
                <Label>{t('returnConditionLabel')}</Label>
                <Select
                  value={returnCondition}
                  onChange={(e) =>
                    setReturnCondition(
                      e.target.value as 'RESALABLE' | 'DAMAGED' | 'INSPECTION_REQUIRED'
                    )
                  }
                >
                  <option value="RESALABLE">{t('condResalable')}</option>
                  <option value="INSPECTION_REQUIRED">{t('condInspection')}</option>
                  <option value="DAMAGED">{t('condDamaged')}</option>
                </Select>
              </div>
              <div className="space-y-1">
                <Label>{t('reason')}</Label>
                <Input
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value)}
                  placeholder="Wrong size / defective"
                />
              </div>
              <Button type="button" className="w-full" onClick={submitReturn}>
                {t('confirmReturnBtn')}
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
