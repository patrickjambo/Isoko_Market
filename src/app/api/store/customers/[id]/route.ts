import { userRoute } from '@/lib/user-route';
import { prisma } from '@/lib/prisma';
import { ApiError } from '@/lib/api';
import { getOrCreateSellerStore } from '@/lib/store/service';
import { customerSchema } from '@/lib/validators/store';

export const dynamic = 'force-dynamic';

/** GET /api/store/customers/[id] — customer detail with full purchase & payment history. */
export const GET = userRoute(async (_req, ctx: { params: { id: string } }, { user }) => {
  const store = await getOrCreateSellerStore(user);
  const customer = await prisma.storeCustomer.findFirst({
    where: { id: ctx.params.id, storeId: store.id },
    include: {
      sales: {
        where: { paymentStatus: { not: 'VOID' } },
        orderBy: { soldAt: 'desc' },
        include: {
          items: { select: { productName: true, variantName: true, quantity: true, lineTotal: true } },
          payments: { orderBy: { paidAt: 'desc' } },
        },
      },
      payments: { orderBy: { paidAt: 'desc' }, take: 30 },
    },
  });
  if (!customer) throw new ApiError('NOT_FOUND', 'Customer not found.');

  const outstandingBalance = customer.sales.reduce(
    (s, x) => s + Math.max(0, x.totalAmount - x.paidAmount),
    0
  );

  return { data: { customer, outstandingBalance } };
});

/** PATCH /api/store/customers/[id] — update customer details. */
export const PATCH = userRoute(async (req, ctx: { params: { id: string } }, { user }) => {
  const input = customerSchema.partial().parse(await req.json().catch(() => ({})));
  const store = await getOrCreateSellerStore(user);

  const existing = await prisma.storeCustomer.findFirst({
    where: { id: ctx.params.id, storeId: store.id },
    select: { id: true },
  });
  if (!existing) throw new ApiError('NOT_FOUND', 'Customer not found.');

  const customer = await prisma.storeCustomer.update({
    where: { id: existing.id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.phone !== undefined ? { phone: input.phone || null } : {}),
      ...(input.email !== undefined ? { email: input.email || null } : {}),
      ...(input.notes !== undefined ? { notes: input.notes || null } : {}),
    },
  });

  return { data: { customer } };
});
