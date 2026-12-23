import { z } from 'zod';
import { ApiError } from '@/lib/api';
import { adminRoute } from '@/lib/admin-route';
import { prisma } from '@/lib/prisma';
import { audit } from '@/lib/audit';
import { notify } from '@/lib/notifications';
import { emitAdmin } from '@/lib/admin-realtime';
import { fulfillReservationForOrder, releaseReservationForOrder } from '@/lib/store/inventory';
import { syncOnlineOrderToStoreSale } from '@/lib/store/sales';

const schema = z.object({
  resolution: z.enum(['BUYER', 'SELLER']),
  note: z.string().trim().max(1000).optional(),
});

/**
 * PATCH /api/admin/disputes/[orderId] — an admin arbitrates a disputed order.
 * Favour the BUYER → the order is cancelled and the listing/stock released; favour the
 * SELLER → the order is completed and stock fulfilled.
 */
export const PATCH = adminRoute(
  'moderation.resolve',
  async (req, ctx: { params: { orderId: string } }, { admin }) => {
    const { resolution, note } = schema.parse(await req.json().catch(() => ({})));

    const order = await prisma.order.findUnique({
      where: { id: ctx.params.orderId },
      select: {
        id: true,
        status: true,
        quantity: true,
        itemTitle: true,
        buyerId: true,
        sellerId: true,
        listingId: true,
        disputeReportId: true,
        listing: { select: { title: true, stockQty: true } },
        storeProduct: { select: { name: true } },
      },
    });
    if (!order) throw new ApiError('NOT_FOUND', 'Order not found.');
    if (order.status !== 'DISPUTED') throw new ApiError('BAD_REQUEST', 'This order is not under dispute.');

    const forBuyer = resolution === 'BUYER';
    const newStatus = forBuyer ? 'CANCELLED' : 'COMPLETED';
    const itemLabel = order.listing?.title ?? order.itemTitle ?? order.storeProduct?.name ?? 'Order item';

    await prisma.$transaction(async (tx) => {
      await tx.order.update({ where: { id: order.id }, data: { status: newStatus } });
      if (forBuyer) {
        const released = await releaseReservationForOrder(tx, order.id, admin.id, 'Dispute resolved in buyer favour');
        if (!released && order.listingId) {
          await tx.listing.update({
            where: { id: order.listingId },
            data: {
              status: 'ACTIVE',
              ...(order.listing?.stockQty !== null && order.listing?.stockQty !== undefined
                ? { stockQty: { increment: order.quantity } }
                : {}),
            },
          });
        }
      } else {
        await fulfillReservationForOrder(tx, order.id, admin.id);
      }
      await syncOnlineOrderToStoreSale(tx, order.id);
      if (order.disputeReportId) {
        await tx.report.update({ where: { id: order.disputeReportId }, data: { status: 'RESOLVED' } });
      }
    });

    const log = await audit({
      actorId: admin.id,
      action: 'dispute.resolve',
      targetType: 'ORDER',
      targetId: order.id,
      reason: note,
      before: { status: 'DISPUTED' },
      after: { status: newStatus, resolution },
    });

    // Notify both sides with the outcome.
    const title = 'Dispute resolved';
    const body = note ? `"${itemLabel}": ${note}` : `A decision was made on "${itemLabel}".`;
    await Promise.all([
      notify({ userId: order.buyerId, type: 'SYSTEM', title, body, href: `/orders/${order.id}` }),
      notify({ userId: order.sellerId, type: 'SYSTEM', title, body, href: `/orders/${order.id}` }),
    ]);

    await emitAdmin('report.created', `Dispute resolved: ${itemLabel}`);

    return { data: { status: newStatus }, meta: { audit: log } };
  }
);
