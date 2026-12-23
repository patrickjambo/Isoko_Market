import 'server-only';
import { cache } from 'react';
import { unstable_cache } from 'next/cache';
import type { PlatformSettings } from '@prisma/client';
import { prisma } from './prisma';

const SINGLETON_ID = 'singleton';

/**
 * Direct uncached read of PlatformSettings (uses fast `findUnique` first,
 * creating the singleton only once if missing). Used by admin mutation routes
 * and payment settlements.
 */
export async function getFreshPlatformSettings(): Promise<PlatformSettings> {
  const row = await prisma.platformSettings.findUnique({ where: { id: SINGLETON_ID } });
  if (row) return row;
  return prisma.platformSettings.upsert({
    where: { id: SINGLETON_ID },
    create: { id: SINGLETON_ID },
    update: {},
  });
}

const getCachedPlatformSettingsRaw = unstable_cache(
  async () => getFreshPlatformSettings(),
  ['platform-settings'],
  { revalidate: 60, tags: ['platform-settings'] }
);

/**
 * Cross-request cached PlatformSettings (60s TTL, invalidated immediately via
 * `revalidateTag('platform-settings')` when an admin saves settings) + per-request
 * React `cache()`. Rehydrates Date fields serialized by Next.js data cache.
 */
export const getPlatformSettings = cache(async (): Promise<PlatformSettings> => {
  const raw = await getCachedPlatformSettingsRaw();
  return {
    ...raw,
    chargingStartsAt: raw.chargingStartsAt ? new Date(raw.chargingStartsAt) : null,
    createdAt: new Date(raw.createdAt),
    updatedAt: new Date(raw.updatedAt),
  };
});

export type CommissionReason = 'DISABLED' | 'BEFORE_LAUNCH' | 'FREE_PERIOD' | 'CHARGED';
export type CommissionResult = { fee: number; applies: boolean; reason: CommissionReason };

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Commission (in RWF minor units) charged on an order of `amount`, given the
 * seller's signup date. Pure + deterministic so it's unit-testable. Gates, in
 * order: master switch off → 0; before the platform charging-start date → 0;
 * seller still inside their free period → 0; otherwise percent/fixed with an
 * optional floor/cap, never exceeding the order amount.
 */
export function computeCommission(params: {
  amount: number;
  sellerCreatedAt: Date;
  settings: Pick<
    PlatformSettings,
    | 'commissionEnabled'
    | 'commissionType'
    | 'commissionPercent'
    | 'commissionFixed'
    | 'commissionMin'
    | 'commissionMax'
    | 'chargingStartsAt'
    | 'freePeriodDays'
  >;
  now?: Date;
}): CommissionResult {
  const { amount, sellerCreatedAt, settings } = params;
  const now = params.now ?? new Date();

  if (!settings.commissionEnabled) return { fee: 0, applies: false, reason: 'DISABLED' };
  if (settings.chargingStartsAt && now < settings.chargingStartsAt) {
    return { fee: 0, applies: false, reason: 'BEFORE_LAUNCH' };
  }
  if (settings.freePeriodDays > 0) {
    const freeUntil = new Date(sellerCreatedAt.getTime() + settings.freePeriodDays * DAY_MS);
    if (now < freeUntil) return { fee: 0, applies: false, reason: 'FREE_PERIOD' };
  }

  let fee =
    settings.commissionType === 'PERCENT'
      ? Math.round(amount * (settings.commissionPercent / 100))
      : settings.commissionFixed;
  if (settings.commissionMin > 0) fee = Math.max(fee, settings.commissionMin);
  if (settings.commissionMax > 0) fee = Math.min(fee, settings.commissionMax);
  fee = Math.max(0, Math.min(fee, amount)); // never take more than the order

  return { fee, applies: fee > 0, reason: 'CHARGED' };
}

/** Convenience: current commission for an amount + seller, using live settings. */
export async function quoteCommission(amount: number, sellerCreatedAt: Date): Promise<CommissionResult> {
  return computeCommission({ amount, sellerCreatedAt, settings: await getPlatformSettings() });
}
