import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockFindFirst = vi.fn();
const mockCount = vi.fn();
const mockUserUpdate = vi.fn();

vi.mock('@/lib/prisma', () => ({
  prisma: {
    listing: {
      findFirst: (...args: unknown[]) => mockFindFirst(...args),
      count: (...args: unknown[]) => mockCount(...args),
    },
    user: {
      update: (...args: unknown[]) => mockUserUpdate(...args),
    },
  },
}));

import {
  getSellerPublishingDefaults,
  persistInitialSellerDefaults,
} from '@/lib/seller-defaults';
import {
  RWANDA_PROVINCES,
  RWANDA_KIGALI_SECTORS,
  formatManualLocation,
  districtCentroid,
  rwandaCoords,
} from '@/lib/rwanda';
import { updateProfileSchema } from '@/lib/validators/misc';
import { createListingSchema, draftDataSchema } from '@/lib/validators/listing';

beforeEach(() => {
  mockFindFirst.mockReset();
  mockCount.mockReset();
  mockUserUpdate.mockReset();
});

describe('getSellerPublishingDefaults', () => {
  it('returns empty defaults cleanly when unauthenticated', async () => {
    const res = await getSellerPublishingDefaults(null);
    expect(res.hasSavedLocation).toBe(false);
    expect(res.hasSavedContact).toBe(false);
    expect(res.listingCount).toBe(0);
    expect(mockFindFirst).not.toHaveBeenCalled();
  });

  it('reuses saved profile location/phone first and pulls remaining contact channels from latest listing', async () => {
    mockFindFirst.mockResolvedValueOnce({
      location: 'Musanze',
      latitude: -1.5,
      longitude: 29.6,
      showPhone: true,
      contactInfo: {
        phone: '+250788000111',
        whatsapp: '+250788999888',
        instagram: '@kigali_shop',
      },
    });
    mockCount.mockResolvedValueOnce(3);

    const res = await getSellerPublishingDefaults({
      id: 'u_1',
      fullName: 'Aline Uwase',
      businessName: 'Aline Electronics',
      email: 'aline@zenova.rw',
      phone: '+250788222333',
      location: 'Gasabo, Kimironko, Kigali City',
      latitude: -1.93,
      longitude: 30.13,
    });

    // Profile values take priority over a listing override, so profile edits flow forward.
    expect(res.sellerName).toBe('Aline Electronics');
    expect(res.location).toBe('Gasabo, Kimironko, Kigali City');
    expect(res.latitude).toBe(-1.93);
    expect(res.contact.phone).toBe('+250788222333');
    expect(res.contact.whatsapp).toBe('+250788999888');
    expect(res.contact.email).toBe('aline@zenova.rw');
    expect(res.contact.instagram).toBe('kigali_shop');
    expect(res.showPhone).toBe(true);
    expect(res.hasSavedLocation).toBe(true);
    expect(res.hasSavedContact).toBe(true);
    expect(res.hasPreviousListings).toBe(true);
    expect(res.listingCount).toBe(3);
  });

  it('falls back to latest listing location when user profile location is empty', async () => {
    mockFindFirst.mockResolvedValueOnce({
      location: 'Huye',
      latitude: -2.596,
      longitude: 29.739,
      showPhone: false,
      contactInfo: null,
    });
    mockCount.mockResolvedValueOnce(1);

    const res = await getSellerPublishingDefaults({
      id: 'u_2',
      fullName: 'Eric Mugisha',
      businessName: null,
      email: 'eric@example.rw',
      phone: null,
      location: null,
      latitude: null,
      longitude: null,
    });

    expect(res.location).toBe('Huye');
    expect(res.latitude).toBe(-2.596);
    expect(res.showPhone).toBe(false);
    expect(res.hasSavedLocation).toBe(true);
  });
});

describe('persistInitialSellerDefaults', () => {
  it('saves initial location and valid phone when seller profile is still empty', async () => {
    mockUserUpdate.mockResolvedValueOnce({});
    await persistInitialSellerDefaults(
      { id: 'u_new', location: null, phone: null },
      {
        location: 'Gasabo, Kimironko, Kigali City',
        latitude: -1.93,
        longitude: 30.13,
        contactInfo: { phone: '0788123456' },
      }
    );

    expect(mockUserUpdate).toHaveBeenCalledWith({
      where: { id: 'u_new' },
      data: {
        location: 'Gasabo, Kimironko, Kigali City',
        latitude: -1.93,
        longitude: 30.13,
        phone: '+250788123456',
      },
    });
  });

  it('does NOT overwrite existing seller profile location or phone when publishing a listing in another location', async () => {
    await persistInitialSellerDefaults(
      { id: 'u_existing', location: 'Kigali, Gasabo', phone: '+250788111111' },
      {
        location: 'Musanze',
        latitude: -1.4998,
        longitude: 29.6339,
        contactInfo: { phone: '0788999999' },
      }
    );

    expect(mockUserUpdate).not.toHaveBeenCalled();
  });
});

describe('Manual & GPS location helpers', () => {
  it('covers all 5 provinces and 30 districts of Rwanda plus Kigali sectors', () => {
    expect(Object.keys(RWANDA_PROVINCES)).toHaveLength(5);
    const totalDistricts = Object.values(RWANDA_PROVINCES).reduce((sum, list) => sum + list.length, 0);
    expect(totalDistricts).toBe(30);
    expect(RWANDA_KIGALI_SECTORS.Gasabo).toContain('Kimironko');
  });

  it('formats manual Rwanda and international locations cleanly without duplicates', () => {
    expect(
      formatManualLocation({
        country: 'Rwanda',
        province: 'Kigali City',
        district: 'Gasabo',
        sector: 'Kimironko',
        cell: 'Bibare',
      })
    ).toBe('Gasabo, Kimironko, Bibare, Kigali City');

    expect(
      formatManualLocation({
        country: 'Kenya',
        sector: 'Westlands',
        cell: 'Nairobi',
      })
    ).toBe('Westlands, Nairobi, Kenya');
  });

  it('provides district centroid fallback and filters out non-Rwanda GPS coordinates', () => {
    expect(districtCentroid('Huye')).toEqual({ lat: -2.596, lng: 29.739 });
    expect(rwandaCoords(51.5074, -0.1278)).toEqual({ latitude: null, longitude: null });
    expect(rwandaCoords(-1.9536, 30.0606)).toEqual({ latitude: -1.9536, longitude: 30.0606 });
  });
});

describe('Profile & draft validators', () => {
  it('validates optional primary phone on profile updates while allowing clearing', () => {
    expect(updateProfileSchema.parse({ phone: '0788123456' }).phone).toBe('0788123456');
    expect(updateProfileSchema.parse({ phone: '' }).phone).toBe('');
    expect(() => updateProfileSchema.parse({ phone: '123' })).toThrow(/Rwandan phone/);
  });

  it('allows omitting or leaving listing location empty', () => {
    const omitted = createListingSchema.parse({
      title: 'Online Logo Design',
      description: 'Professional logo design delivered digitally.',
    });
    expect(omitted.location).toBe('');

    const empty = createListingSchema.parse({
      title: 'Online Tutoring',
      description: 'Remote math tutoring sessions via video call.',
      location: '',
    });
    expect(empty.location).toBe('');
  });

  it('preserves contactInfo in listing draft autosave schema', () => {
    const draft = draftDataSchema.parse({
      title: 'Office Chair',
      contactInfo: { phone: '0788123456', whatsapp: '0788123456' },
    });
    expect(draft.contactInfo?.phone).toBe('0788123456');
    expect(draft.contactInfo?.whatsapp).toBe('0788123456');
  });
});
