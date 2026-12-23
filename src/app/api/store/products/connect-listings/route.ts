import { userRoute } from '@/lib/user-route';
import { prisma } from '@/lib/prisma';
import { ApiError } from '@/lib/api';
import { francsToMinor } from '@/lib/utils';
import { getOrCreateSellerStore } from '@/lib/store/service';
import { connectListingsSchema } from '@/lib/validators/store';

export const dynamic = 'force-dynamic';

/** GET /api/store/products/connect-listings — seller's existing Marketplace products not yet in Store Management. */
export const GET = userRoute(async (_req, _ctx, { user }) => {
  await getOrCreateSellerStore(user);
  const listings = await prisma.listing.findMany({
    where: {
      sellerId: user.id,
      kind: 'PRODUCT',
      status: { in: ['ACTIVE', 'PAUSED'] },
      storeProduct: null,
    },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      title: true,
      price: true,
      stockQty: true,
      status: true,
      category: { select: { id: true, nameEn: true } },
      images: { take: 1, orderBy: { position: 'asc' }, select: { url: true } },
    },
  });

  return { data: { listings } };
});

/** POST /api/store/products/connect-listings — connect selected Marketplace listings 1-to-1 into Store Inventory. */
export const POST = userRoute(async (req, _ctx, { user }) => {
  const { items } = connectListingsSchema.parse(await req.json().catch(() => ({})));
  const store = await getOrCreateSellerStore(user);

  const listingIds = items.map((i) => i.listingId);
  const owned = await prisma.listing.findMany({
    where: {
      id: { in: listingIds },
      sellerId: user.id,
      kind: 'PRODUCT',
      storeProduct: null,
    },
    include: {
      images: { orderBy: { position: 'asc' }, select: { url: true } },
    },
  });

  const ownedMap = new Map(owned.map((l) => [l.id, l]));
  if (ownedMap.size === 0) {
    throw new ApiError('BAD_REQUEST', 'No eligible unlinked marketplace products were selected.');
  }

  const connected = await prisma.$transaction(async (tx) => {
    const out = [];
    for (const item of items) {
      const l = ownedMap.get(item.listingId);
      if (!l) continue;

      const costMinor =
        item.costPriceFrancs !== null && item.costPriceFrancs !== undefined
          ? francsToMinor(item.costPriceFrancs)
          : null;

      const sp = await tx.storeProduct.create({
        data: {
          storeId: store.id,
          branchId: store.defaultBranch.id,
          listingId: l.id,
          categoryId: l.categoryId,
          name: l.title,
          description: l.description,
          photoUrls: l.images.map((im) => im.url),
          sku: item.sku?.trim() || null,
          barcode: item.barcode?.trim() || null,
          sellingPrice: l.price,
          costPrice: costMinor,
          physicalStock: item.physicalStock,
          reservedStock: 0,
          lowStockThreshold: item.lowStockThreshold ?? store.defaultLowStockThreshold,
          visibility: 'MARKETPLACE',
        },
        select: { id: true, name: true, listingId: true, physicalStock: true },
      });

      await tx.listing.update({
        where: { id: l.id },
        data: { stockQty: item.physicalStock },
      });

      if (item.physicalStock > 0) {
        await tx.stockMovement.create({
          data: {
            storeId: store.id,
            branchId: store.defaultBranch.id,
            productId: sp.id,
            actorId: user.id,
            type: 'INITIAL',
            quantityDelta: item.physicalStock,
            beforePhysical: 0,
            afterPhysical: item.physicalStock,
            beforeReserved: 0,
            afterReserved: 0,
            unitCost: costMinor,
            referenceType: 'LISTING',
            referenceId: l.id,
            note: 'Connected existing marketplace listing to Store Management',
          },
        });
      }

      out.push(sp);
    }
    return out;
  });

  return { data: { connectedCount: connected.length, items: connected } };
});
