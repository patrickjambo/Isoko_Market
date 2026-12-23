import type { NextRequest } from 'next/server';
import { route, jsonOk, ApiError } from '@/lib/api';
import { queryPublicStoreCatalog } from '@/lib/store/service';

export const dynamic = 'force-dynamic';

/**
 * GET /api/store/public/[ownerId] — public, paginated catalogue of available
 * store inventory (`STORE_CATALOG` + `MARKETPLACE`) with server-side search and
 * category filtering. Never returns private fields such as `costPrice`,
 * customers, suppliers, or sales records.
 */
export const GET = route(async (req: NextRequest, ctx: { params: { ownerId: string } }) => {
  const sp = new URL(req.url).searchParams;
  const q = sp.get('q')?.trim() ?? '';
  const categoryId = sp.get('categoryId')?.trim() || '';
  const locale = sp.get('locale') || 'en';
  const page = Math.max(1, Number(sp.get('page') ?? 1) || 1);
  const pageSize = Math.min(60, Math.max(1, Number(sp.get('pageSize') ?? 40) || 40));

  const result = await queryPublicStoreCatalog({
    ownerId: ctx.params.ownerId,
    locale,
    q,
    categoryId,
    page,
    pageSize,
  });
  if (!result) {
    throw new ApiError('NOT_FOUND', 'Store not found.');
  }

  return jsonOk({
    products: result.products,
    meta: result.meta,
  });
});
