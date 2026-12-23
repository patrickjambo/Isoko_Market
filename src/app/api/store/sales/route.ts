import type { Prisma } from '@prisma/client';
import { userRoute } from '@/lib/user-route';
import { prisma } from '@/lib/prisma';
import { getOrCreateSellerStore } from '@/lib/store/service';
import { createPosSale } from '@/lib/store/sales';
import { posSaleSchema } from '@/lib/validators/store';

export const dynamic = 'force-dynamic';

/** GET /api/store/sales — paginated sales + payment ledger entries. */
export const GET = userRoute(async (req, _ctx, { user }) => {
  const store = await getOrCreateSellerStore(user);
  const sp = new URL(req.url).searchParams;
  const source = sp.get('source') || undefined; // POS | ONLINE_ORDER
  const paymentStatus = sp.get('paymentStatus') || undefined;
  const q = sp.get('q')?.trim() ?? '';
  const page = Math.max(1, Number(sp.get('page') ?? 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(sp.get('pageSize') ?? 25) || 25));

  const where: Prisma.SaleWhereInput = {
    storeId: store.id,
    ...(source && ['POS', 'ONLINE_ORDER'].includes(source)
      ? { source: source as 'POS' | 'ONLINE_ORDER' }
      : {}),
    ...(paymentStatus &&
    ['UNPAID', 'PARTIAL', 'PAID', 'REFUNDED', 'VOID'].includes(paymentStatus)
      ? { paymentStatus: paymentStatus as 'UNPAID' | 'PARTIAL' | 'PAID' | 'REFUNDED' | 'VOID' }
      : {}),
    ...(q
      ? {
          OR: [
            { receiptNumber: { contains: q, mode: 'insensitive' } },
            { customer: { name: { contains: q, mode: 'insensitive' } } },
            { customer: { phone: { contains: q, mode: 'insensitive' } } },
            { items: { some: { productName: { contains: q, mode: 'insensitive' } } } },
          ],
        }
      : {}),
  };

  const [total, sales, payments] = await Promise.all([
    prisma.sale.count({ where }),
    prisma.sale.findMany({
      where,
      orderBy: { soldAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        customer: { select: { id: true, name: true, phone: true } },
        performedBy: { select: { id: true, fullName: true } },
        items: true,
        payments: { orderBy: { paidAt: 'desc' } },
        order: { select: { id: true, status: true } },
      },
    }),
    prisma.salePayment.findMany({
      where: {
        storeId: store.id,
        sale: { paymentStatus: { not: 'VOID' } },
      },
      orderBy: { paidAt: 'desc' },
      take: 40,
      include: {
        sale: {
          select: {
            id: true,
            receiptNumber: true,
            source: true,
            paymentStatus: true,
            totalAmount: true,
            paidAmount: true,
          },
        },
        customer: { select: { id: true, name: true, phone: true } },
        recordedBy: { select: { fullName: true } },
      },
    }),
  ]);

  return {
    data: { sales, recentPayments: payments },
    meta: { total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
  };
});

/** POST /api/store/sales — fast POS checkout supporting split payments, negotiated prices, and credit. */
export const POST = userRoute(async (req, _ctx, { user }) => {
  const input = posSaleSchema.parse(await req.json().catch(() => ({})));
  const store = await getOrCreateSellerStore(user);

  const sale = await createPosSale({
    storeId: store.id,
    branchId: store.defaultBranch.id,
    actorId: user.id,
    customerId: input.customerId ?? null,
    items: input.items,
    cartDiscountFrancs: input.cartDiscountFrancs,
    payments: input.payments,
    dueDate: input.dueDate ?? null,
    notes: input.notes,
  });

  return { data: { sale } };
});
