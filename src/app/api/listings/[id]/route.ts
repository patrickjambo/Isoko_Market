import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { route, jsonOk, ApiError } from '@/lib/api';
import { requireUser } from '@/lib/auth';
import { rwandaCoords } from '@/lib/rwanda';
import { authorize } from '@/lib/authz';
import { prisma } from '@/lib/prisma';
import { publish, publishTopic } from '@/lib/realtime';
import { createListingSchema } from '@/lib/validators/listing';
import { cleanContact } from '@/lib/contact';
import { francsToMinor } from '@/lib/utils';
import { queueListingImageIndexing } from '@/lib/index-listing-images';
import { notifyPublicDiscovery } from '@/lib/indexnow';
import {
  adjustPhysicalStock,
  syncProductAndLinkedListing,
} from '@/lib/store/inventory';

const patchSchema = z.object({
  status: z.enum(['ACTIVE', 'SOLD', 'REMOVED', 'PAUSED']),
});

/** PUT /api/listings/[id] — owner edits their listing (title, price, photos, …). */
export const PUT = route(async (req: NextRequest, ctx: { params: { id: string } }) => {
  const user = await requireUser();
  const input = createListingSchema.parse(await req.json().catch(() => ({})));

  const listing = await prisma.listing.findUnique({
    where: { id: ctx.params.id },
    select: {
      sellerId: true,
      storeProduct: {
        select: {
          id: true,
          storeId: true,
          branchId: true,
          hasVariants: true,
          physicalStock: true,
          reservedStock: true,
        },
      },
    },
  });
  if (!listing) throw new ApiError('NOT_FOUND', 'Listing not found.');
  await authorize(user, 'listing:setStatus', listing, {
    message: 'You can only edit your own listings.',
  });

  const contact = cleanContact(input.contactInfo);
  const priceMinor = francsToMinor(input.price);

  await prisma.$transaction(async (tx) => {
    await tx.listingImage.deleteMany({ where: { listingId: ctx.params.id } });
    await tx.listing.update({
      where: { id: ctx.params.id },
      data: {
        title: input.title,
        description: input.description,
        price: priceMinor,
        categoryId: input.categoryId ?? null,
        kind: input.kind,
        condition: input.condition,
        location: input.location,
        ...(input.latitude !== undefined || input.longitude !== undefined
          ? rwandaCoords(input.latitude, input.longitude)
          : {}),
        tags: input.tags,
        specs: input.specs === undefined ? undefined : input.specs.length ? input.specs : Prisma.DbNull,
        showPhone: input.showPhone,
        contactInfo: contact ?? Prisma.DbNull,
        ...(input.stockQty === undefined
          ? {}
          : input.stockQty === null || input.stockQty <= 0
            ? { stockQty: null }
            : { stockQty: input.stockQty }),
        images: { create: input.images.map((url, position) => ({ url, position })) },
      },
    });

    if (listing.storeProduct) {
      await tx.storeProduct.update({
        where: { id: listing.storeProduct.id },
        data: {
          name: input.title,
          description: input.description,
          sellingPrice: priceMinor,
          categoryId: input.categoryId ?? null,
          photoUrls: input.images,
        },
      });
      if (
        !listing.storeProduct.hasVariants &&
        input.stockQty !== undefined &&
        input.stockQty !== null &&
        input.stockQty >= 0
      ) {
        const targetPhysical = input.stockQty + listing.storeProduct.reservedStock;
        const delta = targetPhysical - listing.storeProduct.physicalStock;
        if (delta !== 0) {
          await adjustPhysicalStock(tx, {
            storeId: listing.storeProduct.storeId,
            branchId: listing.storeProduct.branchId,
            productId: listing.storeProduct.id,
            delta,
            type: 'ADJUSTMENT',
            actorId: user.id,
            note: 'Synced from listing edit',
          });
        }
      }
      await syncProductAndLinkedListing(tx, listing.storeProduct.id);
    }
  });

  publishTopic(`listing:${ctx.params.id}`, {
    type: 'entity_update',
    entity: 'listing',
    id: ctx.params.id,
    status: 'ACTIVE',
    reason: 'edited',
  });

  queueListingImageIndexing(ctx.params.id);
  notifyPublicDiscovery([`/marketplace/${ctx.params.id}`, `/profile/${user.id}`]);

  return jsonOk({ id: ctx.params.id });
});

/** PATCH /api/listings/[id] — owner-only status change (e.g. "mark as sold"). */
export const PATCH = route(async (req: NextRequest, ctx: { params: { id: string } }) => {
  const user = await requireUser();
  const { status } = patchSchema.parse(await req.json().catch(() => ({})));

  const listing = await prisma.listing.findUnique({
    where: { id: ctx.params.id },
    select: { sellerId: true, storeProduct: { select: { id: true } } },
  });
  if (!listing) throw new ApiError('NOT_FOUND', 'Listing not found.');
  await authorize(user, 'listing:setStatus', listing, {
    message: 'You can only change your own listings.',
  });

  await prisma.$transaction(async (tx) => {
    await tx.listing.update({
      where: { id: ctx.params.id },
      data: { status, ...(status === 'ACTIVE' ? { staleNudgedAt: null } : {}) },
    });
    if (listing.storeProduct) {
      await tx.storeProduct.update({
        where: { id: listing.storeProduct.id },
        data: {
          visibility:
            status === 'ACTIVE'
              ? 'MARKETPLACE'
              : status === 'REMOVED'
                ? 'PRIVATE'
                : 'STORE_CATALOG',
        },
      });
    }
  });

  const event = { type: 'entity_update', entity: 'listing', id: ctx.params.id, status } as const;
  publish(user.id, event);
  publishTopic(`listing:${ctx.params.id}`, event);
  notifyPublicDiscovery([`/marketplace/${ctx.params.id}`, `/profile/${user.id}`]);

  return jsonOk({ ok: true, status });
});

/** DELETE /api/listings/[id] — soft-remove (owner only). */
export const DELETE = route(async (_req: NextRequest, ctx: { params: { id: string } }) => {
  const user = await requireUser();
  const listing = await prisma.listing.findUnique({
    where: { id: ctx.params.id },
    select: { sellerId: true, storeProduct: { select: { id: true } } },
  });
  if (!listing) throw new ApiError('NOT_FOUND', 'Listing not found.');
  await authorize(user, 'listing:delete', listing);

  await prisma.$transaction(async (tx) => {
    await tx.listing.update({ where: { id: ctx.params.id }, data: { status: 'REMOVED' } });
    if (listing.storeProduct) {
      await tx.storeProduct.update({
        where: { id: listing.storeProduct.id },
        data: { visibility: 'PRIVATE' },
      });
    }
  });
  notifyPublicDiscovery([`/marketplace/${ctx.params.id}`, `/profile/${user.id}`]);
  return jsonOk({ ok: true });
});
