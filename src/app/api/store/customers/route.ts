import { userRoute } from '@/lib/user-route';
import { prisma } from '@/lib/prisma';
import { getOrCreateSellerStore } from '@/lib/store/service';
import { customerSchema } from '@/lib/validators/store';

export const dynamic = 'force-dynamic';

/** GET /api/store/customers — list store customers with computed outstanding balances & purchase counts. */
export const GET = userRoute(async (req, _ctx, { user }) => {
  const store = await getOrCreateSellerStore(user);
  const q = new URL(req.url).searchParams.get('q')?.trim() ?? '';

  const customers = await prisma.storeCustomer.findMany({
    where: {
      storeId: store.id,
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { phone: { contains: q, mode: 'insensitive' } },
              { email: { contains: q, mode: 'insensitive' } },
            ],
          }
        : {}),
    },
    orderBy: { updatedAt: 'desc' },
    include: {
      sales: {
        where: { paymentStatus: { not: 'VOID' } },
        select: { id: true, totalAmount: true, paidAmount: true, paymentStatus: true, soldAt: true, dueDate: true },
        orderBy: { soldAt: 'desc' },
      },
    },
  });

  const formatted = customers.map((c) => {
    const totalSpent = c.sales.reduce((s, x) => s + x.totalAmount, 0);
    const totalPaid = c.sales.reduce((s, x) => s + x.paidAmount, 0);
    const outstandingBalance = c.sales.reduce(
      (s, x) => s + Math.max(0, x.totalAmount - x.paidAmount),
      0
    );
    const openCreditSales = c.sales.filter(
      (x) => x.paymentStatus === 'UNPAID' || x.paymentStatus === 'PARTIAL'
    ).length;

    return {
      id: c.id,
      name: c.name,
      phone: c.phone,
      email: c.email,
      notes: c.notes,
      linkedUserId: c.linkedUserId,
      createdAt: c.createdAt.toISOString(),
      saleCount: c.sales.length,
      totalSpent,
      totalPaid,
      outstandingBalance,
      openCreditSales,
      lastPurchaseAt: c.sales[0]?.soldAt?.toISOString() ?? null,
    };
  });

  return { data: { customers: formatted } };
});

/** POST /api/store/customers — register a new customer for quick/credit tracking. */
export const POST = userRoute(async (req, _ctx, { user }) => {
  const input = customerSchema.parse(await req.json().catch(() => ({})));
  const store = await getOrCreateSellerStore(user);

  const customer = await prisma.storeCustomer.create({
    data: {
      storeId: store.id,
      name: input.name,
      phone: input.phone || null,
      email: input.email || null,
      notes: input.notes || null,
    },
  });

  return { data: { customer } };
});
