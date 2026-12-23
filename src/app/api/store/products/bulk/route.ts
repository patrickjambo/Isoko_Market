import { userRoute } from '@/lib/user-route';
import { prisma } from '@/lib/prisma';
import { ApiError } from '@/lib/api';
import { francsToMinor } from '@/lib/utils';
import { getOrCreateSellerStore } from '@/lib/store/service';
import { bulkProductsSchema } from '@/lib/validators/store';

export const dynamic = 'force-dynamic';

/** POST /api/store/products/bulk — save multiple products together from Bulk Add table. */
export const POST = userRoute(async (req, _ctx, { user }) => {
  const { items } = bulkProductsSchema.parse(await req.json().catch(() => ({})));
  const store = await getOrCreateSellerStore(user);

  // Check duplicate SKUs/barcodes inside payload and against existing inventory
  const skus = items.map((i) => i.sku?.trim()).filter((v): v is string => Boolean(v));
  const barcodes = items.map((i) => i.barcode?.trim()).filter((v): v is string => Boolean(v));

  if (new Set(skus).size !== skus.length) {
    throw new ApiError('BAD_REQUEST', 'Duplicate SKUs found inside your bulk list.');
  }
  if (new Set(barcodes).size !== barcodes.length) {
    throw new ApiError('BAD_REQUEST', 'Duplicate barcodes found inside your bulk list.');
  }

  if (skus.length > 0 || barcodes.length > 0) {
    const conflicts = await prisma.storeProduct.findMany({
      where: {
        storeId: store.id,
        isActive: true,
        OR: [
          ...(skus.length > 0 ? [{ sku: { in: skus } }] : []),
          ...(barcodes.length > 0 ? [{ barcode: { in: barcodes } }] : []),
        ],
      },
      select: { sku: true, barcode: true, name: true },
    });
    if (conflicts.length > 0) {
      const c = conflicts[0]!;
      throw new ApiError(
        'CONFLICT',
        `Conflict with existing product "${c.name}" (${c.sku ?? c.barcode}).`
      );
    }
  }

  const created = await prisma.$transaction(async (tx) => {
    const results = [];
    for (const row of items) {
      const costMinor =
        row.costPriceFrancs !== null && row.costPriceFrancs !== undefined
          ? francsToMinor(row.costPriceFrancs)
          : null;
      const p = await tx.storeProduct.create({
        data: {
          storeId: store.id,
          branchId: store.defaultBranch.id,
          categoryId: row.categoryId || null,
          name: row.name,
          description: row.description || null,
          sku: row.sku?.trim() || null,
          barcode: row.barcode?.trim() || null,
          sellingPrice: francsToMinor(row.sellingPriceFrancs),
          costPrice: costMinor,
          physicalStock: row.physicalStock,
          reservedStock: 0,
          lowStockThreshold: row.lowStockThreshold ?? store.defaultLowStockThreshold,
          visibility: row.visibility,
        },
        select: { id: true, name: true, physicalStock: true, sellingPrice: true },
      });
      if (row.physicalStock > 0) {
        await tx.stockMovement.create({
          data: {
            storeId: store.id,
            branchId: store.defaultBranch.id,
            productId: p.id,
            actorId: user.id,
            type: 'INITIAL',
            quantityDelta: row.physicalStock,
            beforePhysical: 0,
            afterPhysical: row.physicalStock,
            beforeReserved: 0,
            afterReserved: 0,
            unitCost: costMinor,
            note: 'Added via bulk entry',
          },
        });
      }
      results.push(p);
    }
    return results;
  });

  return { data: { createdCount: created.length, items: created } };
});
