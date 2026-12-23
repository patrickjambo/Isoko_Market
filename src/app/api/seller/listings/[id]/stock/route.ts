import { z } from 'zod';
import type { NextRequest } from 'next/server';
import { route, jsonOk, ApiError } from '@/lib/api';
import { requireUser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { publishTopic } from '@/lib/realtime';
import { adjustPhysicalStock, availableStockOf } from '@/lib/store/inventory';

const schema = z.object({
  /** New absolute stock quantity. Pass null to remove the stock limit entirely. */
  stockQty: z.preprocess(
    (v) => (v === '' || v === null || v === undefined ? null : Number(v)),
    z.number().int().min(0).max(100_000).nullable()
  ),
});

/**
 * PATCH /api/seller/listings/[id]/stock
 * Seller updates the available quantity for a product listing.
 * When linked to Store Management (`storeProduct`), keeps shared inventory and
 * audit movements in sync and keeps the listing ACTIVE ("Out of Stock" at 0).
 */
export const PATCH = route(async (req: NextRequest, ctx: { params: { id: string } }) => {
  const user = await requireUser();
  const { stockQty } = schema.parse(await req.json().catch(() => ({})));

  const listing = await prisma.listing.findUnique({
    where: { id: ctx.params.id },
    select: {
      sellerId: true,
      status: true,
      storeProduct: {
        select: {
          id: true,
          storeId: true,
          branchId: true,
          hasVariants: true,
          physicalStock: true,
          reservedStock: true,
        },
      },
    },
  });
  if (!listing) throw new ApiError('NOT_FOUND', 'Listing not found.');
  if (listing.sellerId !== user.id) throw new ApiError('FORBIDDEN', 'Not your listing.');

  if (listing.storeProduct && stockQty !== null) {
    if (listing.storeProduct.hasVariants) {
      throw new ApiError(
        'BAD_REQUEST',
        'Update stock per variant inside Store Management for this product.'
      );
    }
    const targetPhysical = stockQty + listing.storeProduct.reservedStock;
    const delta = targetPhysical - listing.storeProduct.physicalStock;
    if (delta !== 0) {
      await prisma.$transaction((tx) =>
        adjustPhysicalStock(tx, {
          storeId: listing.storeProduct!.storeId,
          branchId: listing.storeProduct!.branchId,
          productId: listing.storeProduct!.id,
          delta,
          type: 'ADJUSTMENT',
          actorId: user.id,
          note: 'Updated from My Listings stock control',
        })
      );
    }
    const avail = availableStockOf(targetPhysical, listing.storeProduct.reservedStock);
    return jsonOk({ ok: true, stockQty: avail, status: 'ACTIVE' });
  }

  const newStatus =
    stockQty === null
      ? listing.status
      : stockQty === 0
        ? ('SOLD' as const)
        : ('ACTIVE' as const);

  await prisma.listing.update({
    where: { id: ctx.params.id },
    data: { stockQty, status: newStatus },
  });

  publishTopic(`listing:${ctx.params.id}`, {
    type: 'entity_update',
    entity: 'listing',
    id: ctx.params.id,
    status: newStatus,
    reason: 'stock_updated',
  });

  return jsonOk({ ok: true, stockQty, status: newStatus });
});
