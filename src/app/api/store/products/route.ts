import type { Prisma } from '@prisma/client';
import { userRoute } from '@/lib/user-route';
import { prisma } from '@/lib/prisma';
import { ApiError } from '@/lib/api';
import { francsToMinor } from '@/lib/utils';
import { getOrCreateSellerStore } from '@/lib/store/service';
import { availableStockOf, reconcileExpiredReservations } from '@/lib/store/inventory';
import { quickProductSchema } from '@/lib/validators/store';
import { notifyPublicDiscovery } from '@/lib/indexnow';

export const dynamic = 'force-dynamic';

/** GET /api/store/products — paginated, searchable, filterable store inventory. */
export const GET = userRoute(async (req, _ctx, { user }) => {
  const store = await getOrCreateSellerStore(user);
  await reconcileExpiredReservations({ storeId: store.id, cooldownMs: 15_000 });

  const sp = new URL(req.url).searchParams;
  const q = sp.get('q')?.trim() ?? '';
  const categoryId = sp.get('categoryId')?.trim() || undefined;
  const stockFilter = sp.get('stock') ?? 'all'; // all | in_stock | low_stock | out_of_stock
  const visibility = sp.get('visibility') || undefined;
  const page = Math.max(1, Number(sp.get('page') ?? 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(sp.get('pageSize') ?? 30) || 30));

  const where: Prisma.StoreProductWhereInput = {
    storeId: store.id,
    isActive: true,
    ...(categoryId ? { categoryId } : {}),
    ...(visibility && ['PRIVATE', 'STORE_CATALOG', 'MARKETPLACE'].includes(visibility)
      ? { visibility: visibility as 'PRIVATE' | 'STORE_CATALOG' | 'MARKETPLACE' }
      : {}),
    ...(q
      ? {
          OR: [
            { name: { contains: q, mode: 'insensitive' } },
            { sku: { contains: q, mode: 'insensitive' } },
            { barcode: { contains: q, mode: 'insensitive' } },
            { variants: { some: { OR: [{ sku: { contains: q, mode: 'insensitive' } }, { barcode: { contains: q, mode: 'insensitive' } }, { name: { contains: q, mode: 'insensitive' } }] } } },
          ],
        }
      : {}),
  };

  const enrichProduct = <
    T extends {
      physicalStock: number;
      reservedStock: number;
      lowStockThreshold: number;
      variants: Array<{ physicalStock: number; reservedStock: number }>;
    },
  >(
    p: T
  ) => {
    const avail = availableStockOf(p.physicalStock, p.reservedStock);
    const threshold = p.lowStockThreshold ?? store.defaultLowStockThreshold;
    return {
      ...p,
      availableStock: avail,
      effectiveThreshold: threshold,
      isLowStock: avail > 0 && avail <= threshold,
      isOutOfStock: avail === 0,
      variants: p.variants.map((v) => ({
        ...v,
        availableStock: availableStockOf(v.physicalStock, v.reservedStock),
      })),
    };
  };

  const productInclude = {
    category: { select: { id: true, slug: true, nameEn: true, nameRw: true, nameFr: true } },
    listing: { select: { id: true, status: true, title: true } },
    variants: {
      where: { isActive: true },
      orderBy: { createdAt: 'asc' as const },
    },
  };

  // Accurate stock-status filtering across arbitrarily large inventories (no 300-row cap)
  if (stockFilter === 'in_stock' || stockFilter === 'low_stock' || stockFilter === 'out_of_stock') {
    const candidates = await prisma.storeProduct.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
      select: { id: true, physicalStock: true, reservedStock: true, lowStockThreshold: true },
    });

    const matchedIds = candidates
      .filter((c) => {
        const avail = availableStockOf(c.physicalStock, c.reservedStock);
        const thresh = c.lowStockThreshold ?? store.defaultLowStockThreshold;
        if (stockFilter === 'out_of_stock') return avail === 0;
        if (stockFilter === 'low_stock') return avail > 0 && avail <= thresh;
        return avail > 0;
      })
      .map((c) => c.id);

    const pageIds = matchedIds.slice((page - 1) * pageSize, page * pageSize);
    const rows =
      pageIds.length > 0
        ? await prisma.storeProduct.findMany({
            where: { id: { in: pageIds } },
            include: productInclude,
          })
        : [];
    const byId = new Map(rows.map((r) => [r.id, r]));
    const ordered = pageIds
      .map((id) => byId.get(id))
      .filter((r): r is NonNullable<typeof r> => Boolean(r))
      .map(enrichProduct);

    return {
      data: { products: ordered, defaultThreshold: store.defaultLowStockThreshold },
      meta: {
        total: matchedIds.length,
        page,
        pageSize,
        totalPages: Math.max(1, Math.ceil(matchedIds.length / pageSize)),
      },
    };
  }

  const [total, rawItems] = await Promise.all([
    prisma.storeProduct.count({ where }),
    prisma.storeProduct.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: productInclude,
    }),
  ]);

  return {
    data: { products: rawItems.map(enrichProduct), defaultThreshold: store.defaultLowStockThreshold },
    meta: { total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) },
  };
});

/** POST /api/store/products — Quick Add single product (with optional variants). */
export const POST = userRoute(async (req, _ctx, { user }) => {
  const input = quickProductSchema.parse(await req.json().catch(() => ({})));
  const store = await getOrCreateSellerStore(user);

  const sku = input.sku?.trim() || null;
  const barcode = input.barcode?.trim() || null;
  if (sku) {
    const clash = await prisma.storeProduct.findFirst({
      where: { storeId: store.id, sku, isActive: true },
      select: { id: true },
    });
    if (clash) throw new ApiError('CONFLICT', `SKU "${sku}" is already used by another product.`);
  }
  if (barcode) {
    const clash = await prisma.storeProduct.findFirst({
      where: { storeId: store.id, barcode, isActive: true },
      select: { id: true },
    });
    if (clash) throw new ApiError('CONFLICT', `Barcode "${barcode}" is already assigned to another product.`);
  }

  const sellingPrice = francsToMinor(input.sellingPriceFrancs);
  const costPrice =
    input.costPriceFrancs !== null && input.costPriceFrancs !== undefined
      ? francsToMinor(input.costPriceFrancs)
      : null;

  const variants = (input.variants ?? []).filter((v) => v.name.trim().length > 0);
  const hasVariants = variants.length > 0;
  const totalVariantStock = hasVariants
    ? variants.reduce((sum, v) => sum + Math.max(0, v.physicalStock ?? 0), 0)
    : input.physicalStock;

  const product = await prisma.$transaction(async (tx) => {
    const created = await tx.storeProduct.create({
      data: {
        storeId: store.id,
        branchId: store.defaultBranch.id,
        categoryId: input.categoryId || null,
        name: input.name,
        description: input.description || null,
        specs: input.specifications ? input.specifications : undefined,
        photoUrls: input.photoUrls ?? [],
        sku,
        barcode,
        sellingPrice,
        costPrice,
        physicalStock: totalVariantStock,
        reservedStock: 0,
        lowStockThreshold: input.lowStockThreshold ?? store.defaultLowStockThreshold,
        visibility: input.visibility,
        hasVariants,
        variants: hasVariants
          ? {
              create: variants.map((v) => ({
                name: v.name,
                options: v.attributes ?? {},
                sku: v.sku || null,
                barcode: v.barcode || null,
                sellingPrice:
                  v.sellingPriceFrancs !== null && v.sellingPriceFrancs !== undefined
                    ? francsToMinor(v.sellingPriceFrancs)
                    : null,
                costPrice:
                  v.costPriceFrancs !== null && v.costPriceFrancs !== undefined
                    ? francsToMinor(v.costPriceFrancs)
                    : null,
                physicalStock: Math.max(0, v.physicalStock ?? 0),
                reservedStock: 0,
              })),
            }
          : undefined,
      },
      include: { variants: true, category: true },
    });

    if (totalVariantStock > 0) {
      if (hasVariants) {
        for (const v of created.variants) {
          if (v.physicalStock > 0) {
            await tx.stockMovement.create({
              data: {
                storeId: store.id,
                branchId: store.defaultBranch.id,
                productId: created.id,
                variantId: v.id,
                actorId: user.id,
                type: 'INITIAL',
                quantityDelta: v.physicalStock,
                beforePhysical: 0,
                afterPhysical: v.physicalStock,
                beforeReserved: 0,
                afterReserved: 0,
                unitCost: v.costPrice ?? costPrice,
                note: 'Initial variant stock',
              },
            });
          }
        }
      } else {
        await tx.stockMovement.create({
          data: {
            storeId: store.id,
            branchId: store.defaultBranch.id,
            productId: created.id,
            actorId: user.id,
            type: 'INITIAL',
            quantityDelta: totalVariantStock,
            beforePhysical: 0,
            afterPhysical: totalVariantStock,
            beforeReserved: 0,
            afterReserved: 0,
            unitCost: costPrice,
            note: 'Initial stock on product creation',
          },
        });
      }
    }

    return created;
  });

  if (product.visibility !== 'PRIVATE') {
    notifyPublicDiscovery([`/profile/${user.id}`]);
  }

  return {
    data: {
      product: {
        ...product,
        availableStock: availableStockOf(product.physicalStock, product.reservedStock),
      },
    },
  };
});
