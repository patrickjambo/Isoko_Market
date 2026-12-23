import { Prisma } from '@prisma/client';
import { userRoute } from '@/lib/user-route';
import { prisma } from '@/lib/prisma';
import { ApiError } from '@/lib/api';
import { publish, publishTopic } from '@/lib/realtime';
import { francsToMinor } from '@/lib/utils';
import { getOrCreateSellerStore } from '@/lib/store/service';
import {
  adjustPhysicalStock,
  availableStockOf,
  syncProductAndLinkedListing,
} from '@/lib/store/inventory';
import { updateProductSchema } from '@/lib/validators/store';
import { notifyPublicDiscovery } from '@/lib/indexnow';

export const dynamic = 'force-dynamic';

/** GET /api/store/products/[id] — single store product with variants, recent movements & restocks. */
export const GET = userRoute(async (_req, ctx: { params: { id: string } }, { user }) => {
  const store = await getOrCreateSellerStore(user);
  const product = await prisma.storeProduct.findFirst({
    where: { id: ctx.params.id, storeId: store.id },
    include: {
      category: true,
      listing: { select: { id: true, title: true, status: true, price: true, stockQty: true } },
      variants: { where: { isActive: true }, orderBy: { createdAt: 'asc' } },
      movements: {
        orderBy: { createdAt: 'desc' },
        take: 25,
        include: { actor: { select: { fullName: true } }, variant: { select: { name: true } } },
      },
      restocks: {
        orderBy: { purchasedAt: 'desc' },
        take: 15,
        include: { variant: { select: { name: true } } },
      },
    },
  });
  if (!product) throw new ApiError('NOT_FOUND', 'Store product not found.');

  return {
    data: {
      product: {
        ...product,
        availableStock: availableStockOf(product.physicalStock, product.reservedStock),
        variants: product.variants.map((v) => ({
          ...v,
          availableStock: availableStockOf(v.physicalStock, v.reservedStock),
        })),
      },
    },
  };
});

/** PATCH /api/store/products/[id] — update metadata, variants, stock adjustment, or promote to Marketplace. */
export const PATCH = userRoute(async (req, ctx: { params: { id: string } }, { user }) => {
  const input = updateProductSchema.parse(await req.json().catch(() => ({})));
  const store = await getOrCreateSellerStore(user);

  const existing = await prisma.storeProduct.findFirst({
    where: { id: ctx.params.id, storeId: store.id, isActive: true },
    include: { variants: { where: { isActive: true } }, listing: true },
  });
  if (!existing) throw new ApiError('NOT_FOUND', 'Store product not found.');

  if (input.sku && input.sku !== existing.sku) {
    const clash = await prisma.storeProduct.findFirst({
      where: { storeId: store.id, sku: input.sku, isActive: true, id: { not: existing.id } },
      select: { id: true },
    });
    if (clash) throw new ApiError('CONFLICT', `SKU "${input.sku}" is already used.`);
  }
  if (input.barcode && input.barcode !== existing.barcode) {
    const clash = await prisma.storeProduct.findFirst({
      where: { storeId: store.id, barcode: input.barcode, isActive: true, id: { not: existing.id } },
      select: { id: true },
    });
    if (clash) throw new ApiError('CONFLICT', `Barcode "${input.barcode}" is already assigned.`);
  }

  const updated = await prisma.$transaction(async (tx) => {
    await tx.storeProduct.update({
      where: { id: existing.id },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.sellingPriceFrancs !== undefined
          ? { sellingPrice: francsToMinor(input.sellingPriceFrancs) }
          : {}),
        ...(input.costPriceFrancs !== undefined
          ? { costPrice: input.costPriceFrancs !== null ? francsToMinor(input.costPriceFrancs) : null }
          : {}),
        ...(input.categoryId !== undefined ? { categoryId: input.categoryId || null } : {}),
        ...(input.sku !== undefined ? { sku: input.sku || null } : {}),
        ...(input.barcode !== undefined ? { barcode: input.barcode || null } : {}),
        ...(input.photoUrls !== undefined ? { photoUrls: input.photoUrls } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.specifications !== undefined
          ? { specs: input.specifications === null ? Prisma.JsonNull : input.specifications }
          : {}),
        ...(input.lowStockThreshold !== undefined && input.lowStockThreshold !== null
          ? { lowStockThreshold: input.lowStockThreshold }
          : {}),
        ...(input.visibility !== undefined ? { visibility: input.visibility } : {}),
        ...(input.hasVariants !== undefined ? { hasVariants: input.hasVariants } : {}),
      },
    });

    // Replace/upsert variants when provided
    if (input.variants) {
      const keepIds = new Set<string>();
      for (const v of input.variants) {
        if (v.id && existing.variants.some((ev) => ev.id === v.id)) {
          keepIds.add(v.id);
          await tx.storeVariant.update({
            where: { id: v.id },
            data: {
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
            },
          });
        } else {
          const initialVarStock = Math.max(0, v.physicalStock ?? 0);
          const initialVarCost =
            v.costPriceFrancs !== null && v.costPriceFrancs !== undefined
              ? francsToMinor(v.costPriceFrancs)
              : null;
          const createdV = await tx.storeVariant.create({
            data: {
              productId: existing.id,
              name: v.name,
              options: v.attributes ?? {},
              sku: v.sku || null,
              barcode: v.barcode || null,
              sellingPrice:
                v.sellingPriceFrancs !== null && v.sellingPriceFrancs !== undefined
                  ? francsToMinor(v.sellingPriceFrancs)
                  : null,
              costPrice: initialVarCost,
              physicalStock: initialVarStock,
            },
          });
          if (initialVarStock > 0) {
            await tx.stockMovement.create({
              data: {
                storeId: store.id,
                branchId: existing.branchId,
                productId: existing.id,
                variantId: createdV.id,
                actorId: user.id,
                type: 'INITIAL',
                quantityDelta: initialVarStock,
                beforePhysical: 0,
                afterPhysical: initialVarStock,
                beforeReserved: 0,
                afterReserved: 0,
                unitCost: initialVarCost,
                note: 'Initial stock for newly added variant',
              },
            });
          }
          keepIds.add(createdV.id);
        }
      }
      // Deactivate removed variants that have no active reservations
      for (const ev of existing.variants) {
        if (!keepIds.has(ev.id) && ev.reservedStock === 0) {
          await tx.storeVariant.update({ where: { id: ev.id }, data: { isActive: false } });
        }
      }
      await tx.storeProduct.update({
        where: { id: existing.id },
        data: { hasVariants: keepIds.size > 0 },
      });
    }

    // Manual stock adjustment (audit logged)
    if (input.adjustStockDelta !== undefined && input.adjustStockDelta !== 0) {
      const mappedType =
        input.adjustType === 'DAMAGE'
          ? 'RETURN_DAMAGED'
          : input.adjustType === 'RESTOCK'
            ? 'RESTOCK'
            : 'ADJUSTMENT';
      await adjustPhysicalStock(tx, {
        storeId: store.id,
        branchId: existing.branchId,
        productId: existing.id,
        variantId: input.adjustVariantId ?? null,
        delta: input.adjustStockDelta,
        type: mappedType,
        actorId: user.id,
        note: input.adjustNote ?? 'Manual stock adjustment',
      });
    }

    // Promote STORE_CATALOG / PRIVATE product to public Marketplace Listing (1-to-1, no duplicate identity!)
    if (input.promoteToMarketplace) {
      if (existing.listingId) {
        await tx.storeProduct.update({
          where: { id: existing.id },
          data: { visibility: 'MARKETPLACE' },
        });
        await tx.listing.update({
          where: { id: existing.listingId },
          data: { status: 'ACTIVE' },
        });
      } else {
        const latest = await tx.storeProduct.findUniqueOrThrow({ where: { id: existing.id } });
        let categoryId = latest.categoryId;
        if (!categoryId) {
          const fallbackCat = await tx.category.findFirst({ select: { id: true } });
          if (!fallbackCat) throw new ApiError('BAD_REQUEST', 'Select a category before advertising on Marketplace.');
          categoryId = fallbackCat.id;
        }
        const avail = availableStockOf(latest.physicalStock, latest.reservedStock);
        const createdListing = await tx.listing.create({
          data: {
            sellerId: user.id,
            categoryId,
            kind: 'PRODUCT',
            title: latest.name,
            description: latest.description?.trim() || `${latest.name} — available from ${store.name}.`,
            price: Math.round(latest.sellingPrice),
            condition: input.promoteToMarketplace.condition ?? 'NEW',
            location:
              input.promoteToMarketplace.location ||
              store.location ||
              user.location ||
              'Rwanda',
            stockQty: avail,
            status: 'ACTIVE',
            images:
              latest.photoUrls.length > 0
                ? {
                    create: latest.photoUrls.map((url, idx) => ({ url, position: idx })),
                  }
                : undefined,
          },
          select: { id: true },
        });
        await tx.storeProduct.update({
          where: { id: existing.id },
          data: { listingId: createdListing.id, visibility: 'MARKETPLACE' },
        });
      }
    }

    // Propagate title/price/description/photos/visibility edits to linked Marketplace Listing
    const afterUpdate = await tx.storeProduct.findUniqueOrThrow({ where: { id: existing.id } });
    if (afterUpdate.listingId) {
      if (input.photoUrls !== undefined) {
        await tx.listingImage.deleteMany({ where: { listingId: afterUpdate.listingId } });
        if (input.photoUrls.length > 0) {
          await tx.listingImage.createMany({
            data: input.photoUrls.map((url, position) => ({
              listingId: afterUpdate.listingId!,
              url,
              position,
            })),
          });
        }
      }
      await tx.listing.update({
        where: { id: afterUpdate.listingId },
        data: {
          ...(input.name !== undefined ? { title: input.name } : {}),
          ...(input.description !== undefined && input.description
            ? { description: input.description }
            : {}),
          ...(input.categoryId !== undefined ? { categoryId: input.categoryId || null } : {}),
          ...(input.sellingPriceFrancs !== undefined
            ? { price: Math.round(francsToMinor(input.sellingPriceFrancs)) }
            : {}),
          ...(input.visibility !== undefined && !input.promoteToMarketplace
            ? { status: input.visibility === 'MARKETPLACE' ? 'ACTIVE' : 'PAUSED' }
            : {}),
        },
      });
    }

    await syncProductAndLinkedListing(tx, existing.id);

    return tx.storeProduct.findUniqueOrThrow({
      where: { id: existing.id },
      include: { variants: { where: { isActive: true } }, category: true, listing: true },
    });
  });

  if (updated.visibility !== 'PRIVATE' || existing.visibility !== 'PRIVATE' || updated.listingId) {
    notifyPublicDiscovery([
      `/profile/${user.id}`,
      ...(updated.listingId ? [`/marketplace/${updated.listingId}`] : []),
    ]);
  }

  return {
    data: {
      product: {
        ...updated,
        availableStock: availableStockOf(updated.physicalStock, updated.reservedStock),
      },
    },
  };
});

/** DELETE /api/store/products/[id] — archive/deactivate a store product (blocked if active reservations exist). */
export const DELETE = userRoute(async (_req, ctx: { params: { id: string } }, { user }) => {
  const store = await getOrCreateSellerStore(user);
  const product = await prisma.storeProduct.findFirst({
    where: { id: ctx.params.id, storeId: store.id, isActive: true },
    select: {
      id: true,
      reservedStock: true,
      listingId: true,
      listing: { select: { id: true, status: true } },
      variants: { where: { isActive: true }, select: { id: true, reservedStock: true } },
    },
  });
  if (!product) throw new ApiError('NOT_FOUND', 'Store product not found.');

  const activeReservationCount = await prisma.stockReservation.count({
    where: { productId: product.id, status: { in: ['ACTIVE', 'CONFIRMED'] } },
  });
  if (
    product.reservedStock > 0 ||
    product.variants.some((v) => v.reservedStock > 0) ||
    activeReservationCount > 0
  ) {
    throw new ApiError('CONFLICT', 'Cannot archive a product with active online reservations.');
  }

  let pausedListingId: string | null = null;

  await prisma.$transaction(async (tx) => {
    await tx.storeProduct.update({
      where: { id: product.id },
      data: { isActive: false, visibility: 'PRIVATE' },
    });

    if (product.listingId && product.listing && product.listing.status !== 'REMOVED') {
      await tx.listing.update({
        where: { id: product.listingId },
        data: { status: 'PAUSED' },
      });
      pausedListingId = product.listingId;
    }
  });

  if (pausedListingId) {
    const event = {
      type: 'entity_update',
      entity: 'listing',
      id: pausedListingId,
      status: 'PAUSED',
      reason: 'archived',
    } as const;
    publish(user.id, event);
    publishTopic(`listing:${pausedListingId}`, event);
  }
  notifyPublicDiscovery([
    `/profile/${user.id}`,
    ...(pausedListingId ? [`/marketplace/${pausedListingId}`] : []),
  ]);

  return { data: { ok: true } };
});
