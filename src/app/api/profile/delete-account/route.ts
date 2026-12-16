import { route, jsonOk, jsonError, ApiError } from '@/lib/api';
import { getCurrentUser } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { destroySession } from '@/lib/session';
import { emitAdmin } from '@/lib/admin-realtime';

/**
 * POST /api/profile/delete-account — permanently deletes/anonymizes the signed-in
 * user's personal data and revokes all active sessions (required for Google Play
 * Account Deletion compliance and Rwanda Law No. 058/2021).
 */
export const POST = route(async () => {
  const user = await getCurrentUser();
  if (!user) throw new ApiError('UNAUTHORIZED', 'Please sign in to delete your account.');

  if (user.role === 'ADMIN') {
    throw new ApiError(
      'FORBIDDEN',
      'Administrator accounts cannot self-delete here. Contact a super administrator.',
    );
  }

  await prisma.$transaction(async (tx) => {
    await tx.listing.updateMany({
      where: { sellerId: user.id, status: { in: ['ACTIVE', 'PAUSED', 'DRAFT'] } },
      data: { status: 'REMOVED' },
    });

    await tx.pushSubscription.deleteMany({ where: { userId: user.id } });
    await tx.notificationPreference.deleteMany({ where: { userId: user.id } });
    await tx.seekerDocument.deleteMany({ where: { userId: user.id } });
    await tx.cV.deleteMany({ where: { userId: user.id } });

    await tx.user.update({
      where: { id: user.id },
      data: {
        email: null,
        phone: null,
        googleId: null,
        passwordHash: null,
        fullName: 'Deleted User',
        businessName: null,
        bio: null,
        avatarUrl: null,
        location: null,
        latitude: null,
        longitude: null,
        idDocumentUrl: null,
        nationalId: null,
        paymentNumber: null,
        paymentProvider: null,
        isVerified: false,
        verificationStatus: 'UNVERIFIED',
        accountStatus: 'SUSPENDED',
        statusReason: 'USER_REQUESTED_DELETION',
        sessionVersion: { increment: 1 },
      },
    });
  });

  destroySession();
  await emitAdmin('moderation', 'User self-deleted their account');

  return jsonOk({ ok: true });
});

export function GET() {
  return jsonError('BAD_REQUEST', 'Use POST.');
}
