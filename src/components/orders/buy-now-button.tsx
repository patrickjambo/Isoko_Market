'use client';

import { useState, useMemo } from 'react';
import { ShoppingBag, ShieldAlert, Loader2, Smartphone } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRouter, usePathname } from '@/i18n/routing';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { useToast } from '@/components/ui/toast';
import { useSession } from '@/components/providers';
import { apiFetch } from '@/lib/admin-client';
import { formatRWF } from '@/lib/utils';

export type OrderVariantOption = {
  id: string;
  name: string;
  sellingPrice: number | null;
  availableStock: number;
};

/**
 * "Buy Now" for manual P2P / direct store catalog ordering.
 * Supports marketplace listings, inventory-only store catalog products,
 * optional product variants, and selectable quantities.
 */
export function BuyNowButton({
  listingId,
  storeProductId,
  price,
  fee = 0,
  locale,
  maxQuantity,
  variants,
  compact = false,
  label,
}: {
  listingId?: string;
  storeProductId?: string;
  price: number;
  fee?: number;
  locale: string;
  maxQuantity?: number | null;
  variants?: OrderVariantOption[];
  compact?: boolean;
  label?: string;
}) {
  const t = useTranslations('orders');
  const router = useRouter();
  const pathname = usePathname();
  const { toast } = useToast();
  const user = useSession();

  const availableVariants = useMemo(
    () => (variants ?? []).filter((v) => v.availableStock > 0),
    [variants]
  );
  const hasVariants = (variants?.length ?? 0) > 0;

  const [open, setOpen] = useState(false);
  const [delivery, setDelivery] = useState('pickup');
  const [variantId, setVariantId] = useState<string>(availableVariants[0]?.id ?? '');
  const [quantity, setQuantity] = useState<number>(1);
  const [busy, setBusy] = useState(false);

  const chosenVariant = availableVariants.find((v) => v.id === variantId) ?? availableVariants[0] ?? null;
  const unitPrice = chosenVariant?.sellingPrice ?? price;
  const effectiveMax = chosenVariant ? chosenVariant.availableStock : maxQuantity;
  const clampedQty =
    effectiveMax != null && effectiveMax > 0
      ? Math.min(Math.max(1, quantity), effectiveMax)
      : Math.max(1, quantity);
  const totalAmount = unitPrice * clampedQty;

  if (price <= 0) return null;

  if (!user) {
    return (
      <Button
        variant="accent"
        size={compact ? 'sm' : 'default'}
        onClick={() => router.push(`/register?returnTo=${encodeURIComponent(pathname)}`)}
      >
        <ShoppingBag className="h-4 w-4" /> {label ?? t('buyNow')}
      </Button>
    );
  }

  async function buy() {
    setBusy(true);
    try {
      const { data } = await apiFetch<{ orderId: string }>('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(listingId ? { listingId } : {}),
          ...(storeProductId ? { storeProductId } : {}),
          ...(hasVariants && chosenVariant ? { variantId: chosenVariant.id } : {}),
          quantity: clampedQty,
          deliveryMethod: delivery,
        }),
      });
      toast(t('orderPlaced'), 'success');
      router.push(`/orders/${data.orderId}`);
    } catch (e) {
      toast(e instanceof Error ? e.message : 'error', 'error');
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="accent" size={compact ? 'sm' : 'default'} disabled={hasVariants && availableVariants.length === 0}>
          <ShoppingBag className="h-4 w-4" /> {label ?? t('buyNow')}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('orderSummary')}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4">
          <div className="rounded-lg bg-secondary/50 p-3">
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">{t('youPay')}</span>
              <span className="text-xl font-extrabold text-primary">{formatRWF(totalAmount, locale)}</span>
            </div>
            {fee > 0 && clampedQty === 1 && (
              <div className="mt-2 space-y-1 border-t border-border pt-2 text-xs text-muted-foreground">
                <div className="flex items-center justify-between">
                  <span>{t('platformFee')}</span>
                  <span>{formatRWF(fee, locale)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span>{t('sellerReceives')}</span>
                  <span className="font-semibold text-foreground">{formatRWF(totalAmount - fee, locale)}</span>
                </div>
              </div>
            )}
          </div>

          {hasVariants && (
            <div className="space-y-1.5">
              <Label htmlFor="order-variant">{t('selectOption')}</Label>
              <Select
                id="order-variant"
                value={chosenVariant?.id ?? ''}
                onChange={(e) => setVariantId(e.target.value)}
              >
                {variants!.map((v) => (
                  <option key={v.id} value={v.id} disabled={v.availableStock <= 0}>
                    {v.name} — {formatRWF(v.sellingPrice ?? price, locale)} (
                    {v.availableStock > 0 ? `${v.availableStock} left` : 'Out of stock'})
                  </option>
                ))}
              </Select>
            </div>
          )}

          {(effectiveMax == null || effectiveMax > 1) && (
            <div className="space-y-1.5">
              <Label htmlFor="order-qty">{t('quantity')}</Label>
              <Input
                id="order-qty"
                type="number"
                min={1}
                max={effectiveMax ?? 100}
                value={clampedQty}
                onChange={(e) => setQuantity(Math.max(1, Number(e.target.value) || 1))}
              />
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="delivery">{t('deliveryMethod')}</Label>
            <Select id="delivery" value={delivery} onChange={(e) => setDelivery(e.target.value)}>
              <option value="pickup">{t('pickup')}</option>
              <option value="delivery">{t('delivery')}</option>
            </Select>
          </div>

          <div className="flex items-start gap-2 rounded-lg border border-primary/30 bg-secondary/40 p-3 text-sm">
            <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
            <p>{t('manualPayNote')}</p>
          </div>
          <div className="flex items-start gap-2 rounded-lg border border-accent/30 bg-accent/5 p-3 text-xs text-muted-foreground">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
            <p>{t('manualSafety')}</p>
          </div>

          <Button onClick={buy} disabled={busy} size="lg" className="w-full">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShoppingBag className="h-4 w-4" />}
            {t('placeOrder')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
