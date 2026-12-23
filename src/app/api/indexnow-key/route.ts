import { NextResponse } from 'next/server';
import { env } from '@/lib/env';

export const dynamic = 'force-dynamic';

/**
 * Serves the IndexNow host-verification key when `INDEXNOW_KEY` is configured.
 * Rewritten from `/<INDEXNOW_KEY>.txt` when the key is set in the environment.
 */
export function GET() {
  const key = env.INDEXNOW_KEY.trim();
  if (!key) {
    return new NextResponse('Not found', { status: 404 });
  }
  return new NextResponse(key, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
