import type { NextRequest } from 'next/server';
import { revalidatePath } from 'next/cache';
import { route, jsonOk, jsonError } from '@/lib/api';
import { env } from '@/lib/env';
import { sweepStaleListings } from '@/lib/maintenance';
import { reconcileExpiredReservations } from '@/lib/store/inventory';

export const dynamic = 'force-dynamic';

/**
 * Stale-listing housekeeping & expired 24h stock reservation release.
 * Scheduled daily by Vercel Cron (`Authorization: Bearer $CRON_SECRET`).
 */
async function handle(req: NextRequest): Promise<Response> {
  const secret = process.env.CRON_SECRET || env.AUTH_SECRET;
  const provided =
    req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ??
    req.headers.get('x-cron-secret');
  if (provided !== secret) {
    return jsonError('UNAUTHORIZED', 'Invalid cron secret.');
  }
  const [listings, reservations] = await Promise.all([
    sweepStaleListings(),
    reconcileExpiredReservations(),
  ]);
  if (listings.archived > 0) {
    try {
      revalidatePath('/sitemap.xml');
    } catch {
      // safe no-op outside request context
    }
  }
  return jsonOk({ ...listings, ...reservations });
}

export const GET = route(handle);
export const POST = route(handle);
