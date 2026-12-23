import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import type { User } from '@prisma/client';
import enMsgs from '@/messages/en.json';
import rwMsgs from '@/messages/rw.json';
import frMsgs from '@/messages/fr.json';

describe('Seller Home & Store Management Synchronization', () => {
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
    const stamp = `sync_${Date.now()}`;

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
        fullName: 'Unified Sync Seller',
        email: `${stamp}_seller@zenova.test`,
        passwordHash: 'hash',
        role: 'SELLER',
      },
    });
    buyer = await prisma.user.create({
      data: {
        fullName: 'Unified Sync Buyer',
        email: `${stamp}_buyer@zenova.test`,
        passwordHash: 'hash',
        role: 'BUYER',
      },
    });
    createdUserIds.push(seller.id, buyer.id);

    const store = await getOrCreateSellerStore(seller);
    storeId = store.id;
    branchId = store.defaultBranch.id;

    // 1. Create 1 Marketplace listing NOT linked to store + 1 Marketplace listing LINKED to store + 2 store-only items
    await prisma.listing.create({
      data: {
        sellerId: seller.id,
        categoryId,
        title: 'Standalone Marketplace Speaker',
        description: 'Pure marketplace listing',
        price: 15000_00,
        location: 'Kigali',
        status: 'ACTIVE',
      },
    });

    const linkedListing = await prisma.listing.create({
      data: {
        sellerId: seller.id,
        categoryId,
        title: 'Linked Smart Watch',
        description: 'Marketplace + store listing',
        price: 45000_00,
        location: 'Kigali',
        status: 'ACTIVE',
      },
    });

    await prisma.storeProduct.create({
      data: {
        storeId,
        branchId,
        categoryId,
        listingId: linkedListing.id,
        name: 'Linked Smart Watch',
        sellingPrice: 45000_00,
        physicalStock: 5,
        visibility: 'MARKETPLACE',
      },
    });

    await prisma.storeProduct.createMany({
      data: [
        {
          storeId,
          branchId,
          categoryId,
          name: 'Store Catalog Keyboard',
          sellingPrice: 20000_00,
          physicalStock: 4,
          visibility: 'STORE_CATALOG',
        },
        {
          storeId,
          branchId,
          categoryId,
          name: 'Store Private Adapter',
          sellingPrice: 8000_00,
          physicalStock: 3,
          visibility: 'PRIVATE',
        },
      ],
    });

    // 2. Create 1 completed online order AND its synced Sale (must NOT double count),
    //    plus 1 POS paid sale (with a partial refund) and 1 VOID POS sale (must be excluded)
    const completedOrder = await prisma.order.create({
      data: {
        listingId: linkedListing.id,
        buyerId: buyer.id,
        sellerId: seller.id,
        itemTitle: 'Linked Smart Watch',
        amount: 45000_00,
        status: 'COMPLETED',
      },
    });

    await prisma.sale.create({
      data: {
        storeId,
        branchId,
        receiptNumber: `ONL-${stamp}`,
        source: 'ONLINE_ORDER',
        orderId: completedOrder.id,
        subtotal: 45000_00,
        totalAmount: 45000_00,
        paidAmount: 45000_00,
        paymentStatus: 'PAID',
        payments: {
          create: {
            storeId,
            amount: 45000_00,
            isRefund: false,
            method: 'MTN_MOMO',
          },
        },
      },
    });

    await prisma.sale.create({
      data: {
        storeId,
        branchId,
        receiptNumber: `POS-${stamp}`,
        source: 'POS',
        subtotal: 20000_00,
        totalAmount: 20000_00,
        paidAmount: 15000_00,
        paymentStatus: 'PAID',
        payments: {
          create: [
            { storeId, amount: 20000_00, isRefund: false, method: 'CASH' },
            { storeId, amount: 5000_00, isRefund: true, method: 'CASH' },
          ],
        },
      },
    });

    await prisma.sale.create({
      data: {
        storeId,
        branchId,
        receiptNumber: `VOID-${stamp}`,
        source: 'POS',
        subtotal: 99000_00,
        totalAmount: 99000_00,
        paidAmount: 99000_00,
        paymentStatus: 'VOID',
        payments: {
          create: { storeId, amount: 99000_00, isRefund: false, method: 'CASH' },
        },
      },
    });
  });

  afterAll(async () => {
    const { prisma } = await import('@/lib/prisma');
    if (createdUserIds.length > 0) {
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
  });

  it('aggregates Marketplace orders + net POS sales without double-counting online orders or VOID sales', async () => {
    const { getSellerSales } = await import('@/lib/orders');
    const summary = await getSellerSales(seller.id);

    expect(summary.onlineEarned).toBe(45000_00);
    expect(summary.storePosEarned).toBe(15000_00);
    expect(summary.totalEarned).toBe(60000_00);
    expect(summary.completed).toBe(2);
    expect(summary.pending).toBe(0);
  });

  it('counts active Marketplace listings + unlinked Store inventory without double-counting linked items', async () => {
    const { getSellerInsights } = await import('@/lib/seller-insights');
    const insights = await getSellerInsights(seller.id);

    expect(insights.activeCount).toBe(2);
    expect(insights.storeOnlyCount).toBe(2);
    expect(insights.totalActiveCount).toBe(4);
    expect(insights.soldThisMonth).toBe(1);
  });

  it('does not ICU-escape {title} with single quotes in seller suggestion strings', () => {
    for (const bundle of [enMsgs, rwMsgs, frMsgs]) {
      const sellerMsgs = bundle.seller as Record<string, string>;
      for (const [k, v] of Object.entries(sellerMsgs)) {
        if (k.startsWith('suggest_')) {
          expect(v).not.toContain("'{title}'");
          expect(v).toContain('{title}');
        }
      }
    }
  });
});
