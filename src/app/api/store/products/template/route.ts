import type { NextRequest } from 'next/server';
import { getCurrentUser } from '@/lib/auth';
import { buildCsvImportTemplate, buildExcelImportTemplate } from '@/lib/store/spreadsheet';

export const dynamic = 'force-dynamic';

/** GET /api/store/products/template?format=xlsx|csv — download product import template. */
export async function GET(req: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Sign in first.' } }), {
      status: 401,
      headers: { 'content-type': 'application/json' },
    });
  }

  const format = req.nextUrl.searchParams.get('format')?.toLowerCase() === 'csv' ? 'csv' : 'xlsx';
  if (format === 'csv') {
    const csv = buildCsvImportTemplate();
    return new Response(csv, {
      status: 200,
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="zenova-products-template.csv"',
      },
    });
  }

  const xlsx = buildExcelImportTemplate();
  return new Response(new Uint8Array(xlsx), {
    status: 200,
    headers: {
      'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'content-disposition': 'attachment; filename="zenova-products-template.xlsx"',
    },
  });
}
