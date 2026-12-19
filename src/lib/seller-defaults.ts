import { prisma } from './prisma';
import { asContact, cleanContact, type ContactChannels } from './contact';
import { isValidRwandaPhone, normalizeRwandaPhone } from './phone';
import { rwandaCoords } from './rwanda';
import type { User } from '@prisma/client';

/**
 * Reusable seller profile information retrieved for publishing new listings.
 * Distinguishes seller-level defaults (kept on User + latest contact preferences)
 * from per-listing details so sellers don't re-enter contact/location repeatedly.
 */
export type SellerPublishingDefaults = {
  sellerName: string;
  fullName: string;
  businessName: string;
  email: string;
  phone: string;
  location: string;
  latitude: number | null;
  longitude: number | null;
  showPhone: boolean;
  contact: ContactChannels;
  hasSavedLocation: boolean;
  hasSavedContact: boolean;
  hasPreviousListings: boolean;
  listingCount: number;
};

/**
 * Assemble reusable seller defaults from the authenticated User record plus the
 * seller's latest non-removed listing (only for fields not yet stored on User).
 * User profile location/phone ALWAYS take priority over past listings so edits
 * to the seller profile immediately carry forward to future listings.
 */
export async function getSellerPublishingDefaults(
  user: Pick<
    User,
    | 'id'
    | 'fullName'
    | 'businessName'
    | 'email'
    | 'phone'
    | 'location'
    | 'latitude'
    | 'longitude'
  > | null
): Promise<SellerPublishingDefaults> {
  if (!user) {
    return {
      sellerName: '',
      fullName: '',
      businessName: '',
      email: '',
      phone: '',
      location: '',
      latitude: null,
      longitude: null,
      showPhone: false,
      contact: {},
      hasSavedLocation: false,
      hasSavedContact: false,
      hasPreviousListings: false,
      listingCount: 0,
    };
  }

  const [latestListing, listingCount] = await Promise.all([
    prisma.listing.findFirst({
      where: { sellerId: user.id, status: { not: 'REMOVED' } },
      orderBy: { createdAt: 'desc' },
      select: {
        location: true,
        latitude: true,
        longitude: true,
        showPhone: true,
        contactInfo: true,
      },
    }),
    prisma.listing.count({
      where: { sellerId: user.id, status: { not: 'REMOVED' } },
    }),
  ]);

  const latestContact = asContact(latestListing?.contactInfo) ?? {};
  const profileLocation = user.location?.trim() ?? '';
  const fallbackLocation = latestListing?.location?.trim() ?? '';
  const location = profileLocation || fallbackLocation;

  const latitude = profileLocation
    ? (user.latitude ?? null)
    : (latestListing?.latitude ?? null);
  const longitude = profileLocation
    ? (user.longitude ?? null)
    : (latestListing?.longitude ?? null);

  const primaryPhone = user.phone?.trim() || latestContact.phone?.trim() || '';
  const contactEmail = latestContact.email?.trim() || user.email?.trim() || '';

  const contact = cleanContact({
    phone: primaryPhone || undefined,
    whatsapp: latestContact.whatsapp || undefined,
    email: contactEmail || undefined,
    instagram: latestContact.instagram || undefined,
  }) ?? {};

  const showPhone = latestListing ? latestListing.showPhone : Boolean(primaryPhone);

  return {
    sellerName: user.businessName?.trim() || user.fullName,
    fullName: user.fullName,
    businessName: user.businessName?.trim() ?? '',
    email: user.email?.trim() ?? '',
    phone: primaryPhone,
    location,
    latitude,
    longitude,
    showPhone,
    contact,
    hasSavedLocation: location.length >= 2,
    hasSavedContact: Boolean(primaryPhone || contact.whatsapp || contact.email || contact.instagram),
    hasPreviousListings: listingCount > 0,
    listingCount,
  };
}

/**
 * First-listing profile bootstrap: when a seller publishes a listing and their
 * permanent profile does NOT yet have a saved location (or phone), save it as
 * their initial default. NEVER overwrites existing seller profile fields so
 * posting an item in a different district keeps the seller's permanent profile intact.
 */
export async function persistInitialSellerDefaults(
  user: Pick<User, 'id' | 'location' | 'phone'>,
  input: {
    location?: string;
    latitude?: number | null;
    longitude?: number | null;
    contactInfo?: ContactChannels | null;
  }
): Promise<void> {
  const patch: {
    location?: string;
    latitude?: number | null;
    longitude?: number | null;
    phone?: string;
  } = {};

  if (!user.location?.trim() && input.location?.trim()) {
    patch.location = input.location.trim();
    const coords = rwandaCoords(input.latitude, input.longitude);
    if (coords.latitude != null && coords.longitude != null) {
      patch.latitude = coords.latitude;
      patch.longitude = coords.longitude;
    }
  }

  const candidatePhone = input.contactInfo?.phone?.trim() || input.contactInfo?.whatsapp?.trim();
  if (!user.phone?.trim() && candidatePhone && isValidRwandaPhone(candidatePhone)) {
    const normalized = normalizeRwandaPhone(candidatePhone);
    if (normalized) patch.phone = normalized;
  }

  if (Object.keys(patch).length === 0) return;

  try {
    await prisma.user.update({ where: { id: user.id }, data: patch });
  } catch {
    // Retry without phone in case of a unique constraint collision on User.phone,
    // so listing creation never fails because another account holds that phone.
    if (patch.phone && patch.location) {
      await prisma.user
        .update({
          where: { id: user.id },
          data: {
            location: patch.location,
            ...(patch.latitude != null && patch.longitude != null
              ? { latitude: patch.latitude, longitude: patch.longitude }
              : {}),
          },
        })
        .catch(() => {});
    }
  }
}
