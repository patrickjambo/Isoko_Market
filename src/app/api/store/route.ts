import { userRoute } from '@/lib/user-route';
import { prisma } from '@/lib/prisma';
import { getOrCreateSellerStore } from '@/lib/store/service';
import { availableStockOf, reconcileExpiredReservations } from '@/lib/store/inventory';
import { storeSettingsSchema } from '@/lib/validators/store';

export const dynamic = 'force-dynamic';

/** GET /api/store — load Store Management profile, branches, and actionable Overview metrics. */
export const GET = userRoute(async (_req, _ctx, { user }) => {
  const store = await getOrCreateSellerStore(user);
  await reconcileExpiredReservations({ storeId: store.id, cooldownMs: 15_000 });

  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  const [
    products,
    salesTodayAgg,
    paymentsTodayAgg,
    refundsTodayAgg,
    outstandingSales,
    pendingOnlineOrders,
    unconnectedListingsCount,
    recentOrders,
  ] = await Promise.all([
    prisma.storeProduct.findMany({
      where: { storeId: store.id, isActive: true },
      select: {
        id: true,
        name: true,
        sku: true,
        physicalStock: true,
        reservedStock: true,
        lowStockThreshold: true,
        sellingPrice: true,
        category: { select: { nameEn: true } },
      },
      orderBy: { updatedAt: 'desc' },
    }),
    prisma.sale.aggregate({
      where: { storeId: store.id, paymentStatus: { not: 'VOID' }, soldAt: { gte: startOfDay } },
      _sum: { totalAmount: true },
      _count: true,
    }),
    prisma.salePayment.aggregate({
      where: {
        storeId: store.id,
        isRefund: false,
        paidAt: { gte: startOfDay },
        sale: { paymentStatus: { not: 'VOID' } },
      },
      _sum: { amount: true },
    }),
    prisma.salePayment.aggregate({
      where: {
        storeId: store.id,
        isRefund: true,
        paidAt: { gte: startOfDay },
        sale: { paymentStatus: { not: 'VOID' } },
      },
      _sum: { amount: true },
    }),
    prisma.sale.findMany({
      where: {
        storeId: store.id,
        paymentStatus: { in: ['UNPAID', 'PARTIAL'] },
      },
      select: { totalAmount: true, paidAmount: true },
    }),
    prisma.order.count({
      where: {
        sellerId: user.id,
        status: { in: ['PENDING_PAYMENT', 'BUYER_MARKED_PAID', 'SELLER_CONFIRMED'] },
      },
    }),
    prisma.listing.count({
      where: {
        sellerId: user.id,
        kind: 'PRODUCT',
        status: { in: ['ACTIVE', 'PAUSED'] },
        storeProduct: null,
      },
    }),
    prisma.order.findMany({
      where: {
        sellerId: user.id,
        status: { in: ['PENDING_PAYMENT', 'BUYER_MARKED_PAID', 'SELLER_CONFIRMED'] },
      },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: {
        id: true,
        status: true,
        amount: true,
        quantity: true,
        itemTitle: true,
        variantName: true,
        createdAt: true,
        buyer: { select: { fullName: true } },
        listing: { select: { title: true } },
        stockReservation: { select: { status: true, expiresAt: true } },
      },
    }),
  ]);

  let availableProducts = 0;
  const lowStockProducts: Array<{
    id: string;
    name: string;
    sku: string | null;
    availableStock: number;
    physicalStock: number;
    reservedStock: number;
    threshold: number;
  }> = [];
  const outOfStockProducts: typeof lowStockProducts = [];

  for (const p of products) {
    const avail = availableStockOf(p.physicalStock, p.reservedStock);
    const threshold = p.lowStockThreshold ?? store.defaultLowStockThreshold;
    if (avail > 0) availableProducts++;
    if (avail === 0) {
      outOfStockProducts.push({
        id: p.id,
        name: p.name,
        sku: p.sku,
        availableStock: avail,
        physicalStock: p.physicalStock,
        reservedStock: p.reservedStock,
        threshold,
      });
    } else if (avail <= threshold) {
      lowStockProducts.push({
        id: p.id,
        name: p.name,
        sku: p.sku,
        availableStock: avail,
        physicalStock: p.physicalStock,
        reservedStock: p.reservedStock,
        threshold,
      });
    }
  }

  const outstandingBalance = outstandingSales.reduce(
    (sum, s) => sum + Math.max(0, s.totalAmount - s.paidAmount),
    0
  );

  return {
    data: {
      store,
      overview: {
        totalProducts: products.length,
        availableProducts,
        salesTodayCount: salesTodayAgg._count,
        salesTodayAmount: salesTodayAgg._sum.totalAmount ?? 0,
        paymentsReceivedToday: Math.max(
          0,
          (paymentsTodayAgg._sum.amount ?? 0) - (refundsTodayAgg._sum.amount ?? 0)
        ),
        outstandingBalance,
        outstandingCount: outstandingSales.length,
        pendingOnlineOrders,
        lowStockCount: lowStockProducts.length,
        outOfStockCount: outOfStockProducts.length,
        unconnectedListingsCount,
        lowStockProducts: lowStockProducts.slice(0, 10),
        outOfStockProducts: outOfStockProducts.slice(0, 10),
        recentOrders: recentOrders.map((o) => ({
          id: o.id,
          status: o.status,
          amount: o.amount,
          quantity: o.quantity,
          itemTitle: o.listing?.title ?? o.itemTitle ?? 'Store item',
          variantName: o.variantName,
          buyerName: o.buyer.fullName,
          reservationExpiresAt: o.stockReservation?.expiresAt?.toISOString() ?? null,
          createdAt: o.createdAt.toISOString(),
        })),
      },
    },
  };
});

/** PATCH /api/store — update Store & default branch settings. */
export const PATCH = userRoute(async (req, _ctx, { user }) => {
  const input = storeSettingsSchema.parse(await req.json().catch(() => ({})));
  const store = await getOrCreateSellerStore(user);

  const updated = await prisma.$transaction(async (tx) => {
    const s = await tx.store.update({
      where: { id: store.id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
        ...(input.location !== undefined ? { location: input.location } : {}),
        ...(input.receiptFooter !== undefined ? { receiptFooter: input.receiptFooter } : {}),
        ...(input.lowStockDefaultThreshold !== undefined
          ? { defaultLowStockThreshold: input.lowStockDefaultThreshold }
          : {}),
      },
    });

    if (input.branchName !== undefined || input.branchAddress !== undefined) {
      await tx.storeBranch.update({
        where: { id: store.defaultBranch.id },
        data: {
          ...(input.branchName !== undefined ? { name: input.branchName } : {}),
          ...(input.branchAddress !== undefined ? { location: input.branchAddress } : {}),
        },
      });
    }

    return tx.store.findUniqueOrThrow({
      where: { id: s.id },
      include: { branches: { orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }] } },
    });
  });

  return { data: { store: updated } };
});
