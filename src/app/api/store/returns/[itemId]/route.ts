import { userRoute } from '@/lib/user-route';
import { getOrCreateSellerStore } from '@/lib/store/service';
import { finalizeReturnInspection } from '@/lib/store/sales';
import { inspectReturnSchema } from '@/lib/validators/store';

export const dynamic = 'force-dynamic';

/** PATCH /api/store/returns/[itemId] — inspect an INSPECTION_REQUIRED item (`RESALABLE` returns to stock; `DAMAGED` stays out). */
export const PATCH = userRoute(async (req, ctx: { params: { itemId: string } }, { user }) => {
  const input = inspectReturnSchema.parse(await req.json().catch(() => ({})));
  const store = await getOrCreateSellerStore(user);

  const updated = await finalizeReturnInspection({
    storeId: store.id,
    branchId: store.defaultBranch.id,
    actorId: user.id,
    returnItemId: ctx.params.itemId,
    outcome: input.outcome,
  });

  return { data: { returnItem: updated } };
});
