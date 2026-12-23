import 'server-only';
import type { Prisma, StockMovementType } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { ApiError } from '@/lib/api';
import { notify } from '@/lib/notifications';
import { publishTopic } from '@/lib/realtime';

type TxClient = Prisma.TransactionClient;

export const RESERVATION_TTL_HOURS = 24;
export const RESERVATION_TTL_MS = RESERVATION_TTL_HOURS * 60 * 60 * 1000;

/**
 * Available stock = physical stock minus active reservations, never negative.
 */
export function availableStockOf(physicalStock: number, reservedStock: number): number {
  return Math.max(0, physicalStock - Math.max(0, reservedStock));
}

const reconcileCooldowns = new Map<string, number>();

/**
 * Reconcile expired (`expiresAt <= now`) unconfirmed reservations atomically.
 * Because Vercel Cron only runs daily, calling this lazily inside stock-check
 * transactions guarantees 24-hour reservation expiration is strictly enforced.
 * Read-only routes may pass `cooldownMs` to avoid re-scanning within a burst.
 */
export async function reconcileExpiredReservations(
  opts?: { productId?: string; storeId?: string; orderId?: string; cooldownMs?: number },
  tx?: TxClient
): Promise<{ expiredCount: number }> {
  if (!tx && opts?.cooldownMs && opts.cooldownMs > 0) {
    const key = `${opts.storeId ?? ''}:${opts.productId ?? ''}:${opts.orderId ?? ''}`;
    const last = reconcileCooldowns.get(key) ?? 0;
    if (Date.now() - last < opts.cooldownMs) {
      return { expiredCount: 0 };
    }
    reconcileCooldowns.set(key, Date.now());
  }

  const run = async (db: TxClient) => {
    const now = new Date();
    const candidates = await db.stockReservation.findMany({
      where: {
        status: 'ACTIVE',
        expiresAt: { lte: now },
        ...(opts?.productId ? { productId: opts.productId } : {}),
        ...(opts?.orderId ? { orderId: opts.orderId } : {}),
        ...(opts?.storeId ? { product: { storeId: opts.storeId } } : {}),
      },
      include: {
        product: { select: { id: true, storeId: true, branchId: true, listingId: true, name: true } },
        order: { select: { id: true, buyerId: true, sellerId: true, status: true } },
      },
      take: 100,
    });

    if (candidates.length === 0) return { expiredCount: 0 };

    let expiredCount = 0;
    for (const res of candidates) {
      // Conditional update ensures exactly ONE concurrent transaction processes this expiry.
      const claimed = await db.stockReservation.updateMany({
        where: { id: res.id, status: 'ACTIVE', expiresAt: { lte: now } },
        data: { status: 'EXPIRED', releasedAt: now },
      });
      if (claimed.count !== 1) continue;

      expiredCount++;

      if (res.variantId) {
        const vRows = await db.$queryRaw<{ physicalStock: number; reservedStock: number }[]>`
          UPDATE "StoreVariant"
          SET "reservedStock" = GREATEST(0, "reservedStock" - ${res.quantity}), "updatedAt" = NOW()
          WHERE id = ${res.variantId}
          RETURNING "physicalStock", "reservedStock"
        `;
        const vAfter = vRows[0];
        if (vAfter) {
          await db.stockMovement.create({
            data: {
              storeId: res.product.storeId,
              branchId: res.product.branchId,
              productId: res.productId,
              variantId: res.variantId,
              type: 'ONLINE_EXPIRE',
              quantityDelta: 0,
              beforePhysical: vAfter.physicalStock,
              afterPhysical: vAfter.physicalStock,
              beforeReserved: vAfter.reservedStock + res.quantity,
              afterReserved: vAfter.reservedStock,
              referenceType: 'ORDER',
              referenceId: res.orderId,
              note: 'Reservation expired after 24h without confirmation',
            },
          });
        }
      } else {
        const pRows = await db.$queryRaw<{ physicalStock: number; reservedStock: number }[]>`
          UPDATE "StoreProduct"
          SET "reservedStock" = GREATEST(0, "reservedStock" - ${res.quantity}), "updatedAt" = NOW()
          WHERE id = ${res.productId}
          RETURNING "physicalStock", "reservedStock"
        `;
        const pAfter = pRows[0];
        if (pAfter) {
          await db.stockMovement.create({
            data: {
              storeId: res.product.storeId,
              branchId: res.product.branchId,
              productId: res.productId,
              type: 'ONLINE_EXPIRE',
              quantityDelta: 0,
              beforePhysical: pAfter.physicalStock,
              afterPhysical: pAfter.physicalStock,
              beforeReserved: pAfter.reservedStock + res.quantity,
              afterReserved: pAfter.reservedStock,
              referenceType: 'ORDER',
              referenceId: res.orderId,
              note: 'Reservation expired after 24h without confirmation',
            },
          });
        }
      }

      if (res.order.status === 'PENDING_PAYMENT') {
        await db.order.update({
          where: { id: res.orderId },
          data: { status: 'CANCELLED' },
        });
        await db.sale.updateMany({
          where: { orderId: res.orderId, paymentStatus: 'UNPAID' },
          data: { paymentStatus: 'VOID' },
        });
      }

      await syncProductAndLinkedListing(db, res.productId);

      // Best-effort notifications outside critical lock path
      void notify({
        userId: res.order.buyerId,
        type: 'SYSTEM',
        title: 'Order reservation expired',
        body: `Your 24-hour reservation for "${res.product.name}" expired before confirmation.`,
        href: `/orders/${res.orderId}`,
      }).catch(() => {});
      void notify({
        userId: res.order.sellerId,
        type: 'SYSTEM',
        title: 'Stock reservation released',
        body: `An unconfirmed reservation for "${res.product.name}" expired and stock was returned to available inventory.`,
        href: `/dashboard/store/orders`,
      }).catch(() => {});
    }

    return { expiredCount };
  };

  if (tx) return run(tx);
  return prisma.$transaction((t) => run(t));
}

/**
 * Recompute variant rollups (if `hasVariants`) and keep any linked Marketplace
 * `Listing.stockQty` synchronized with shared available stock. Keeps `Listing`
 * visible as `ACTIVE` with `stockQty = 0` when sold out ("Out of Stock").
 */
export async function syncProductAndLinkedListing(tx: TxClient, productId: string): Promise<void> {
  const product = await tx.storeProduct.findUnique({
    where: { id: productId },
    select: {
      id: true,
      hasVariants: true,
      physicalStock: true,
      reservedStock: true,
      listingId: true,
      variants: {
        where: { isActive: true },
        select: { physicalStock: true, reservedStock: true },
      },
      listing: { select: { id: true, status: true } },
    },
  });
  if (!product) return;

  let physical = product.physicalStock;
  let reserved = product.reservedStock;

  if (product.hasVariants && product.variants.length > 0) {
    physical = product.variants.reduce((acc, v) => acc + Math.max(0, v.physicalStock), 0);
    reserved = product.variants.reduce((acc, v) => acc + Math.max(0, v.reservedStock), 0);
    await tx.storeProduct.update({
      where: { id: product.id },
      data: { physicalStock: physical, reservedStock: reserved },
    });
  }

  if (product.listingId && product.listing) {
    const avail = availableStockOf(physical, reserved);
    const shouldStayVisibleActive =
      product.listing.status === 'ACTIVE' || product.listing.status === 'SOLD';
    await tx.listing.update({
      where: { id: product.listingId },
      data: {
        stockQty: avail,
        ...(shouldStayVisibleActive ? { status: 'ACTIVE' } : {}),
      },
    });
    publishTopic(`listing:${product.listingId}`, {
      type: 'entity_update',
      entity: 'listing',
      id: product.listingId,
      status: shouldStayVisibleActive ? 'ACTIVE' : product.listing.status,
      reason: avail === 0 ? 'out_of_stock' : 'stock_updated',
    });
  }
}

/**
 * Reserve `quantity` units atomically for an online Order (24-hour TTL).
 * Enforces row-level DB guard `(physicalStock - reservedStock) >= quantity` so
 * simultaneous buyers or POS sales can never oversell.
 */
export async function reserveStockForOrder(
  tx: TxClient,
  params: {
    orderId: string;
    productId: string;
    variantId?: string | null;
    quantity: number;
    actorId?: string | null;
  }
): Promise<void> {
  const { orderId, productId, variantId, quantity, actorId } = params;
  if (quantity <= 0) throw new ApiError('BAD_REQUEST', 'Quantity must be positive.');

  await reconcileExpiredReservations({ productId }, tx);

  const product = await tx.storeProduct.findUnique({
    where: { id: productId },
    select: { id: true, storeId: true, branchId: true, hasVariants: true, isActive: true },
  });
  if (!product || !product.isActive) {
    throw new ApiError('NOT_FOUND', 'Product not found.');
  }

  if (product.hasVariants && !variantId) {
    throw new ApiError('BAD_REQUEST', 'Please select a product option before ordering.');
  }

  const expiresAt = new Date(Date.now() + RESERVATION_TTL_MS);

  if (variantId) {
    const updated = await tx.$queryRaw<{ physicalStock: number; reservedStock: number }[]>`
      UPDATE "StoreVariant"
      SET "reservedStock" = "reservedStock" + ${quantity}, "updatedAt" = NOW()
      WHERE id = ${variantId}
        AND "productId" = ${productId}
        AND "isActive" = true
        AND ("physicalStock" - "reservedStock") >= ${quantity}
      RETURNING "physicalStock", "reservedStock"
    `;
    const row = updated[0];
    if (!row) {
      throw new ApiError('CONFLICT', 'Insufficient stock available for this option.');
    }
    await tx.stockReservation.create({
      data: {
        orderId,
        productId,
        variantId,
        quantity,
        status: 'ACTIVE',
        expiresAt,
      },
    });
    await tx.stockMovement.create({
      data: {
        storeId: product.storeId,
        branchId: product.branchId,
        productId,
        variantId,
        actorId: actorId ?? null,
        type: 'ONLINE_RESERVE',
        quantityDelta: 0,
        beforePhysical: row.physicalStock,
        afterPhysical: row.physicalStock,
        beforeReserved: row.reservedStock - quantity,
        afterReserved: row.reservedStock,
        referenceType: 'ORDER',
        referenceId: orderId,
        note: `Reserved ${quantity} unit(s) for 24h`,
      },
    });
  } else {
    const updated = await tx.$queryRaw<{ physicalStock: number; reservedStock: number }[]>`
      UPDATE "StoreProduct"
      SET "reservedStock" = "reservedStock" + ${quantity}, "updatedAt" = NOW()
      WHERE id = ${productId}
        AND "isActive" = true
        AND ("physicalStock" - "reservedStock") >= ${quantity}
      RETURNING "physicalStock", "reservedStock"
    `;
    const row = updated[0];
    if (!row) {
      throw new ApiError('CONFLICT', 'Insufficient stock available for this item.');
    }
    await tx.stockReservation.create({
      data: {
        orderId,
        productId,
        quantity,
        status: 'ACTIVE',
        expiresAt,
      },
    });
    await tx.stockMovement.create({
      data: {
        storeId: product.storeId,
        branchId: product.branchId,
        productId,
        actorId: actorId ?? null,
        type: 'ONLINE_RESERVE',
        quantityDelta: 0,
        beforePhysical: row.physicalStock,
        afterPhysical: row.physicalStock,
        beforeReserved: row.reservedStock - quantity,
        afterReserved: row.reservedStock,
        referenceType: 'ORDER',
        referenceId: orderId,
        note: `Reserved ${quantity} unit(s) for 24h`,
      },
    });
  }

  await syncProductAndLinkedListing(tx, productId);
  await maybeNotifyStockThreshold(tx, productId, quantity);
}

/**
 * Notify the store owner in real time (phone + laptop Web Push & bell) when a
 * stock reduction pushes available units down to 0 or across `lowStockThreshold`.
 */
async function maybeNotifyStockThreshold(
  tx: TxClient,
  productId: string,
  reducedBy: number
): Promise<void> {
  if (reducedBy <= 0) return;
  const prod = await tx.storeProduct.findUnique({
    where: { id: productId },
    select: {
      id: true,
      name: true,
      physicalStock: true,
      reservedStock: true,
      lowStockThreshold: true,
      store: { select: { ownerId: true, defaultLowStockThreshold: true } },
    },
  });
  if (!prod) return;
  const afterAvail = availableStockOf(prod.physicalStock, prod.reservedStock);
  const beforeAvail = afterAvail + reducedBy;
  const threshold = prod.lowStockThreshold ?? prod.store.defaultLowStockThreshold;

  if (beforeAvail > 0 && afterAvail === 0) {
    void notify({
      userId: prod.store.ownerId,
      type: 'SYSTEM',
      title: 'Out of stock alert',
      body: `"${prod.name}" has reached 0 available units. Add stock to continue accepting orders.`,
      href: `/dashboard/store/products?restockId=${prod.id}`,
      payload: { storeProductId: prod.id },
    }).catch(() => {});
  } else if (beforeAvail > threshold && afterAvail > 0 && afterAvail <= threshold) {
    void notify({
      userId: prod.store.ownerId,
      type: 'SYSTEM',
      title: 'Low stock alert',
      body: `"${prod.name}" is running low (${afterAvail} left, alert set at ${threshold}).`,
      href: `/dashboard/store/products?restockId=${prod.id}`,
      payload: { storeProductId: prod.id },
    }).catch(() => {});
  }
}

/**
 * Mark an active reservation as CONFIRMED once seller confirms the order,
 * clearing its 24h expiration so it holds through delivery/pickup.
 */
export async function confirmReservationForOrder(tx: TxClient, orderId: string): Promise<void> {
  await tx.stockReservation.updateMany({
    where: { orderId, status: 'ACTIVE' },
    data: { status: 'CONFIRMED', expiresAt: null, confirmedAt: new Date() },
  });
}

/**
 * Fulfill a reservation on order completion: atomically deducts `quantity` from
 * BOTH `physicalStock` and `reservedStock` exactly once (idempotent under
 * concurrent triggers).
 */
export async function fulfillReservationForOrder(
  tx: TxClient,
  orderId: string,
  actorId?: string | null
): Promise<boolean> {
  const res = await tx.stockReservation.findUnique({
    where: { orderId },
    include: { product: { select: { storeId: true, branchId: true } } },
  });
  if (!res) return false;

  const claimed = await tx.stockReservation.updateMany({
    where: { id: res.id, status: { in: ['ACTIVE', 'CONFIRMED'] } },
    data: { status: 'FULFILLED', fulfilledAt: new Date(), expiresAt: null },
  });
  if (claimed.count !== 1) return false;

  if (res.variantId) {
    const rows = await tx.$queryRaw<{ physicalStock: number; reservedStock: number }[]>`
      UPDATE "StoreVariant"
      SET "physicalStock" = GREATEST(0, "physicalStock" - ${res.quantity}),
          "reservedStock" = GREATEST(0, "reservedStock" - ${res.quantity}),
          "updatedAt" = NOW()
      WHERE id = ${res.variantId}
      RETURNING "physicalStock", "reservedStock"
    `;
    const row = rows[0];
    if (row) {
      await tx.stockMovement.create({
        data: {
          storeId: res.product.storeId,
          branchId: res.product.branchId,
          productId: res.productId,
          variantId: res.variantId,
          actorId: actorId ?? null,
          type: 'ONLINE_SALE',
          quantityDelta: -res.quantity,
          beforePhysical: row.physicalStock + res.quantity,
          afterPhysical: row.physicalStock,
          beforeReserved: row.reservedStock + res.quantity,
          afterReserved: row.reservedStock,
          referenceType: 'ORDER',
          referenceId: orderId,
          note: 'Online order fulfilled',
        },
      });
    }
  } else {
    const rows = await tx.$queryRaw<{ physicalStock: number; reservedStock: number }[]>`
      UPDATE "StoreProduct"
      SET "physicalStock" = GREATEST(0, "physicalStock" - ${res.quantity}),
          "reservedStock" = GREATEST(0, "reservedStock" - ${res.quantity}),
          "updatedAt" = NOW()
      WHERE id = ${res.productId}
      RETURNING "physicalStock", "reservedStock"
    `;
    const row = rows[0];
    if (row) {
      await tx.stockMovement.create({
        data: {
          storeId: res.product.storeId,
          branchId: res.product.branchId,
          productId: res.productId,
          actorId: actorId ?? null,
          type: 'ONLINE_SALE',
          quantityDelta: -res.quantity,
          beforePhysical: row.physicalStock + res.quantity,
          afterPhysical: row.physicalStock,
          beforeReserved: row.reservedStock + res.quantity,
          afterReserved: row.reservedStock,
          referenceType: 'ORDER',
          referenceId: orderId,
          note: 'Online order fulfilled',
        },
      });
    }
  }

  await syncProductAndLinkedListing(tx, res.productId);
  return true;
}

/**
 * Release an active/confirmed reservation back into available inventory on order cancellation.
 */
export async function releaseReservationForOrder(
  tx: TxClient,
  orderId: string,
  actorId?: string | null,
  note = 'Order cancelled'
): Promise<boolean> {
  const res = await tx.stockReservation.findUnique({
    where: { orderId },
    include: { product: { select: { storeId: true, branchId: true } } },
  });
  if (!res) return false;

  const claimed = await tx.stockReservation.updateMany({
    where: { id: res.id, status: { in: ['ACTIVE', 'CONFIRMED'] } },
    data: { status: 'RELEASED', releasedAt: new Date(), expiresAt: null },
  });
  if (claimed.count !== 1) return false;

  if (res.variantId) {
    const rows = await tx.$queryRaw<{ physicalStock: number; reservedStock: number }[]>`
      UPDATE "StoreVariant"
      SET "reservedStock" = GREATEST(0, "reservedStock" - ${res.quantity}), "updatedAt" = NOW()
      WHERE id = ${res.variantId}
      RETURNING "physicalStock", "reservedStock"
    `;
    const row = rows[0];
    if (row) {
      await tx.stockMovement.create({
        data: {
          storeId: res.product.storeId,
          branchId: res.product.branchId,
          productId: res.productId,
          variantId: res.variantId,
          actorId: actorId ?? null,
          type: 'ONLINE_RELEASE',
          quantityDelta: 0,
          beforePhysical: row.physicalStock,
          afterPhysical: row.physicalStock,
          beforeReserved: row.reservedStock + res.quantity,
          afterReserved: row.reservedStock,
          referenceType: 'ORDER',
          referenceId: orderId,
          note,
        },
      });
    }
  } else {
    const rows = await tx.$queryRaw<{ physicalStock: number; reservedStock: number }[]>`
      UPDATE "StoreProduct"
      SET "reservedStock" = GREATEST(0, "reservedStock" - ${res.quantity}), "updatedAt" = NOW()
      WHERE id = ${res.productId}
      RETURNING "physicalStock", "reservedStock"
    `;
    const row = rows[0];
    if (row) {
      await tx.stockMovement.create({
        data: {
          storeId: res.product.storeId,
          branchId: res.product.branchId,
          productId: res.productId,
          actorId: actorId ?? null,
          type: 'ONLINE_RELEASE',
          quantityDelta: 0,
          beforePhysical: row.physicalStock,
          afterPhysical: row.physicalStock,
          beforeReserved: row.reservedStock + res.quantity,
          afterReserved: row.reservedStock,
          referenceType: 'ORDER',
          referenceId: orderId,
          note,
        },
      });
    }
  }

  await syncProductAndLinkedListing(tx, res.productId);
  return true;
}

/**
 * Atomic stock deduction for physical POS checkout (`availableStock >= quantity`).
 */
export async function deductStockForPosSale(
  tx: TxClient,
  params: {
    storeId: string;
    branchId: string;
    productId: string;
    variantId?: string | null;
    quantity: number;
    saleId: string;
    actorId?: string | null;
  }
): Promise<void> {
  const { storeId, branchId, productId, variantId, quantity, saleId, actorId } = params;
  if (quantity <= 0) throw new ApiError('BAD_REQUEST', 'Quantity must be positive.');

  await reconcileExpiredReservations({ productId }, tx);

  if (variantId) {
    const rows = await tx.$queryRaw<{ physicalStock: number; reservedStock: number }[]>`
      UPDATE "StoreVariant"
      SET "physicalStock" = "physicalStock" - ${quantity}, "updatedAt" = NOW()
      WHERE id = ${variantId}
        AND "productId" = ${productId}
        AND "isActive" = true
        AND ("physicalStock" - "reservedStock") >= ${quantity}
      RETURNING "physicalStock", "reservedStock"
    `;
    const row = rows[0];
    if (!row) {
      throw new ApiError('CONFLICT', 'Insufficient available stock for selected variant.');
    }
    await tx.stockMovement.create({
      data: {
        storeId,
        branchId,
        productId,
        variantId,
        actorId: actorId ?? null,
        type: 'POS_SALE',
        quantityDelta: -quantity,
        beforePhysical: row.physicalStock + quantity,
        afterPhysical: row.physicalStock,
        beforeReserved: row.reservedStock,
        afterReserved: row.reservedStock,
        referenceType: 'SALE',
        referenceId: saleId,
        note: 'Physical POS sale',
      },
    });
  } else {
    const rows = await tx.$queryRaw<{ physicalStock: number; reservedStock: number }[]>`
      UPDATE "StoreProduct"
      SET "physicalStock" = "physicalStock" - ${quantity}, "updatedAt" = NOW()
      WHERE id = ${productId}
        AND "storeId" = ${storeId}
        AND "isActive" = true
        AND ("physicalStock" - "reservedStock") >= ${quantity}
      RETURNING "physicalStock", "reservedStock"
    `;
    const row = rows[0];
    if (!row) {
      throw new ApiError('CONFLICT', 'Insufficient available stock for selected product.');
    }
    await tx.stockMovement.create({
      data: {
        storeId,
        branchId,
        productId,
        actorId: actorId ?? null,
        type: 'POS_SALE',
        quantityDelta: -quantity,
        beforePhysical: row.physicalStock + quantity,
        afterPhysical: row.physicalStock,
        beforeReserved: row.reservedStock,
        afterReserved: row.reservedStock,
        referenceType: 'SALE',
        referenceId: saleId,
        note: 'Physical POS sale',
      },
    });
  }

  await syncProductAndLinkedListing(tx, productId);
  await maybeNotifyStockThreshold(tx, productId, quantity);
}

/**
 * Adjust physical stock (restock, resalable return, or manual positive/negative adjustment).
 * Never lets physicalStock drop below active reservedStock.
 */
export async function adjustPhysicalStock(
  tx: TxClient,
  params: {
    storeId: string;
    branchId: string;
    productId: string;
    variantId?: string | null;
    delta: number;
    type: StockMovementType;
    unitCost?: number | null;
    referenceType?: string;
    referenceId?: string;
    actorId?: string | null;
    note?: string;
  }
): Promise<void> {
  const { storeId, branchId, productId, variantId, delta, type, unitCost, referenceType, referenceId, actorId, note } = params;
  if (delta === 0) return;

  if (variantId) {
    const rows = await tx.$queryRaw<{ physicalStock: number; reservedStock: number }[]>`
      UPDATE "StoreVariant"
      SET "physicalStock" = "physicalStock" + ${delta}, "updatedAt" = NOW()
      WHERE id = ${variantId}
        AND "productId" = ${productId}
        AND ("physicalStock" + ${delta}) >= "reservedStock"
        AND ("physicalStock" + ${delta}) >= 0
      RETURNING "physicalStock", "reservedStock"
    `;
    const row = rows[0];
    if (!row) {
      throw new ApiError('CONFLICT', 'Adjustment would drop physical stock below active reservations.');
    }
    await tx.stockMovement.create({
      data: {
        storeId,
        branchId,
        productId,
        variantId,
        actorId: actorId ?? null,
        type,
        quantityDelta: delta,
        beforePhysical: row.physicalStock - delta,
        afterPhysical: row.physicalStock,
        beforeReserved: row.reservedStock,
        afterReserved: row.reservedStock,
        unitCost: unitCost ?? null,
        referenceType: referenceType ?? 'MANUAL',
        referenceId: referenceId ?? null,
        note: note ?? null,
      },
    });
  } else {
    const rows = await tx.$queryRaw<{ physicalStock: number; reservedStock: number }[]>`
      UPDATE "StoreProduct"
      SET "physicalStock" = "physicalStock" + ${delta}, "updatedAt" = NOW()
      WHERE id = ${productId}
        AND "storeId" = ${storeId}
        AND ("physicalStock" + ${delta}) >= "reservedStock"
        AND ("physicalStock" + ${delta}) >= 0
      RETURNING "physicalStock", "reservedStock"
    `;
    const row = rows[0];
    if (!row) {
      throw new ApiError('CONFLICT', 'Adjustment would drop physical stock below active reservations.');
    }
    await tx.stockMovement.create({
      data: {
        storeId,
        branchId,
        productId,
        actorId: actorId ?? null,
        type,
        quantityDelta: delta,
        beforePhysical: row.physicalStock - delta,
        afterPhysical: row.physicalStock,
        beforeReserved: row.reservedStock,
        afterReserved: row.reservedStock,
        unitCost: unitCost ?? null,
        referenceType: referenceType ?? 'MANUAL',
        referenceId: referenceId ?? null,
        note: note ?? null,
      },
    });
  }

  await syncProductAndLinkedListing(tx, productId);
  if (delta < 0) {
    await maybeNotifyStockThreshold(tx, productId, Math.abs(delta));
  }
}
