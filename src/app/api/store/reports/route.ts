import { userRoute } from '@/lib/user-route';
import { prisma } from '@/lib/prisma';
import { getOrCreateSellerStore } from '@/lib/store/service';
import { availableStockOf } from '@/lib/store/inventory';

export const dynamic = 'force-dynamic';

/** GET /api/store/reports — clear, practical business metrics (7d/30d/all + inventory valuation). */
export const GET = userRoute(async (req, _ctx, { user }) => {
  const store = await getOrCreateSellerStore(user);
  const range = new URL(req.url).searchParams.get('range') ?? '30d'; // 7d | 30d | all

  let since: Date | undefined;
  if (range === '7d') since = new Date(Date.now() - 7 * 86400_000);
  else if (range === '30d') since = new Date(Date.now() - 30 * 86400_000);

  const [sales, payments, products, saleItems] = await Promise.all([
    prisma.sale.findMany({
      where: {
        storeId: store.id,
        paymentStatus: { not: 'VOID' },
        ...(since ? { soldAt: { gte: since } } : {}),
      },
      select: {
        id: true,
        source: true,
        totalAmount: true,
        paidAmount: true,
        paymentStatus: true,
      },
    }),
    prisma.salePayment.findMany({
      where: {
        storeId: store.id,
        sale: { paymentStatus: { not: 'VOID' } },
        ...(since ? { paidAt: { gte: since } } : {}),
      },
      select: { amount: true, method: true, isRefund: true },
    }),
    prisma.storeProduct.findMany({
      where: { storeId: store.id, isActive: true },
      select: {
        id: true,
        name: true,
        physicalStock: true,
        reservedStock: true,
        sellingPrice: true,
        costPrice: true,
      },
    }),
    prisma.saleItem.findMany({
      where: {
        sale: {
          storeId: store.id,
          paymentStatus: { not: 'VOID' },
          ...(since ? { soldAt: { gte: since } } : {}),
        },
      },
      select: {
        productId: true,
        productName: true,
        quantity: true,
        lineTotal: true,
        unitCostSnapshot: true,
      },
    }),
  ]);

  const totalSalesAmount = sales.reduce((s, x) => s + x.totalAmount, 0);
  const posSalesAmount = sales
    .filter((x) => x.source === 'POS')
    .reduce((s, x) => s + x.totalAmount, 0);
  const onlineSalesAmount = sales
    .filter((x) => x.source === 'ONLINE_ORDER')
    .reduce((s, x) => s + x.totalAmount, 0);

  const paymentsCollected = Math.max(
    0,
    payments.reduce((s, x) => s + (x.isRefund ? -x.amount : x.amount), 0)
  );
  const outstandingCredit = sales
    .filter((x) => x.paymentStatus === 'UNPAID' || x.paymentStatus === 'PARTIAL')
    .reduce((s, x) => s + Math.max(0, x.totalAmount - x.paidAmount), 0);

  const byMethodMap = new Map<string, number>();
  for (const p of payments) {
    byMethodMap.set(
      p.method,
      (byMethodMap.get(p.method) ?? 0) + (p.isRefund ? -p.amount : p.amount)
    );
  }

  let estimatedCostOfGoods = 0;
  let revenueWithCost = 0;
  const topMap = new Map<string, { productName: string; quantity: number; revenue: number }>();
  for (const it of saleItems) {
    if (it.unitCostSnapshot !== null) {
      estimatedCostOfGoods += it.unitCostSnapshot * it.quantity;
      revenueWithCost += it.lineTotal;
    }
    const key = it.productId ?? it.productName;
    const prev = topMap.get(key) ?? { productName: it.productName, quantity: 0, revenue: 0 };
    prev.quantity += it.quantity;
    prev.revenue += it.lineTotal;
    topMap.set(key, prev);
  }

  const topProducts = [...topMap.values()]
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 10);

  let inventoryRetailValue = 0;
  let inventoryCostValue = 0;
  let totalPhysicalUnits = 0;
  let totalAvailableUnits = 0;
  for (const p of products) {
    totalPhysicalUnits += Math.max(0, p.physicalStock);
    totalAvailableUnits += availableStockOf(p.physicalStock, p.reservedStock);
    inventoryRetailValue += Math.max(0, p.physicalStock) * p.sellingPrice;
    if (p.costPrice !== null) {
      inventoryCostValue += Math.max(0, p.physicalStock) * p.costPrice;
    }
  }

  return {
    data: {
      range,
      summary: {
        salesCount: sales.length,
        totalSalesAmount,
        posSalesAmount,
        onlineSalesAmount,
        paymentsCollected,
        outstandingCredit,
        estimatedGrossProfit: revenueWithCost - estimatedCostOfGoods,
        costTrackedRevenue: revenueWithCost,
        totalPhysicalUnits,
        totalAvailableUnits,
        inventoryRetailValue,
        inventoryCostValue,
      },
      paymentBreakdown: [...byMethodMap.entries()].map(([method, amount]) => ({
        method,
        amount,
      })),
      topProducts,
    },
  };
});
