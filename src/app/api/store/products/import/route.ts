import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { userRoute } from '@/lib/user-route';
import { prisma } from '@/lib/prisma';
import { ApiError } from '@/lib/api';
import { francsToMinor } from '@/lib/utils';
import { getOrCreateSellerStore } from '@/lib/store/service';
import {
  parseCsvMatrix,
  parseProductImportMatrix,
  parseXlsxMatrix,
  type ImportProductRow,
} from '@/lib/store/spreadsheet';

export const dynamic = 'force-dynamic';

const commitSchema = z.object({
  mode: z.literal('commit'),
  skipDuplicates: z.boolean().optional().default(true),
  rows: z
    .array(
      z.object({
        rowNumber: z.number().int().optional(),
        name: z.string().trim().min(2).max(160),
        sellingPrice: z.coerce.number().positive().max(1_000_000_000),
        quantity: z.coerce.number().int().min(0).max(1_000_000),
        costPrice: z.coerce.number().min(0).max(1_000_000_000).nullable().optional(),
        category: z.string().optional().default(''),
        sku: z.string().optional().default(''),
        barcode: z.string().optional().default(''),
        visibility: z.enum(['PRIVATE', 'STORE_CATALOG', 'MARKETPLACE']).optional().default('STORE_CATALOG'),
        lowStockThreshold: z.coerce.number().int().min(0).max(10000).nullable().optional(),
        description: z.string().optional().default(''),
      })
    )
    .min(1)
    .max(250),
});

/**
 * POST /api/store/products/import
 * - multipart/form-data (`file`): parses `.csv` or `.xlsx`, detects duplicates against
 *   existing store products and within the file, returns preview + validation errors.
 * - JSON `{ mode: 'commit', rows: [...] }`: imports a validated batch (supports batched client progress).
 */
export const POST = userRoute(async (req, _ctx, { user }) => {
  const store = await getOrCreateSellerStore(user);
  const contentType = req.headers.get('content-type') ?? '';

  if (contentType.includes('multipart/form-data')) {
    const form = await req.formData();
    const file = form.get('file');
    if (!(file instanceof File)) {
      throw new ApiError('BAD_REQUEST', 'Upload a .xlsx or .csv file.');
    }
    if (file.size > 6 * 1024 * 1024) {
      throw new ApiError('BAD_REQUEST', 'File must be under 6 MB.');
    }

    const buf = Buffer.from(await file.arrayBuffer());
    const nameLower = file.name.toLowerCase();
    const matrix = nameLower.endsWith('.xlsx')
      ? parseXlsxMatrix(buf)
      : parseCsvMatrix(buf.toString('utf8'));

    const parsed = parseProductImportMatrix(matrix);

    const existingProducts = await prisma.storeProduct.findMany({
      where: { storeId: store.id, isActive: true },
      select: { id: true, name: true, sku: true, barcode: true },
    });
    const existingSkus = new Set(
      existingProducts.map((p) => p.sku?.trim().toLowerCase()).filter(Boolean)
    );
    const existingBarcodes = new Set(
      existingProducts.map((p) => p.barcode?.trim().toLowerCase()).filter(Boolean)
    );
    const existingNames = new Set(
      existingProducts.map((p) => p.name.trim().toLowerCase())
    );

    const seenFileSkus = new Set<string>();
    const seenFileBarcodes = new Set<string>();
    const seenFileNames = new Set<string>();

    const previewRows: Array<
      ImportProductRow & { duplicateReason: string | null }
    > = parsed.rows.map((row) => {
      const skuKey = row.sku.trim().toLowerCase();
      const bcKey = row.barcode.trim().toLowerCase();
      const nameKey = row.name.trim().toLowerCase();

      let duplicateReason: string | null = null;
      if (skuKey && (existingSkus.has(skuKey) || seenFileSkus.has(skuKey))) {
        duplicateReason = `Duplicate SKU "${row.sku}"`;
      } else if (bcKey && (existingBarcodes.has(bcKey) || seenFileBarcodes.has(bcKey))) {
        duplicateReason = `Duplicate barcode "${row.barcode}"`;
      } else if (existingNames.has(nameKey) || seenFileNames.has(nameKey)) {
        duplicateReason = `Matching product name "${row.name}" already exists`;
      }

      if (skuKey) seenFileSkus.add(skuKey);
      if (bcKey) seenFileBarcodes.add(bcKey);
      seenFileNames.add(nameKey);

      return { ...row, duplicateReason };
    });

    return {
      data: {
        rows: previewRows,
        errors: parsed.errors,
        summary: {
          totalValid: previewRows.length,
          duplicateCount: previewRows.filter((r) => r.duplicateReason !== null).length,
          errorCount: parsed.errors.length,
        },
      },
    };
  }

  // Commit batch
  const payload = commitSchema.parse(await req.json().catch(() => ({})));
  const categories = await prisma.category.findMany({
    select: { id: true, slug: true, nameEn: true, nameRw: true, nameFr: true },
  });

  const existingProducts = await prisma.storeProduct.findMany({
    where: { storeId: store.id, isActive: true },
    select: { name: true, sku: true, barcode: true },
  });
  const usedSkus = new Set(existingProducts.map((p) => p.sku?.trim().toLowerCase()).filter(Boolean));
  const usedBarcodes = new Set(
    existingProducts.map((p) => p.barcode?.trim().toLowerCase()).filter(Boolean)
  );
  const usedNames = new Set(existingProducts.map((p) => p.name.trim().toLowerCase()));

  const matchCategory = (label: string): string | null => {
    const q = label.trim().toLowerCase();
    if (!q) return null;
    const hit = categories.find(
      (c) =>
        c.slug.toLowerCase() === q ||
        c.nameEn.toLowerCase() === q ||
        c.nameRw.toLowerCase() === q ||
        c.nameFr.toLowerCase() === q ||
        c.nameEn.toLowerCase().includes(q)
    );
    return hit?.id ?? null;
  };

  let imported = 0;
  let skipped = 0;

  const productInserts: Array<{
    id: string;
    storeId: string;
    branchId: string;
    categoryId: string | null;
    name: string;
    description: string | null;
    sku: string | null;
    barcode: string | null;
    sellingPrice: number;
    costPrice: number | null;
    physicalStock: number;
    reservedStock: number;
    lowStockThreshold: number;
    visibility: 'PRIVATE' | 'STORE_CATALOG' | 'MARKETPLACE';
  }> = [];

  const movementInserts: Array<{
    storeId: string;
    branchId: string;
    productId: string;
    actorId: string;
    type: 'INITIAL';
    quantityDelta: number;
    beforePhysical: number;
    afterPhysical: number;
    beforeReserved: number;
    afterReserved: number;
    unitCost: number | null;
    note: string;
  }> = [];

  for (const row of payload.rows) {
    const skuTrim = row.sku.trim();
    const bcTrim = row.barcode.trim();
    const skuKey = skuTrim.toLowerCase();
    const bcKey = bcTrim.toLowerCase();
    const nameKey = row.name.trim().toLowerCase();

    if (
      payload.skipDuplicates &&
      ((skuKey && usedSkus.has(skuKey)) ||
        (bcKey && usedBarcodes.has(bcKey)) ||
        usedNames.has(nameKey))
    ) {
      skipped++;
      continue;
    }

    if (skuKey) usedSkus.add(skuKey);
    if (bcKey) usedBarcodes.add(bcKey);
    usedNames.add(nameKey);

    const productId = randomUUID();
    const costMinor =
      row.costPrice !== null && row.costPrice !== undefined
        ? francsToMinor(row.costPrice)
        : null;

    productInserts.push({
      id: productId,
      storeId: store.id,
      branchId: store.defaultBranch.id,
      categoryId: matchCategory(row.category),
      name: row.name,
      description: row.description.trim() || null,
      sku: skuTrim || null,
      barcode: bcTrim || null,
      sellingPrice: francsToMinor(row.sellingPrice),
      costPrice: costMinor,
      physicalStock: row.quantity,
      reservedStock: 0,
      lowStockThreshold: row.lowStockThreshold ?? store.defaultLowStockThreshold,
      visibility: row.visibility,
    });

    if (row.quantity > 0) {
      movementInserts.push({
        storeId: store.id,
        branchId: store.defaultBranch.id,
        productId,
        actorId: user.id,
        type: 'INITIAL',
        quantityDelta: row.quantity,
        beforePhysical: 0,
        afterPhysical: row.quantity,
        beforeReserved: 0,
        afterReserved: 0,
        unitCost: costMinor,
        note: 'Imported from spreadsheet',
      });
    }
    imported++;
  }

  if (productInserts.length > 0) {
    await prisma.$transaction(async (tx) => {
      await tx.storeProduct.createMany({ data: productInserts });
      if (movementInserts.length > 0) {
        await tx.stockMovement.createMany({ data: movementInserts });
      }
    });
  }

  return { data: { imported, skipped } };
});
