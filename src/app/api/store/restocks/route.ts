import { userRoute } from '@/lib/user-route';
import { prisma } from '@/lib/prisma';
import { getOrCreateSellerStore } from '@/lib/store/service';
import { recordProductRestock } from '@/lib/store/sales';
import { restockSchema } from '@/lib/validators/store';

export const dynamic = 'force-dynamic';

/** GET /api/store/restocks — list historical stock purchase batches (cost history preserved). */
export const GET = userRoute(async (req, _ctx, { user }) => {
  const store = await getOrCreateSellerStore(user);
  const productId = new URL(req.url).searchParams.get('productId') || undefined;

  const restocks = await prisma.restockEntry.findMany({
    where: {
      storeId: store.id,
      ...(productId ? { productId } : {}),
    },
    orderBy: { purchasedAt: 'desc' },
    take: 50,
    include: {
      product: { select: { id: true, name: true, sku: true } },
      variant: { select: { id: true, name: true } },
      recordedBy: { select: { fullName: true } },
    },
  });

  return { data: { restocks } };
});

/** POST /api/store/restocks — Add Stock to an existing product while keeping batch cost history. */
export const POST = userRoute(async (req, _ctx, { user }) => {
  const input = restockSchema.parse(await req.json().catch(() => ({})));
  const store = await getOrCreateSellerStore(user);

  const restock = await recordProductRestock({
    storeId: store.id,
    branchId: store.defaultBranch.id,
    productId: input.productId,
    variantId: input.variantId,
    actorId: user.id,
    quantity: input.quantity,
    unitCostFrancs: input.unitCostFrancs,
    supplierName: input.supplierName,
    supplierContact: input.supplierContact,
    reference: input.reference,
    note: input.note,
    purchasedAt: input.purchasedAt,
    updateCurrentCost: input.updateCurrentCost,
  });

  return { data: { restock } };
});
