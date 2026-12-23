import { z } from 'zod';
import { userRoute } from '@/lib/user-route';
import { createOrder, getOrdersForUser } from '@/lib/orders';

/** GET /api/orders — the user's orders (as buyer and seller). */
export const GET = userRoute(async (_req, _ctx, { user }) => {
  const orders = await getOrdersForUser(user.id);
  return { data: { orders }, meta: { total: orders.length } };
});

const createSchema = z
  .object({
    listingId: z.string().cuid().optional(),
    storeProductId: z.string().cuid().optional(),
    variantId: z.string().cuid().optional(),
    quantity: z.coerce.number().int().min(1).max(1000).optional(),
    deliveryMethod: z.enum(['pickup', 'delivery']).optional(),
  })
  .refine((v) => Boolean(v.listingId || v.storeProductId), {
    message: 'A listingId or storeProductId is required.',
  });

/** POST /api/orders — "Buy Now": places a manual peer-to-peer order (the buyer
 *  then pays the seller directly and both confirm in-app). */
export const POST = userRoute(async (req, _ctx, { user }) => {
  const input = createSchema.parse(await req.json().catch(() => ({})));
  const order = await createOrder({
    buyerId: user.id,
    buyerName: user.fullName,
    listingId: input.listingId,
    storeProductId: input.storeProductId,
    variantId: input.variantId,
    quantity: input.quantity,
    deliveryMethod: input.deliveryMethod,
  });
  return { data: { orderId: order.id } };
});
