import { userRoute } from '@/lib/user-route';
import { prisma } from '@/lib/prisma';
import { getOrCreateSellerStore } from '@/lib/store/service';

export const dynamic = 'force-dynamic';

/** GET /api/store/movements — auditable stock movement history. */
export const GET = userRoute(async (req, _ctx, { user }) => {
  const store = await getOrCreateSellerStore(user);
  const sp = new URL(req.url).searchParams;
  const productId = sp.get('productId') || undefined;
  const page = Math.max(1, Number(sp.get('page') ?? 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(sp.get('pageSize') ?? 40) || 40));

  const where = {
    storeId: store.id,
    ...(productId ? { productId } : {}),
  };

  const [total, movements] = await Promise.all([
    prisma.stockMovement.count({ where }),
    prisma.stockMovement.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        product: { select: { id: true, name: true, sku: true } },
        variant: { select: { id: true, name: true } },
        actor: { select: { id: true, fullName: true } },
      },
    }),
  ]);

  return {
    data: { movements },
    meta: { total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
  };
});
