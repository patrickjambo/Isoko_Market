import { z } from 'zod';
import type { OrderStatus, User } from '@prisma/client';
import { ApiError } from '@/lib/api';
import { userRoute } from '@/lib/user-route';
import { authorize } from '@/lib/authz';
import { prisma } from '@/lib/prisma';
import { notify } from '@/lib/notifications';
import { publish, publishTopic } from '@/lib/realtime';
import { emitAdmin } from '@/lib/admin-realtime';
import {
  confirmReservationForOrder,
  fulfillReservationForOrder,
  reconcileExpiredReservations,
  releaseReservationForOrder,
} from '@/lib/store/inventory';
import { syncOnlineOrderToStoreSale } from '@/lib/store/sales';

const rwf = (minor: number) => Math.round(minor / 100).toLocaleString();
const methodLabel = (m: string) => (m === 'manual_airtel' ? 'Airtel Money' : 'MoMo');

function orderTitle(order: {
  itemTitle?: string | null;
  variantName?: string | null;
  listing?: { title: string } | null;
  storeProduct?: { name: string } | null;
}) {
  const base = order.listing?.title ?? order.itemTitle ?? order.storeProduct?.name ?? 'Store item';
  return order.variantName ? `${base} (${order.variantName})` : base;
}

async function loadOrder(id: string, actor: User) {
  await reconcileExpiredReservations({ orderId: id });
  const order = await prisma.order.findUnique({
    where: { id },
    include: {
      listing: {
        select: {
          id: true,
          title: true,
          location: true,
          images: { take: 1, orderBy: { position: 'asc' }, select: { url: true } },
        },
      },
      storeProduct: {
        select: { id: true, name: true, photoUrls: true, categoryId: true },
      },
      stockReservation: {
        select: { status: true, expiresAt: true },
      },
      buyer: { select: { id: true, fullName: true, avatarUrl: true } },
      seller: {
        select: {
          id: true,
          fullName: true,
          avatarUrl: true,
          isVerified: true,
          verificationStatus: true,
          paymentNumber: true, // live fallback if the order was placed before the seller set one
          paymentProvider: true,
        },
      },
    },
  });
  if (!order) throw new ApiError('NOT_FOUND', 'Order not found.');
  await authorize(actor, 'order:view', order, { message: 'Not your order.' });
  return order;
}

/** GET /api/orders/[id] — order detail (participant only). */
export const GET = userRoute(async (_req, ctx: { params: { id: string } }, { user }) => {
  const order = await loadOrder(ctx.params.id, user);
  return {
    data: {
      order: {
        id: order.id,
        status: order.status,
        amount: order.amount,
        quantity: order.quantity,
        itemTitle: orderTitle(order),
        variantName: order.variantName,
        storeProductId: order.storeProductId,
        reservationExpiresAt: order.stockReservation?.expiresAt?.toISOString() ?? null,
        reservationStatus: order.stockReservation?.status ?? null,
        paymentMethod: order.paymentMethod,
        // Prefer the snapshot; fall back to the seller's current number so an
        // order placed before they set one reveals it the moment they do.
        sellerPayoutNumber: order.sellerPayoutNumber ?? order.seller.paymentNumber ?? null,
        awaitingSellerPayout: !(order.sellerPayoutNumber ?? order.seller.paymentNumber),
        buyerMarkedPaidAt: order.buyerMarkedPaidAt?.toISOString() ?? null,
        buyerPaymentProofUrl: order.buyerPaymentProofUrl,
        sellerConfirmedAt: order.sellerConfirmedAt?.toISOString() ?? null,
        deliveryMethod: order.deliveryMethod,
        reviewed: order.reviewed,
        role: order.buyerId === user.id ? 'buyer' : 'seller',
        listing: order.listing,
        storeProduct: order.storeProduct,
        buyer: order.buyer,
        seller: order.seller,
        createdAt: order.createdAt.toISOString(),
      },
    },
  };
});

const patchSchema = z.object({
  action: z.enum(['mark_paid', 'confirm', 'receive', 'dispute', 'cancel']),
  proofUrl: z.string().trim().max(500).optional(),
  reason: z.string().trim().max(500).optional(),
});

/**
 * PATCH /api/orders/[id] — advance the MANUAL peer-to-peer order. No money moves
 * through the platform: the buyer sends it to the seller's number off-platform,
 * then each side confirms in-app, role-checked at every step. Every transition
 * notifies the other party and pushes a live `order:<id>` event (reason values
 * buyer_paid | seller_confirmed | item_received | disputed | cancelled) so their
 * screen updates within ~1s (Section 10 / Rule 6).
 */
export const PATCH = userRoute(async (req, ctx: { params: { id: string } }, { user }) => {
  const { action, proofUrl, reason } = patchSchema.parse(await req.json().catch(() => ({})));
  const order = await loadOrder(ctx.params.id, user);
  const isBuyer = order.buyerId === user.id;
  const title = orderTitle(order);

  let next: OrderStatus = order.status;
  let evReason = '';

  if (action === 'mark_paid') {
    // Buyer explicitly confirms they've sent the money (never auto-assumed).
    if (!isBuyer) throw new ApiError('FORBIDDEN', 'Only the buyer can mark the payment sent.');
    if (order.status !== 'PENDING_PAYMENT') throw new ApiError('CONFLICT', 'Order already advanced.');
    next = 'BUYER_MARKED_PAID';
    evReason = 'buyer_paid';
    await prisma.$transaction(async (tx) => {
      await tx.order.update({
        where: { id: order.id },
        data: { status: next, buyerMarkedPaidAt: new Date(), buyerPaymentProofUrl: proofUrl ?? null },
      });
      await syncOnlineOrderToStoreSale(tx, order.id);
    });
    await notify({
      userId: order.sellerId,
      type: 'PAYMENT',
      title: 'Buyer sent payment',
      body: `${order.buyer.fullName} says they sent RWF ${rwf(order.amount)} for "${title}". Check your ${methodLabel(order.paymentMethod)} app, then confirm once received.`,
      href: `/orders/${order.id}`,
    });
  } else if (action === 'confirm') {
    // Seller confirms the money actually arrived (checked in their own app).
    await authorize(user, 'order:sellerConfirm', order, { message: 'Only the seller can confirm.' });
    if (order.status !== 'BUYER_MARKED_PAID' && order.status !== 'PENDING_PAYMENT') {
      throw new ApiError('CONFLICT', 'Order already advanced.');
    }
    next = 'SELLER_CONFIRMED';
    evReason = 'seller_confirmed';
    await prisma.$transaction(async (tx) => {
      await tx.order.update({
        where: { id: order.id },
        data: { status: next, sellerConfirmedAt: new Date() },
      });
      await confirmReservationForOrder(tx, order.id);
      await syncOnlineOrderToStoreSale(tx, order.id);
    });
    await notify({
      userId: order.buyerId,
      type: 'PAYMENT',
      title: 'Seller confirmed payment',
      body: `The seller confirmed your payment for "${title}". Arrange pickup/delivery, then confirm once you have the item.`,
      href: `/orders/${order.id}`,
    });
  } else if (action === 'receive') {
    // Buyer confirms they got the item → complete, deducts physical stock once & unlocks review.
    await authorize(user, 'order:confirmReceipt', order, { message: 'Only the buyer can confirm receipt.' });
    if (order.status === 'COMPLETED') throw new ApiError('CONFLICT', 'Already completed.');
    next = 'COMPLETED';
    evReason = 'item_received';
    await prisma.$transaction(async (tx) => {
      await tx.order.update({ where: { id: order.id }, data: { status: next } });
      await fulfillReservationForOrder(tx, order.id, user.id);
      await syncOnlineOrderToStoreSale(tx, order.id);
    });
    await notify({
      userId: order.sellerId,
      type: 'PAYMENT',
      title: 'Order completed',
      body: `${order.buyer.fullName} confirmed receiving "${title}". The order is complete.`,
      href: `/orders/${order.id}`,
    });
  } else if (action === 'dispute') {
    if (order.status === 'COMPLETED' || order.status === 'CANCELLED') {
      throw new ApiError('CONFLICT', 'This order cannot be disputed.');
    }
    next = 'DISPUTED';
    evReason = 'disputed';
    const timeline = [
      `Order ${order.id} — "${title}" · RWF ${rwf(order.amount)}`,
      `Payment: ${methodLabel(order.paymentMethod)} → ${order.sellerPayoutNumber ?? '—'}`,
      `Placed: ${order.createdAt.toISOString()}`,
      order.buyerMarkedPaidAt ? `Buyer marked paid: ${order.buyerMarkedPaidAt.toISOString()}` : 'Buyer has NOT marked paid',
      order.sellerConfirmedAt ? `Seller confirmed received: ${order.sellerConfirmedAt.toISOString()}` : 'Seller has NOT confirmed',
      order.buyerPaymentProofUrl ? `Proof of payment: ${order.buyerPaymentProofUrl}` : 'No proof-of-payment image provided',
      reason ? `Opened by ${isBuyer ? 'buyer' : 'seller'}: ${reason}` : `Opened by ${isBuyer ? 'buyer' : 'seller'}`,
    ]
      .filter(Boolean)
      .join('\n');
    const report = await prisma.report.create({
      data: {
        reportedById: user.id,
        targetType: order.listingId ? 'LISTING' : 'USER',
        targetId: order.listingId ?? order.sellerId,
        reason: 'Order dispute',
        details: timeline,
      },
    });
    await prisma.order.update({ where: { id: order.id }, data: { status: next, disputeReportId: report.id } });
    await notify({
      userId: isBuyer ? order.sellerId : order.buyerId,
      type: 'SYSTEM',
      title: 'Order disputed',
      body: `A dispute was opened on "${title}". Our team will review it.`,
      href: `/orders/${order.id}`,
    });
    await emitAdmin('report.created', `Order dispute: ${title}`);
  } else {
    // cancel — buyer (before paying) or seller (cancelling before completion); releases reserved stock.
    if (isBuyer) {
      await authorize(user, 'order:cancel', order, { message: 'Only the buyer can cancel.' });
      if (order.status !== 'PENDING_PAYMENT') throw new ApiError('CONFLICT', 'Too late to cancel.');
    } else if (order.sellerId === user.id) {
      if (order.status === 'COMPLETED' || order.status === 'CANCELLED') {
        throw new ApiError('CONFLICT', 'This order can no longer be cancelled.');
      }
    } else {
      throw new ApiError('FORBIDDEN', 'Not allowed to cancel this order.');
    }
    next = 'CANCELLED';
    evReason = 'cancelled';

    await prisma.$transaction(async (tx) => {
      await tx.order.update({ where: { id: order.id }, data: { status: next } });
      const released = await releaseReservationForOrder(
        tx,
        order.id,
        user.id,
        isBuyer ? 'Order cancelled by buyer' : 'Order cancelled by seller'
      );
      if (!released && order.listingId) {
        const listingSnap = await tx.listing.findUnique({
          where: { id: order.listingId },
          select: { stockQty: true },
        });
        const hasStock = listingSnap?.stockQty !== null && listingSnap?.stockQty !== undefined;
        await tx.listing.update({
          where: { id: order.listingId },
          data: {
            status: 'ACTIVE',
            ...(hasStock ? { stockQty: { increment: order.quantity } } : {}),
          },
        });
      }
      await syncOnlineOrderToStoreSale(tx, order.id);
    });

    if (order.listingId) {
      publishTopic(`listing:${order.listingId}`, {
        type: 'entity_update',
        entity: 'listing',
        id: order.listingId,
        status: 'ACTIVE',
        reason: 'relisted',
      });
    }
    const notifyTarget = isBuyer ? order.sellerId : order.buyerId;
    await notify({
      userId: notifyTarget,
      type: 'SYSTEM',
      title: 'Order cancelled',
      body: isBuyer
        ? `The buyer cancelled the order for "${title}". Stock has been released.`
        : `The seller cancelled the order for "${title}".`,
      href: order.listingId ? `/marketplace/${order.listingId}` : `/orders/${order.id}`,
    });
  }

  // Live-sync the order screen for the other participant.
  publishTopic(`order:${order.id}`, { type: 'entity_update', entity: 'order', id: order.id, status: next, reason: evReason });
  publish(isBuyer ? order.sellerId : order.buyerId, { type: 'entity_update', entity: 'order', id: order.id, status: next, reason: evReason });

  return { data: { status: next } };
});
