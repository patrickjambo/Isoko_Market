import { userRoute } from '@/lib/user-route';
import { prisma } from '@/lib/prisma';
import { getOrCreateSellerStore } from '@/lib/store/service';
import { processProductReturn } from '@/lib/store/sales';
import { createReturnSchema } from '@/lib/validators/store';

export const dynamic = 'force-dynamic';

/** GET /api/store/returns — list product returns & items awaiting inspection. */
export const GET = userRoute(async (_req, _ctx, { user }) => {
  const store = await getOrCreateSellerStore(user);
  const returns = await prisma.saleReturn.findMany({
    where: { storeId: store.id },
    orderBy: { createdAt: 'desc' },
    take: 50,
    include: {
      sale: { select: { id: true, receiptNumber: true, customer: { select: { name: true } } } },
      processedBy: { select: { fullName: true } },
      items: {
        include: {
          product: { select: { id: true, name: true } },
          variant: { select: { id: true, name: true } },
        },
      },
    },
  });

  return { data: { returns } };
});

/** POST /api/store/returns — record a product return (resalable returns stock immediately; damaged/inspection-required never enters salable stock). */
export const POST = userRoute(async (req, _ctx, { user }) => {
  const input = createReturnSchema.parse(await req.json().catch(() => ({})));
  const store = await getOrCreateSellerStore(user);

  const created = await processProductReturn({
    storeId: store.id,
    branchId: store.defaultBranch.id,
    actorId: user.id,
    saleId: input.saleId ?? null,
    orderId: input.orderId ?? null,
    reason: input.reason,
    resolution: input.resolution,
    refundMethod: input.refundMethod,
    refundReference: input.refundReference,
    note: input.note,
    items: input.items,
  });

  return { data: { returnRecord: created } };
});
