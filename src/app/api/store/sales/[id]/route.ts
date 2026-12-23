import { userRoute } from '@/lib/user-route';
import { prisma } from '@/lib/prisma';
import { ApiError } from '@/lib/api';
import { getOrCreateSellerStore } from '@/lib/store/service';

export const dynamic = 'force-dynamic';

/** GET /api/store/sales/[id] — detailed sale + receipt data + payments + returns. */
export const GET = userRoute(async (_req, ctx: { params: { id: string } }, { user }) => {
  const store = await getOrCreateSellerStore(user);
  const sale = await prisma.sale.findFirst({
    where: { id: ctx.params.id, storeId: store.id },
    include: {
      store: { select: { name: true, phone: true, location: true, receiptFooter: true } },
      branch: { select: { name: true, location: true } },
      customer: { select: { id: true, name: true, phone: true, email: true } },
      performedBy: { select: { id: true, fullName: true } },
      items: true,
      payments: { orderBy: { paidAt: 'asc' }, include: { recordedBy: { select: { fullName: true } } } },
      returns: { include: { items: true }, orderBy: { createdAt: 'desc' } },
      order: { select: { id: true, status: true } },
    },
  });
  if (!sale) throw new ApiError('NOT_FOUND', 'Sale not found.');

  return { data: { sale } };
});
