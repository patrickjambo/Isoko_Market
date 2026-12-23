import { userRoute } from '@/lib/user-route';
import { getOrCreateSellerStore } from '@/lib/store/service';
import { recordSalePayment } from '@/lib/store/sales';
import { salePaymentSchema } from '@/lib/validators/store';

export const dynamic = 'force-dynamic';

/** POST /api/store/sales/[id]/payments — record a subsequent payment or refund against an existing sale. */
export const POST = userRoute(async (req, ctx: { params: { id: string } }, { user }) => {
  const input = salePaymentSchema.parse(await req.json().catch(() => ({})));
  const store = await getOrCreateSellerStore(user);

  const sale = await recordSalePayment({
    storeId: store.id,
    saleId: ctx.params.id,
    actorId: user.id,
    amountFrancs: input.amountFrancs,
    method: input.method,
    isRefund: input.isRefund,
    reference: input.reference,
    note: input.note,
  });

  return { data: { sale } };
});
