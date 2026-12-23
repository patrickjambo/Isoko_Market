import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import type { User } from '@prisma/client';

let activeUser: User | null = null;

vi.mock('@/lib/auth', () => ({
  requireUser: vi.fn(async () => {
    if (!activeUser) throw new Error('Unauthenticated');
    return activeUser;
  }),
  getCurrentUser: vi.fn(async () => activeUser),
}));

describe('Store Product Archiving Sync Route (DELETE /api/store/products/[id])', () => {
  const createdUserIds: string[] = [];
  let seller!: User;
  let buyer!: User;
  let storeId = '';
  let branchId = '';
  let categoryId = '';

  beforeAll(async () => {
    process.env.DATABASE_URL = 'postgresql://isoko:pass@localhost:5544/isoko';
    process.env.AUTH_SECRET = 'dev-only-secret-change-me-in-production-0123456789abcdef';

    const { prisma } = await import('@/lib/prisma');
    const { getOrCreateSellerStore } = await import('@/lib/store/service');
    const stamp = `arch_${Date.now()}`;

    const cat = await prisma.category.findFirst({ where: { kind: 'PRODUCT' }, select: { id: true } });
    if (cat) {
      categoryId = cat.id;
    } else {
      const created = await prisma.category.create({
        data: { slug: `${stamp}_cat`, nameEn: 'Phones', nameRw: 'Telefoni', nameFr: 'Téléphones', kind: 'PRODUCT' },
      });
      categoryId = created.id;
    }

    seller = await prisma.user.create({
      data: {
        fullName: 'Archive Sync Seller',
        email: `${stamp}_seller@zenova.test`,
        passwordHash: 'hash',
        role: 'SELLER',
        phone: '0788111222',
        paymentNumber: '0788111222',
        paymentProvider: 'momo',
      },
    });
    buyer = await prisma.user.create({
      data: {
        fullName: 'Archive Sync Buyer',
        email: `${stamp}_buyer@zenova.test`,
        passwordHash: 'hash',
        role: 'BUYER',
      },
    });
    createdUserIds.push(seller.id, buyer.id);
    activeUser = seller;

    const store = await getOrCreateSellerStore(seller);
    storeId = store.id;
    branchId = store.defaultBranch.id;
  });

  afterAll(async () => {
    const { prisma } = await import('@/lib/prisma');
    if (createdUserIds.length > 0) {
      await prisma.order.deleteMany({
        where: { OR: [{ sellerId: { in: createdUserIds } }, { buyerId: { in: createdUserIds } }] },
      });
      await prisma.listing.deleteMany({ where: { sellerId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
  });

  it('pauses linked Marketplace Listing when archiving StoreProduct while preserving history, and blocks if reserved', async () => {
    const { prisma } = await import('@/lib/prisma');
    const { createOrder } = await import('@/lib/orders');
    const { confirmReservationForOrder } = await import('@/lib/store/inventory');
    const { DELETE } = await import('@/app/api/store/products/[id]/route');

    const listing = await prisma.listing.create({
      data: {
        sellerId: seller.id,
        categoryId,
        kind: 'PRODUCT',
        title: 'Archive Test Phone',
        description: 'Smart device',
        price: 120000_00,
        location: 'Kigali',
        stockQty: 4,
        status: 'ACTIVE',
      },
    });

    const product = await prisma.storeProduct.create({
      data: {
        storeId,
        branchId,
        listingId: listing.id,
        categoryId,
        name: listing.title,
        sellingPrice: 120000_00,
        physicalStock: 4,
        reservedStock: 0,
        visibility: 'MARKETPLACE',
      },
    });

    // Place an online order -> creates ACTIVE reservation -> archive MUST be rejected
    const order = await createOrder({
      buyerId: buyer.id,
      buyerName: buyer.fullName,
      listingId: listing.id,
      quantity: 1,
    });

    const blockedRes = await DELETE(
      new Request(`http://localhost/api/store/products/${product.id}`, { method: 'DELETE' }),
      { params: { id: product.id } }
    );
    expect(blockedRes.status).toBe(409);

    // Confirm and fulfill the order so no active reservation remains, then archive cleanly
    await prisma.$transaction(async (tx) => {
      await confirmReservationForOrder(tx, order.id);
      const { fulfillReservationForOrder } = await import('@/lib/store/inventory');
      await tx.order.update({
        where: { id: order.id },
        data: { status: 'COMPLETED', sellerConfirmedAt: new Date() },
      });
      await fulfillReservationForOrder(tx, order.id, buyer.id);
    });

    const okRes = await DELETE(
      new Request(`http://localhost/api/store/products/${product.id}`, { method: 'DELETE' }),
      { params: { id: product.id } }
    );
    expect(okRes.status).toBe(200);

    // Verify StoreProduct archived, Listing paused from public search/ordering, and history preserved
    const updatedProduct = await prisma.storeProduct.findUniqueOrThrow({ where: { id: product.id } });
    expect(updatedProduct.isActive).toBe(false);
    expect(updatedProduct.visibility).toBe('PRIVATE');

    const updatedListing = await prisma.listing.findUniqueOrThrow({ where: { id: listing.id } });
    expect(updatedListing.status).toBe('PAUSED');

    const movementCount = await prisma.stockMovement.count({ where: { productId: product.id } });
    expect(movementCount).toBeGreaterThanOrEqual(1);

    // Public ordering against the paused listing is blocked
    await expect(
      createOrder({
        buyerId: buyer.id,
        buyerName: buyer.fullName,
        listingId: listing.id,
        quantity: 1,
      })
    ).rejects.toThrow();
  });
});
