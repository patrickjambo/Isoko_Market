import 'server-only';
import type { OrderStatus } from '@prisma/client';
import { prisma } from './prisma';
import { ApiError } from './api';
import { notify } from './notifications';
import { publishTopic } from './realtime';
import { emitAdmin } from './admin-realtime';
import { getProvider, startPayment } from './payments';
import { reconcileExpiredReservations, reserveStockForOrder } from './store/inventory';
import { syncOnlineOrderToStoreSale } from './store/sales';

const rwf = (minor: number) => Math.round(minor / 100).toLocaleString();

/**
 * Create an order = the single source of truth for a deal (Section 10).
 * Supports both Marketplace Listings (including Store-linked listings and
 * optional variants/quantities) and direct Store Management catalog items.
 */
export async function createOrder(params: {
  buyerId: string;
  buyerName: string;
  listingId?: string;
  storeProductId?: string;
  variantId?: string | null;
  quantity?: number;
  deliveryMethod?: string;
}) {
  const quantity = Math.max(1, Math.floor(params.quantity ?? 1));
  if (!params.listingId && !params.storeProductId) {
    throw new ApiError('BAD_REQUEST', 'Select a product to order.');
  }

  let listing: {
    id: string;
    sellerId: string;
    title: string;
    price: number;
    discountPrice: number | null;
    discountEndsAt: Date | null;
    status: string;
    stockQty: number | null;
    seller: { paymentNumber: string | null; paymentProvider: string | null };
    storeProduct: {
      id: string;
      storeId: string;
      name: string;
      hasVariants: boolean;
      sellingPrice: number;
      isActive: boolean;
      visibility: string;
    } | null;
  } | null = null;

  let directProduct: {
    id: string;
    name: string;
    sellingPrice: number;
    hasVariants: boolean;
    isActive: boolean;
    visibility: string;
    listingId: string | null;
    store: {
      ownerId: string;
      owner: { paymentNumber: string | null; paymentProvider: string | null };
    };
  } | null = null;

  if (params.listingId) {
    listing = await prisma.listing.findUnique({
      where: { id: params.listingId },
      select: {
        id: true,
        sellerId: true,
        title: true,
        price: true,
        discountPrice: true,
        discountEndsAt: true,
        status: true,
        stockQty: true,
        seller: { select: { paymentNumber: true, paymentProvider: true } },
        storeProduct: {
          select: {
            id: true,
            storeId: true,
            name: true,
            hasVariants: true,
            sellingPrice: true,
            isActive: true,
            visibility: true,
          },
        },
      },
    });
    if (!listing || listing.status === 'REMOVED') throw new ApiError('NOT_FOUND', 'Listing not found.');
    if (listing.sellerId === params.buyerId) throw new ApiError('BAD_REQUEST', 'You cannot buy your own listing.');
    if (listing.status !== 'ACTIVE') throw new ApiError('CONFLICT', 'This item is no longer available.');
  }

  const targetStoreProductId = params.storeProductId ?? listing?.storeProduct?.id ?? null;

  if (params.storeProductId && !listing) {
    directProduct = await prisma.storeProduct.findUnique({
      where: { id: params.storeProductId },
      select: {
        id: true,
        name: true,
        sellingPrice: true,
        hasVariants: true,
        isActive: true,
        visibility: true,
        listingId: true,
        store: {
          select: {
            ownerId: true,
            owner: { select: { paymentNumber: true, paymentProvider: true } },
          },
        },
      },
    });
    if (!directProduct || !directProduct.isActive || directProduct.visibility === 'PRIVATE') {
      throw new ApiError('NOT_FOUND', 'This product is not available for online ordering.');
    }
    if (directProduct.store.ownerId === params.buyerId) {
      throw new ApiError('BAD_REQUEST', 'You cannot buy from your own store.');
    }
  }

  const sellerId = listing ? listing.sellerId : directProduct!.store.ownerId;
  const sellerMeta = listing ? listing.seller : directProduct!.store.owner;
  const payoutNumber = sellerMeta.paymentNumber ?? null;
  const provider = sellerMeta.paymentProvider ?? null;
  const hasPayout = Boolean(payoutNumber);

  let selectedVariant: { id: string; name: string; sellingPrice: number | null; isActive: boolean } | null = null;
  if (targetStoreProductId && params.variantId) {
    selectedVariant = await prisma.storeVariant.findFirst({
      where: { id: params.variantId, productId: targetStoreProductId, isActive: true },
      select: { id: true, name: true, sellingPrice: true, isActive: true },
    });
    if (!selectedVariant) {
      throw new ApiError('BAD_REQUEST', 'Selected product option is unavailable.');
    }
  }

  const activeListingDiscount =
    listing &&
    listing.discountPrice !== null &&
    (!listing.discountEndsAt || listing.discountEndsAt > new Date());
  const baseUnitPrice = listing
    ? activeListingDiscount
      ? listing.discountPrice!
      : listing.price
    : directProduct!.sellingPrice;
  const unitPrice = Math.round(selectedVariant?.sellingPrice ?? baseUnitPrice);
  const totalAmount = Math.round(unitPrice * quantity);
  const itemTitle = listing?.title ?? directProduct?.name ?? 'Store item';
  const variantName = selectedVariant?.name ?? null;
  const linkedListingId = listing?.id ?? directProduct?.listingId ?? null;

  if (targetStoreProductId) {
    await reconcileExpiredReservations({ productId: targetStoreProductId });
  } else if (listing && listing.stockQty !== null && listing.stockQty < quantity) {
    throw new ApiError('CONFLICT', 'This item is out of stock.');
  }

  const order = await prisma.$transaction(async (tx) => {
    if (targetStoreProductId) {
      const created = await tx.order.create({
        data: {
          listingId: linkedListingId,
          storeProductId: targetStoreProductId,
          variantId: selectedVariant?.id ?? null,
          quantity,
          itemTitle,
          variantName,
          buyerId: params.buyerId,
          sellerId,
          amount: totalAmount,
          status: 'PENDING_PAYMENT',
          paymentMethod: provider === 'airtel_money' ? 'manual_airtel' : 'manual_momo',
          sellerPayoutNumber: payoutNumber,
          deliveryMethod: params.deliveryMethod,
        },
        select: { id: true },
      });

      await reserveStockForOrder(tx, {
        orderId: created.id,
        productId: targetStoreProductId,
        variantId: selectedVariant?.id ?? null,
        quantity,
        actorId: params.buyerId,
      });
      await syncOnlineOrderToStoreSale(tx, created.id);
      return created;
    }

    const hasStock = listing!.stockQty !== null && listing!.stockQty !== undefined;

    if (hasStock) {
      // Keep listing visible as ACTIVE with stockQty = 0 when sold out ("Out of Stock").
      const updated = await tx.listing.updateMany({
        where: { id: listing!.id, status: 'ACTIVE', stockQty: { gte: quantity } },
        data: { stockQty: { decrement: quantity } },
      });
      if (updated.count !== 1) {
        throw new ApiError('CONFLICT', 'This item is out of stock.');
      }
    } else {
      const reserved = await tx.listing.updateMany({
        where: { id: listing!.id, status: 'ACTIVE' },
        data: { status: 'SOLD' },
      });
      if (reserved.count !== 1) {
        throw new ApiError('CONFLICT', 'This item is no longer available.');
      }
    }

    const created = await tx.order.create({
      data: {
        listingId: listing!.id,
        quantity,
        itemTitle,
        buyerId: params.buyerId,
        sellerId,
        amount: totalAmount,
        status: 'PENDING_PAYMENT',
        paymentMethod: provider === 'airtel_money' ? 'manual_airtel' : 'manual_momo',
        sellerPayoutNumber: payoutNumber,
        deliveryMethod: params.deliveryMethod,
      },
      select: { id: true },
    });
    await syncOnlineOrderToStoreSale(tx, created.id);
    return created;
  });

  if (linkedListingId && !targetStoreProductId && listing?.stockQty === null) {
    publishTopic(`listing:${linkedListingId}`, {
      type: 'entity_update',
      entity: 'listing',
      id: linkedListingId,
      status: 'SOLD',
      reason: 'sold',
    });
  } else if (linkedListingId) {
    publishTopic(`listing:${linkedListingId}`, {
      type: 'entity_update',
      entity: 'listing',
      id: linkedListingId,
      status: 'ACTIVE',
      reason: 'stock_updated',
    });
  }

  const labelTitle = variantName ? `${itemTitle} (${variantName})` : itemTitle;
  const qtySuffix = quantity > 1 ? ` × ${quantity}` : '';
  const displayTitle = `${labelTitle}${qtySuffix}`;

  const buyer = await prisma.user.findUnique({
    where: { id: params.buyerId },
    select: { phone: true },
  });
  const payProvider = buyer?.phone ? getProvider(buyer.phone) : null;
  if (payProvider && payProvider.name !== 'MOCK') {
    const { transaction } = await startPayment({
      userId: params.buyerId,
      phone: buyer!.phone!,
      type: 'ESCROW',
      amount: totalAmount,
      metadata: { orderId: order.id },
    });
    await prisma.order.update({
      where: { id: order.id },
      data: { transactionId: transaction.id, escrow: true, status: 'PAYMENT_SENT' },
    });
    await Promise.all([
      notify({
        userId: params.buyerId,
        type: 'PAYMENT',
        title: 'Approve your payment',
        body: `Approve the prompt on your phone to pay RWF ${rwf(totalAmount)} for "${displayTitle}".`,
        href: `/orders/${order.id}`,
        payload: { orderId: order.id },
      }),
      notify({
        userId: sellerId,
        type: 'PAYMENT',
        title: 'New order',
        body: `${params.buyerName} is paying for "${displayTitle}" (RWF ${rwf(totalAmount)}). You'll be paid automatically once it clears.`,
        href: `/orders/${order.id}`,
        payload: { orderId: order.id },
      }),
    ]);
    await emitAdmin('order.created', `Auto order — RWF ${rwf(totalAmount)}`);
    return order;
  }

  await Promise.all([
    notify({
      userId: sellerId,
      type: 'PAYMENT',
      title: hasPayout ? 'New order' : 'Someone wants to buy!',
      body: hasPayout
        ? `${params.buyerName} wants "${displayTitle}" (RWF ${rwf(totalAmount)}). They'll send the money to your number, then you confirm you received it.`
        : `${params.buyerName} wants "${displayTitle}" (RWF ${rwf(totalAmount)}). Add your MoMo/Airtel number in Settings so they can pay you.`,
      href: `/orders/${order.id}`,
      payload: { orderId: order.id },
    }),
    notify({
      userId: params.buyerId,
      type: 'PAYMENT',
      title: 'Order placed',
      body: hasPayout
        ? `Send RWF ${rwf(totalAmount)} to the seller's ${provider === 'airtel_money' ? 'Airtel Money' : 'MoMo'} number, then mark it as paid.`
        : `We've told the seller you want "${displayTitle}". They'll share their payment number shortly — we'll notify you.`,
      href: `/orders/${order.id}`,
      payload: { orderId: order.id },
    }),
  ]);
  await emitAdmin('order.created', `Manual order — RWF ${rwf(totalAmount)}`);

  return order;
}

export async function getOrdersForUser(userId: string) {
  const orders = await prisma.order.findMany({
    where: { OR: [{ buyerId: userId }, { sellerId: userId }] },
    orderBy: { createdAt: 'desc' },
    include: {
      listing: { select: { id: true, title: true, images: { take: 1, orderBy: { position: 'asc' }, select: { url: true } } } },
      storeProduct: { select: { id: true, name: true, photoUrls: true, categoryId: true } },
      buyer: { select: { id: true, fullName: true } },
      seller: { select: { id: true, fullName: true } },
    },
  });
  return orders.map((o) => ({
    id: o.id,
    status: o.status,
    amount: o.amount,
    quantity: o.quantity,
    itemTitle: o.listing?.title ?? o.itemTitle ?? o.storeProduct?.name ?? 'Store item',
    variantName: o.variantName,
    role: o.buyerId === userId ? ('buyer' as const) : ('seller' as const),
    listing: o.listing,
    storeProduct: o.storeProduct,
    counterpart: o.buyerId === userId ? o.seller : o.buyer,
    reviewed: o.reviewed,
    createdAt: o.createdAt.toISOString(),
  }));
}

export const ORDER_FLOW: OrderStatus[] = [
  'PENDING_PAYMENT',
  'BUYER_MARKED_PAID',
  'SELLER_CONFIRMED',
  'COMPLETED',
];

/**
 * Seller sales summary for Seller Home: combines completed online Marketplace
 * Orders plus physical Store POS sales (where `orderId` is null so synced online
 * orders are never double-counted, and excluding VOID sales). Amounts are RWF minor units.
 */
export async function getSellerSales(sellerId: string) {
  const [orderEarned, orderCompleted, orderPending, posPaid, posRefunded, posCompleted, posPending] =
    await Promise.all([
      prisma.order.aggregate({ where: { sellerId, status: 'COMPLETED' }, _sum: { amount: true } }),
      prisma.order.count({ where: { sellerId, status: 'COMPLETED' } }),
      prisma.order.count({
        where: { sellerId, status: { in: ['PENDING_PAYMENT', 'BUYER_MARKED_PAID', 'SELLER_CONFIRMED'] } },
      }),
      prisma.salePayment.aggregate({
        where: {
          store: { ownerId: sellerId },
          isRefund: false,
          sale: { orderId: null, paymentStatus: { not: 'VOID' } },
        },
        _sum: { amount: true },
      }),
      prisma.salePayment.aggregate({
        where: {
          store: { ownerId: sellerId },
          isRefund: true,
          sale: { orderId: null, paymentStatus: { not: 'VOID' } },
        },
        _sum: { amount: true },
      }),
      prisma.sale.count({
        where: { store: { ownerId: sellerId }, orderId: null, paymentStatus: 'PAID' },
      }),
      prisma.sale.count({
        where: {
          store: { ownerId: sellerId },
          orderId: null,
          paymentStatus: { in: ['UNPAID', 'PARTIAL'] },
        },
      }),
    ]);

  const onlineEarned = orderEarned._sum.amount ?? 0;
  const storePosEarned = Math.max(
    0,
    Math.round((posPaid._sum.amount ?? 0) - (posRefunded._sum.amount ?? 0))
  );

  return {
    totalEarned: onlineEarned + storePosEarned,
    onlineEarned,
    storePosEarned,
    completed: orderCompleted + posCompleted,
    pending: orderPending + posPending,
  };
}
