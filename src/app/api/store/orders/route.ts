import { userRoute } from '@/lib/user-route';
import { prisma } from '@/lib/prisma';
import { getOrCreateSellerStore } from '@/lib/store/service';
import { reconcileExpiredReservations } from '@/lib/store/inventory';

export const dynamic = 'force-dynamic';

/** GET /api/store/orders — seller's online orders with 24h stock reservation status. */
export const GET = userRoute(async (req, _ctx, { user }) => {
  const store = await getOrCreateSellerStore(user);
  await reconcileExpiredReservations({ storeId: store.id, cooldownMs: 15_000 });

  const statusFilter = new URL(req.url).searchParams.get('status') || 'all';
  const orders = await prisma.order.findMany({
    where: {
      sellerId: user.id,
      ...(statusFilter !== 'all' ? { status: statusFilter as never } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 60,
    include: {
      buyer: { select: { id: true, fullName: true, phone: true } },
      listing: { select: { id: true, title: true } },
      storeProduct: { select: { id: true, name: true, sku: true } },
      stockReservation: { select: { status: true, expiresAt: true, confirmedAt: true } },
      sale: { select: { id: true, receiptNumber: true, paymentStatus: true, paidAmount: true } },
    },
  });

  return {
    data: {
      orders: orders.map((o) => ({
        id: o.id,
        status: o.status,
        amount: o.amount,
        quantity: o.quantity,
        itemTitle: o.listing?.title ?? o.itemTitle ?? o.storeProduct?.name ?? 'Online order',
        variantName: o.variantName,
        buyer: o.buyer,
        paymentMethod: o.paymentMethod,
        deliveryMethod: o.deliveryMethod,
        reservation: o.stockReservation,
        sale: o.sale,
        createdAt: o.createdAt.toISOString(),
      })),
    },
  };
});
