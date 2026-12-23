import { route, jsonOk } from '@/lib/api';
import { requireUser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

/**
 * GET /api/notifications/unread — current unread count + latest unread item.
 * Polled by NotificationBell so every connected smartphone/laptop updates in
 * near real time even across Vercel serverless instances.
 */
export const GET = route(async () => {
  const user = await requireUser();
  const [unread, latest] = await Promise.all([
    prisma.notification.count({
      where: { userId: user.id, readAt: null },
    }),
    prisma.notification.findFirst({
      where: { userId: user.id, readAt: null },
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        type: true,
        title: true,
        body: true,
        href: true,
        createdAt: true,
      },
    }),
  ]);

  return jsonOk({
    unread,
    latest: latest
      ? { ...latest, createdAt: latest.createdAt.toISOString() }
      : null,
  });
});
