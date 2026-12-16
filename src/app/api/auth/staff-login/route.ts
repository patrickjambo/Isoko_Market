import type { NextRequest } from 'next/server';
import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { route, jsonOk, jsonError, ApiError } from '@/lib/api';
import { rateLimit } from '@/lib/rate-limit';
import { prisma } from '@/lib/prisma';
import { verifyPassword } from '@/lib/password';
import { createSession } from '@/lib/session';
import { env } from '@/lib/env';
import { uniqueReferralCode } from '@/lib/referral';

const schema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(200),
});

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/**
 * POST /api/auth/staff-login — email + password login for platform staff
 * (admins/moderators) and the optional non-admin Play Store review account.
 * Regular users keep the email-OTP flow.
 */
export const POST = route(async (req: NextRequest) => {
  const { email, password } = schema.parse(await req.json().catch(() => ({})));

  // Rate-limit by email and IP (mirrors the OTP flow — Section 10).
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
  if (
    !rateLimit(`staff:email:${email}`, 5, 10 * 60 * 1000).success ||
    !rateLimit(`staff:ip:${ip}`, 20, 10 * 60 * 1000).success
  ) {
    throw new ApiError('RATE_LIMITED', 'Too many attempts. Please wait a few minutes.');
  }

  const INVALID = new ApiError('UNAUTHORIZED', 'Invalid email or password.');

  // Dedicated app-store reviewer account (non-admin SELLER, static reusable password).
  const reviewEmail = env.PLAY_REVIEW_EMAIL.trim().toLowerCase();
  if (reviewEmail && env.PLAY_REVIEW_PASSWORD && email === reviewEmail) {
    if (!timingSafeEqual(sha256(password), sha256(env.PLAY_REVIEW_PASSWORD))) {
      throw INVALID;
    }
    const reviewer = await prisma.user.upsert({
      where: { email: reviewEmail },
      update: {
        accountStatus: 'ACTIVE',
        lastActiveAt: new Date(),
      },
      create: {
        email: reviewEmail,
        fullName: 'Zenova Reviewer',
        role: 'SELLER',
        capabilities: ['BUYER', 'SELLER'],
        isVerified: true,
        verificationStatus: 'VERIFIED',
        locale: 'en',
        referralCode: await uniqueReferralCode(),
        lastActiveAt: new Date(),
      },
      select: { id: true, role: true, sessionVersion: true },
    });
    await createSession({ userId: reviewer.id, role: reviewer.role, v: reviewer.sessionVersion });
    return jsonOk({ ok: true, redirectTo: '/dashboard' });
  }

  const user = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      role: true,
      passwordHash: true,
      accountStatus: true,
      sessionVersion: true,
    },
  });

  // Only staff with a password may use this path.
  if (!user || !user.passwordHash || user.role !== 'ADMIN') throw INVALID;
  if (!(await verifyPassword(password, user.passwordHash))) throw INVALID;
  if (user.accountStatus !== 'ACTIVE') {
    throw new ApiError('FORBIDDEN', 'This account is not active. Contact an administrator.');
  }

  await createSession({ userId: user.id, role: user.role, v: user.sessionVersion });
  return jsonOk({ ok: true, redirectTo: '/admin' });
});

export function GET() {
  return jsonError('BAD_REQUEST', 'Use POST.');
}
