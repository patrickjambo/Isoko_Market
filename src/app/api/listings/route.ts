import type { NextRequest } from 'next/server';
import { route, jsonOk, ApiError } from '@/lib/api';
import { requireUser } from '@/lib/auth';
import { rwandaCoords } from '@/lib/rwanda';
import { prisma } from '@/lib/prisma';
import { createListingSchema, listingFilterSchema } from '@/lib/validators/listing';
import { cleanContact } from '@/lib/contact';
import { francsToMinor } from '@/lib/utils';
import { searchListings } from '@/lib/queries';
import { emitAdmin } from '@/lib/admin-realtime';
import { notifyMatchingListingAlerts } from '@/lib/listing-alert';
import { rateLimit } from '@/lib/rate-limit';
import { queueListingImageIndexing } from '@/lib/index-listing-images';
import { persistInitialSellerDefaults } from '@/lib/seller-defaults';
import { notifyPublicDiscovery } from '@/lib/indexnow';

/** GET /api/listings — public, filtered search (also used by the mobile app). */
export const GET = route(async (req: NextRequest) => {
  const params = Object.fromEntries(new URL(req.url).searchParams);
  const filter = listingFilterSchema.parse(params);
  const result = await searchListings(filter);
  return jsonOk(result);
});

/** POST /api/listings — create a listing (free core action; any logged-in user). */
export const POST = route(async (req: NextRequest) => {
  const user = await requireUser();

  const limit = rateLimit(`listing:${user.id}`, 30, 60 * 60 * 1000);
  if (!limit.success) {
    throw new ApiError('RATE_LIMITED', 'Listing creation limit reached for this hour. Please try again later.');
  }

  const input = createListingSchema.parse(await req.json().catch(() => ({})));

  const listing = await prisma.listing.create({
    data: {
      sellerId: user.id,
      title: input.title,
      description: input.description,
      price: francsToMinor(input.price),
      categoryId: input.categoryId ?? null,
      kind: input.kind ?? 'PRODUCT',
      condition: input.condition,
      location: input.location,
      ...rwandaCoords(input.latitude, input.longitude),
      ...(cleanContact(input.contactInfo) ? { contactInfo: cleanContact(input.contactInfo)! } : {}),
      ...(input.specs?.length ? { specs: input.specs } : {}),
      images: {
        create: input.images.map((url, position) => ({ url, position })),
      },
    },
    select: { id: true, title: true, description: true, categoryId: true, kind: true, condition: true, location: true, price: true },
  });

  // Adopt BUYER→SELLER on first listing so the role reflects usage. This fires
  // ONLY for BUYER: an ADMIN who sells keeps ADMIN, because for admins `role` is
  // a staff-permission level, not a marketplace identity (see role-visibility).
  // So never read `role === 'SELLER'` as "has sold something" — it would miss
  // admin-initiated sales; query the user's listings for that.
  if (user.role === 'BUYER') {
    await prisma.user.update({ where: { id: user.id }, data: { role: 'SELLER' } });
  }
  await persistInitialSellerDefaults(user, {
    location: input.location,
    latitude: input.latitude,
    longitude: input.longitude,
    contactInfo: input.contactInfo,
  });

  try {
    await emitAdmin('listing.created', `New listing: ${input.title}`);
    await notifyMatchingListingAlerts({ ...listing, sellerId: user.id });
  } catch (err) {
    console.error('[listings] Failed to emit admin or notify alerts:', err);
  }

  // Queue AI visual description generation in background (powers visual search)
  queueListingImageIndexing(listing.id);
  notifyPublicDiscovery([`/marketplace/${listing.id}`, `/profile/${user.id}`]);

  return jsonOk({ id: listing.id }, { status: 201 });
});
