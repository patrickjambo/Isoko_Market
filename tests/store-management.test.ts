import { describe, it, expect, beforeAll, afterAll } from 'vitest';

beforeAll(() => {
  process.env.DATABASE_URL = 'postgresql://isoko:pass@localhost:5544/isoko';
  process.env.AUTH_SECRET = 'dev-only-secret-change-me-in-production-0123456789abcdef';
});

describe('Store Management — Spreadsheet & Stock Utilities', () => {
  it('computes non-negative available stock accurately', async () => {
    const { availableStockOf } = await import('@/lib/store/inventory');
    expect(availableStockOf(10, 3)).toBe(7);
    expect(availableStockOf(4, 10)).toBe(0);
    expect(availableStockOf(0, 0)).toBe(0);
  });

  it('builds CSV template and round-trips through CSV parser & validator', async () => {
    const { buildCsvImportTemplate, parseCsvMatrix, parseProductImportMatrix } = await import(
      '@/lib/store/spreadsheet'
    );
    const csv = buildCsvImportTemplate();
    expect(csv).toContain('selling_price');
    const matrix = parseCsvMatrix(csv);
    const result = parseProductImportMatrix(matrix);
    expect(result.errors).toHaveLength(0);
    expect(result.rows.length).toBeGreaterThanOrEqual(2);
    expect(result.rows[0]!.name).toBe('Samsung Galaxy A14 128GB');
    expect(result.rows[0]!.sellingPrice).toBe(185000);
    expect(result.rows[0]!.quantity).toBe(10);
  });

  it('builds XLSX template buffer and round-trips through zero-dependency XLSX reader', async () => {
    const { buildExcelImportTemplate, parseXlsxMatrix, parseProductImportMatrix } = await import(
      '@/lib/store/spreadsheet'
    );
    const buf = buildExcelImportTemplate();
    expect(Buffer.isBuffer(buf)).toBe(true);
    const matrix = parseXlsxMatrix(buf);
    const result = parseProductImportMatrix(matrix);
    expect(result.errors).toHaveLength(0);
    expect(result.rows.length).toBeGreaterThanOrEqual(2);
    expect(result.rows[0]!.sku).toBe('SAM-A14-128');
  });

  it('reports understandable errors for missing required columns or negative quantities', async () => {
    const { parseProductImportMatrix } = await import('@/lib/store/spreadsheet');
    const bad = parseProductImportMatrix([
      ['name', 'selling_price', 'quantity'],
      ['X', '1000', '2'], // too short name
      ['Valid Soap', '-50', '3'], // negative price
      ['Valid Oil', '5000', '-1'], // negative qty
      ['Clean Rice 5kg', '7500', '12'],
    ]);
    expect(bad.rows).toHaveLength(1);
    expect(bad.rows[0]!.name).toBe('Clean Rice 5kg');
    expect(bad.errors).toHaveLength(3);
  });

  it('validates minimal Quick Add and POS payloads with Zod', async () => {
    const { quickProductSchema, posSaleSchema } = await import('@/lib/validators/store');
    const qp = quickProductSchema.parse({
      name: 'Inyange Milk 500ml',
      sellingPriceFrancs: 1200,
      physicalStock: 40,
    });
    expect(qp.visibility).toBe('STORE_CATALOG');

    expect(() =>
      posSaleSchema.parse({
        items: [],
      })
    ).toThrow();
  });
});

describe('Store Management — Shared Inventory, Reservations, POS, Restock & Returns (DB)', () => {
  const createdUserIds: string[] = [];
  let sellerId = '';
  let buyerId = '';
  let buyer2Id = '';
  let categoryId = '';
  let storeId = '';
  let branchId = '';
  let linkedListingId = '';
  let linkedProductId = '';

  beforeAll(async () => {
    const { prisma } = await import('@/lib/prisma');
    const { getOrCreateSellerStore } = await import('@/lib/store/service');
    const stamp = `smtest_${Date.now()}`;

    const cat = await prisma.category.findFirst({ where: { kind: 'PRODUCT' }, select: { id: true } });
    if (cat) {
      categoryId = cat.id;
    } else {
      const createdCat = await prisma.category.create({
        data: { slug: `${stamp}_cat`, nameEn: 'Electronics', nameRw: 'Ikoranabuhanga', nameFr: 'Électronique', kind: 'PRODUCT' },
      });
      categoryId = createdCat.id;
    }

    const seller = await prisma.user.create({
      data: {
        fullName: 'Store Test Seller',
        businessName: 'Kigali Smart Shop',
        email: `${stamp}_seller@zenova.test`,
        passwordHash: 'hash',
        role: 'SELLER',
        phone: '0788000111',
        paymentNumber: '0788000111',
        paymentProvider: 'momo',
        location: 'Kigali',
      },
    });
    const buyer = await prisma.user.create({
      data: {
        fullName: 'Store Test Buyer 1',
        email: `${stamp}_b1@zenova.test`,
        passwordHash: 'hash',
        role: 'BUYER',
      },
    });
    const buyer2 = await prisma.user.create({
      data: {
        fullName: 'Store Test Buyer 2',
        email: `${stamp}_b2@zenova.test`,
        passwordHash: 'hash',
        role: 'BUYER',
      },
    });
    sellerId = seller.id;
    buyerId = buyer.id;
    buyer2Id = buyer2.id;
    createdUserIds.push(sellerId, buyerId, buyer2Id);

    const store = await getOrCreateSellerStore(seller);
    storeId = store.id;
    branchId = store.defaultBranch.id;

    // Create a Marketplace listing + linked StoreProduct with 2 physical units
    const listing = await prisma.listing.create({
      data: {
        sellerId,
        categoryId,
        kind: 'PRODUCT',
        title: 'HP EliteBook 840 G8',
        description: 'Clean laptop',
        price: 250000_00,
        location: 'Kigali',
        stockQty: 2,
        status: 'ACTIVE',
      },
    });
    linkedListingId = listing.id;

    const sp = await prisma.storeProduct.create({
      data: {
        storeId,
        branchId,
        listingId: listing.id,
        categoryId,
        name: listing.title,
        sellingPrice: 250000_00,
        costPrice: 190000_00,
        physicalStock: 2,
        reservedStock: 0,
        visibility: 'MARKETPLACE',
      },
    });
    linkedProductId = sp.id;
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

  it('prevents overselling under concurrent online orders and keeps sold-out product visible', async () => {
    const { prisma } = await import('@/lib/prisma');
    const { createOrder } = await import('@/lib/orders');

    // Attempt 2 concurrent orders of quantity 2 each when total stock is 2
    const results = await Promise.allSettled([
      createOrder({ buyerId, buyerName: 'Buyer 1', listingId: linkedListingId, quantity: 2 }),
      createOrder({ buyerId: buyer2Id, buyerName: 'Buyer 2', listingId: linkedListingId, quantity: 2 }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    // Product stays ACTIVE with 0 stockQty so "Out of Stock" shows cleanly
    const listingAfter = await prisma.listing.findUniqueOrThrow({ where: { id: linkedListingId } });
    expect(listingAfter.status).toBe('ACTIVE');
    expect(listingAfter.stockQty).toBe(0);

    const spAfter = await prisma.storeProduct.findUniqueOrThrow({ where: { id: linkedProductId } });
    expect(spAfter.physicalStock).toBe(2);
    expect(spAfter.reservedStock).toBe(2);

    // Clean up reservation by confirming & fulfilling exact-once
    const orderId = (fulfilled[0] as PromiseFulfilledResult<{ id: string }>).value.id;
    const { confirmReservationForOrder, fulfillReservationForOrder } = await import(
      '@/lib/store/inventory'
    );
    const { syncOnlineOrderToStoreSale } = await import('@/lib/store/sales');

    await prisma.$transaction(async (tx) => {
      await confirmReservationForOrder(tx, orderId);
      const res = await tx.stockReservation.findUniqueOrThrow({ where: { orderId } });
      expect(res.status).toBe('CONFIRMED');
      expect(res.expiresAt).toBeNull();

      await tx.order.update({
        where: { id: orderId },
        data: { status: 'COMPLETED', sellerConfirmedAt: new Date() },
      });
      const firstFulfill = await fulfillReservationForOrder(tx, orderId, buyerId);
      const secondFulfill = await fulfillReservationForOrder(tx, orderId, buyerId);
      expect(firstFulfill).toBe(true);
      expect(secondFulfill).toBe(false);
      await syncOnlineOrderToStoreSale(tx, orderId);
    });

    const spFinal = await prisma.storeProduct.findUniqueOrThrow({ where: { id: linkedProductId } });
    expect(spFinal.physicalStock).toBe(0);
    expect(spFinal.reservedStock).toBe(0);
  });

  it('reconciles expired 24h reservations and releases stock back to available inventory', async () => {
    const { prisma } = await import('@/lib/prisma');
    const { recordProductRestock } = await import('@/lib/store/sales');
    const { createOrder } = await import('@/lib/orders');
    const { reconcileExpiredReservations } = await import('@/lib/store/inventory');

    await recordProductRestock({
      storeId,
      branchId,
      productId: linkedProductId,
      actorId: sellerId,
      quantity: 3,
      unitCostFrancs: 195000,
      supplierName: 'Kigali Tech Imports',
    });

    const order = await createOrder({
      buyerId,
      buyerName: 'Buyer 1',
      storeProductId: linkedProductId,
      quantity: 2,
    });

    // Force reservation expiry into the past
    await prisma.stockReservation.update({
      where: { orderId: order.id },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const rec = await reconcileExpiredReservations({ productId: linkedProductId });
    expect(rec.expiredCount).toBe(1);

    const sp = await prisma.storeProduct.findUniqueOrThrow({ where: { id: linkedProductId } });
    expect(sp.physicalStock).toBe(3);
    expect(sp.reservedStock).toBe(0);

    const ord = await prisma.order.findUniqueOrThrow({ where: { id: order.id } });
    expect(ord.status).toBe('CANCELLED');
  });

  it('supports POS negotiated pricing, enforces customer on credit sales, records partial payments & returns', async () => {
    const { prisma } = await import('@/lib/prisma');
    const {
      createPosSale,
      recordSalePayment,
      processProductReturn,
      finalizeReturnInspection,
    } = await import('@/lib/store/sales');

    // 1. Credit / unpaid sale without customer MUST fail
    await expect(
      createPosSale({
        storeId,
        branchId,
        actorId: sellerId,
        items: [{ productId: linkedProductId, quantity: 1, unitPriceFrancs: 240000 }],
        payments: [],
      })
    ).rejects.toThrow();

    // 2. Register customer & make negotiated partial sale (advertised 250k, sold 240k, paid 100k cash)
    const customer = await prisma.storeCustomer.create({
      data: { storeId, name: 'Jean Paul', phone: '0788123456' },
    });

    const sale = await createPosSale({
      storeId,
      branchId,
      actorId: sellerId,
      customerId: customer.id,
      items: [{ productId: linkedProductId, quantity: 1, unitPriceFrancs: 240000 }],
      payments: [{ amountFrancs: 100000, method: 'CASH' }],
    });

    expect(sale.paymentStatus).toBe('PARTIAL');
    expect(sale.totalAmount).toBe(240000_00);
    expect(sale.paidAmount).toBe(100000_00);

    // Public advertised listing price must remain untouched (250,000 RWF)
    const listingPublic = await prisma.listing.findUniqueOrThrow({ where: { id: linkedListingId } });
    expect(listingPublic.price).toBe(250000_00);

    // 3. Record remaining balance via MTN MoMo
    const paidResult = await recordSalePayment({
      storeId,
      saleId: sale.id,
      actorId: sellerId,
      amountFrancs: 140000,
      method: 'MTN_MOMO',
      reference: 'MOMO-9911',
    });
    expect(paidResult.sale?.paymentStatus).toBe('PAID');
    expect(paidResult.sale?.paidAmount).toBe(240000_00);

    // 4. Return item under INSPECTION_REQUIRED (stock stays 2 until approved RESALABLE -> 3)
    const spBeforeReturn = await prisma.storeProduct.findUniqueOrThrow({ where: { id: linkedProductId } });
    expect(spBeforeReturn.physicalStock).toBe(2);

    const ret = await processProductReturn({
      storeId,
      branchId,
      actorId: sellerId,
      saleId: sale.id,
      reason: 'Customer wants inspection',
      resolution: 'REFUND',
      items: [
        {
          saleItemId: sale.items[0]!.id,
          productId: linkedProductId,
          quantity: 1,
          condition: 'INSPECTION_REQUIRED',
        },
      ],
    });
    const spDuringHold = await prisma.storeProduct.findUniqueOrThrow({ where: { id: linkedProductId } });
    expect(spDuringHold.physicalStock).toBe(2);

    await finalizeReturnInspection({
      storeId,
      branchId,
      actorId: sellerId,
      returnItemId: ret.items[0]!.id,
      outcome: 'RESALABLE',
    });
    const spAfterApprove = await prisma.storeProduct.findUniqueOrThrow({ where: { id: linkedProductId } });
    expect(spAfterApprove.physicalStock).toBe(3);
  });

  it('keeps Store Management migration free of duplicate LandingFeedback DDL and prevents concurrent receipt collisions', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const migSql = fs.readFileSync(
      path.resolve(process.cwd(), 'prisma/migrations/20261221112000_add_store_management/migration.sql'),
      'utf8'
    );
    expect(migSql).not.toContain('LandingFeedback');
    expect(migSql).toContain('CREATE TABLE "StoreProduct"');
    expect(migSql).toContain('CREATE TABLE "SalePayment"');

    const { prisma } = await import('@/lib/prisma');
    const { createPosSale, recordProductRestock } = await import('@/lib/store/sales');

    await recordProductRestock({
      storeId,
      branchId,
      productId: linkedProductId,
      actorId: sellerId,
      quantity: 5,
      unitCostFrancs: 190000,
    });

    // Execute 5 simultaneous POS sales in parallel on the same store
    const sales = await Promise.all(
      Array.from({ length: 5 }).map((_, i) =>
        createPosSale({
          storeId,
          branchId,
          actorId: sellerId,
          items: [{ productId: linkedProductId, quantity: 1 }],
          payments: [{ amountFrancs: 250000, method: 'CASH', reference: `PAR-${i}` }],
        })
      )
    );
    const receipts = new Set(sales.map((s) => s.receiptNumber));
    expect(receipts.size).toBe(5);

    const spAfter = await prisma.storeProduct.findUniqueOrThrow({ where: { id: linkedProductId } });
    expect(spAfter.physicalStock).toBe(3); // 3 + 5 - 5
  });

  it('records SalePayment refunds on returns and excludes VOID sales from payment totals', async () => {
    const { prisma } = await import('@/lib/prisma');
    const { createPosSale, processProductReturn } = await import('@/lib/store/sales');

    // Paid POS sale of 2 units at 250,000 RWF each -> 500,000 RWF
    const sale = await createPosSale({
      storeId,
      branchId,
      actorId: sellerId,
      items: [{ productId: linkedProductId, quantity: 2 }],
      payments: [{ amountFrancs: 500000, method: 'CASH' }],
    });
    const item = sale.items[0]!;

    // Return 1 unit without explicitly passing unitRefundFrancs (defaults to sale item unit price)
    const ret = await processProductReturn({
      storeId,
      branchId,
      actorId: sellerId,
      saleId: sale.id,
      reason: 'Customer returned 1 unit',
      resolution: 'REFUND',
      refundMethod: 'CASH',
      items: [{ saleItemId: item.id, productId: linkedProductId, quantity: 1, condition: 'RESALABLE' }],
    });

    expect(ret.refundAmount).toBe(250000_00);
    const updatedSale = await prisma.sale.findUniqueOrThrow({ where: { id: sale.id } });
    expect(updatedSale.paidAmount).toBe(250000_00);
    expect(updatedSale.paymentStatus).toBe('PAID');

    const refundRow = await prisma.salePayment.findFirst({
      where: { saleId: sale.id, isRefund: true },
    });
    expect(refundRow?.amount).toBe(250000_00);

    // Return remaining 1 unit -> full REFUNDED
    await processProductReturn({
      storeId,
      branchId,
      actorId: sellerId,
      saleId: sale.id,
      reason: 'Returned second unit',
      resolution: 'REFUND',
      refundMethod: 'CASH',
      items: [{ saleItemId: item.id, productId: linkedProductId, quantity: 1, condition: 'RESALABLE' }],
    });
    const fullyRefunded = await prisma.sale.findUniqueOrThrow({ where: { id: sale.id } });
    expect(fullyRefunded.paidAmount).toBe(0);
    expect(fullyRefunded.paymentStatus).toBe('REFUNDED');

    // Verify VOID sale payments are excluded from aggregate queries matching reports/overview
    const voided = await createPosSale({
      storeId,
      branchId,
      actorId: sellerId,
      items: [{ productId: linkedProductId, quantity: 1 }],
      payments: [{ amountFrancs: 250000, method: 'MTN_MOMO', reference: 'VOID-CHK' }],
    });
    await prisma.sale.update({ where: { id: voided.id }, data: { paymentStatus: 'VOID' } });

    const nonVoidPayments = await prisma.salePayment.findMany({
      where: { storeId, isRefund: false, reference: 'VOID-CHK', sale: { paymentStatus: { not: 'VOID' } } },
    });
    expect(nonVoidPayments).toHaveLength(0);
  });

  it('syncs variant adjustments and listing edits bidirectionally', async () => {
    const { prisma } = await import('@/lib/prisma');
    const { adjustPhysicalStock } = await import('@/lib/store/inventory');

    // Create variant product with 2 options
    const vProd = await prisma.storeProduct.create({
      data: {
        storeId,
        branchId,
        categoryId,
        name: 'Sneaker Runner',
        sellingPrice: 35000_00,
        physicalStock: 8,
        hasVariants: true,
        visibility: 'STORE_CATALOG',
        variants: {
          create: [
            { name: 'Size 41', sku: 'SNK-41', physicalStock: 5 },
            { name: 'Size 42', sku: 'SNK-42', physicalStock: 3 },
          ],
        },
      },
      include: { variants: true },
    });

    const v41 = vProd.variants.find((v) => v.name === 'Size 41')!;
    await prisma.$transaction((tx) =>
      adjustPhysicalStock(tx, {
        storeId,
        branchId,
        productId: vProd.id,
        variantId: v41.id,
        delta: -2,
        type: 'ADJUSTMENT',
        actorId: sellerId,
        note: 'Damaged pair removed',
      })
    );

    const refreshedParent = await prisma.storeProduct.findUniqueOrThrow({ where: { id: vProd.id } });
    expect(refreshedParent.physicalStock).toBe(6); // 3 + 3 rolled up cleanly
  });

  it('enforces return saleItemId, store ownership, VOID guard, refund bounds & concurrent return serialization', async () => {
    const { prisma } = await import('@/lib/prisma');
    const { createReturnSchema } = await import('@/lib/validators/store');
    const { createPosSale, processProductReturn } = await import('@/lib/store/sales');
    const { getOrCreateSellerStore } = await import('@/lib/store/service');

    // Zod rejects return item missing saleItemId
    expect(() =>
      createReturnSchema.parse({
        saleId: 'clxxxxxxxxxxxxxxxxxxxxxxxxx',
        reason: 'Missing sale item id',
        items: [
          {
            productId: linkedProductId,
            quantity: 1,
            condition: 'RESALABLE',
          },
        ],
      })
    ).toThrow();

    // Another seller's store cannot return against this store's sale
    const otherSeller = await prisma.user.create({
      data: {
        fullName: 'Other Seller',
        email: `other_${Date.now()}@zenova.test`,
        passwordHash: 'hash',
        role: 'SELLER',
      },
    });
    createdUserIds.push(otherSeller.id);
    const otherStore = await getOrCreateSellerStore(otherSeller);

    const sale = await createPosSale({
      storeId,
      branchId,
      actorId: sellerId,
      items: [{ productId: linkedProductId, quantity: 2, unitPriceFrancs: 200000 }],
      payments: [{ amountFrancs: 400000, method: 'CASH' }],
    });
    const saleItem = sale.items[0]!;

    await expect(
      processProductReturn({
        storeId: otherStore.id,
        branchId: otherStore.defaultBranch.id,
        actorId: otherSeller.id,
        saleId: sale.id,
        reason: 'Cross-store attempt',
        resolution: 'REFUND',
        items: [{ saleItemId: saleItem.id, productId: linkedProductId, quantity: 1, condition: 'RESALABLE' }],
      })
    ).rejects.toThrow(/not found/i);

    // Reject oversized refund amount above original item value
    await expect(
      processProductReturn({
        storeId,
        branchId,
        actorId: sellerId,
        saleId: sale.id,
        reason: 'Over-refund test',
        resolution: 'REFUND',
        items: [
          {
            saleItemId: saleItem.id,
            productId: linkedProductId,
            quantity: 1,
            condition: 'RESALABLE',
            unitRefundFrancs: 350000,
          },
        ],
      })
    ).rejects.toThrow(/exceeds/i);

    // Reject cash refund amount on EXCHANGE resolution
    await expect(
      processProductReturn({
        storeId,
        branchId,
        actorId: sellerId,
        saleId: sale.id,
        reason: 'Exchange with cash',
        resolution: 'EXCHANGE',
        items: [
          {
            saleItemId: saleItem.id,
            productId: linkedProductId,
            quantity: 1,
            condition: 'RESALABLE',
            unitRefundFrancs: 50000,
          },
        ],
      })
    ).rejects.toThrow(/Exchange/i);

    // Concurrent returns for 2 units each when only 2 were purchased -> exactly 1 succeeds, 1 conflicts
    const concurrent = await Promise.allSettled([
      processProductReturn({
        storeId,
        branchId,
        actorId: sellerId,
        saleId: sale.id,
        reason: 'Concurrent return A',
        resolution: 'REFUND',
        items: [{ saleItemId: saleItem.id, productId: linkedProductId, quantity: 2, condition: 'RESALABLE' }],
      }),
      processProductReturn({
        storeId,
        branchId,
        actorId: sellerId,
        saleId: sale.id,
        reason: 'Concurrent return B',
        resolution: 'REFUND',
        items: [{ saleItemId: saleItem.id, productId: linkedProductId, quantity: 2, condition: 'RESALABLE' }],
      }),
    ]);
    expect(concurrent.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(concurrent.filter((r) => r.status === 'rejected')).toHaveLength(1);

    // Reject returns against a VOID sale
    const voidedSale = await createPosSale({
      storeId,
      branchId,
      actorId: sellerId,
      items: [{ productId: linkedProductId, quantity: 1 }],
      payments: [{ amountFrancs: 250000, method: 'CASH' }],
    });
    await prisma.sale.update({ where: { id: voidedSale.id }, data: { paymentStatus: 'VOID' } });

    await expect(
      processProductReturn({
        storeId,
        branchId,
        actorId: sellerId,
        saleId: voidedSale.id,
        reason: 'Return void sale',
        resolution: 'REFUND',
        items: [
          {
            saleItemId: voidedSale.items[0]!.id,
            productId: linkedProductId,
            quantity: 1,
            condition: 'RESALABLE',
          },
        ],
      })
    ).rejects.toThrow(/void/i);
  });

  it('protects payment integrity across full refunds, partial refunds, repeated refunds and duplicate payments', async () => {
    const { prisma } = await import('@/lib/prisma');
    const { createPosSale, recordSalePayment } = await import('@/lib/store/sales');

    const customer = await prisma.storeCustomer.create({
      data: { storeId, name: 'Integrity Customer', phone: '0788555444' },
    });

    // Credit sale of 1 unit (250,000 RWF), initially partial 100,000 RWF
    const partialSale = await createPosSale({
      storeId,
      branchId,
      actorId: sellerId,
      customerId: customer.id,
      items: [{ productId: linkedProductId, quantity: 1, unitPriceFrancs: 250000 }],
      payments: [{ amountFrancs: 100000, method: 'MTN_MOMO', reference: 'DUP-REF-1' }],
    });

    // Duplicate reference and overpayment are rejected
    await expect(
      recordSalePayment({
        storeId,
        saleId: partialSale.id,
        actorId: sellerId,
        amountFrancs: 50000,
        method: 'MTN_MOMO',
        reference: 'DUP-REF-1',
      })
    ).rejects.toThrow(/already recorded/i);

    await expect(
      recordSalePayment({
        storeId,
        saleId: partialSale.id,
        actorId: sellerId,
        amountFrancs: 200000,
        method: 'CASH',
      })
    ).rejects.toThrow(/exceeds/i);

    // Settle remaining 150,000 RWF -> PAID
    const settled = await recordSalePayment({
      storeId,
      saleId: partialSale.id,
      actorId: sellerId,
      amountFrancs: 150000,
      method: 'CASH',
      reference: 'SETTLE-1',
    });
    expect(settled.sale?.paymentStatus).toBe('PAID');

    // Ordinary payment on already PAID sale must fail
    await expect(
      recordSalePayment({
        storeId,
        saleId: partialSale.id,
        actorId: sellerId,
        amountFrancs: 10000,
        method: 'CASH',
      })
    ).rejects.toThrow(/settled or refunded/i);

    // Partial refund of 100,000 RWF: preserves PAID (no customer debt created) and updates net paidAmount
    const partRefund = await recordSalePayment({
      storeId,
      saleId: partialSale.id,
      actorId: sellerId,
      amountFrancs: 100000,
      method: 'CASH',
      isRefund: true,
      reference: 'PREF-1',
    });
    expect(partRefund.sale?.paymentStatus).toBe('PAID');
    expect(partRefund.sale?.paidAmount).toBe(150000_00);

    // Customer debt check: PAID sale with partial refund must NOT appear in UNPAID/PARTIAL balances
    const outstanding = await prisma.sale.count({
      where: { id: partialSale.id, paymentStatus: { in: ['UNPAID', 'PARTIAL'] } },
    });
    expect(outstanding).toBe(0);

    // Attempting an ordinary payment after partial refund must still be rejected
    await expect(
      recordSalePayment({
        storeId,
        saleId: partialSale.id,
        actorId: sellerId,
        amountFrancs: 50000,
        method: 'CASH',
      })
    ).rejects.toThrow(/settled or refunded/i);

    // Refund exceeding remaining paid balance (150,000 RWF) must fail
    await expect(
      recordSalePayment({
        storeId,
        saleId: partialSale.id,
        actorId: sellerId,
        amountFrancs: 180000,
        method: 'CASH',
        isRefund: true,
      })
    ).rejects.toThrow(/exceed remaining/i);

    // Repeated refund for remaining 150,000 RWF -> REFUNDED (paidAmount = 0)
    const fullRefund = await recordSalePayment({
      storeId,
      saleId: partialSale.id,
      actorId: sellerId,
      amountFrancs: 150000,
      method: 'CASH',
      isRefund: true,
      reference: 'PREF-2',
    });
    expect(fullRefund.sale?.paymentStatus).toBe('REFUNDED');
    expect(fullRefund.sale?.paidAmount).toBe(0);

    // Further refunds or payments on REFUNDED sale must fail
    await expect(
      recordSalePayment({
        storeId,
        saleId: partialSale.id,
        actorId: sellerId,
        amountFrancs: 1000,
        method: 'CASH',
        isRefund: true,
      })
    ).rejects.toThrow(/No refundable/i);
    await expect(
      recordSalePayment({
        storeId,
        saleId: partialSale.id,
        actorId: sellerId,
        amountFrancs: 1000,
        method: 'CASH',
      })
    ).rejects.toThrow(/settled or refunded/i);
  });

  it('supports server-side public catalog search and category filtering across paginated pages without exposing private data', async () => {
    const { prisma } = await import('@/lib/prisma');
    const { queryPublicStoreCatalog } = await import('@/lib/store/service');

    const altCat = await prisma.category.create({
      data: {
        slug: `cat_search_${Date.now()}`,
        nameEn: 'Home Appliances',
        nameRw: 'Ibikoresho byo mu rugo',
        nameFr: 'Électroménager',
        kind: 'PRODUCT',
      },
    });

    // Create 3 visible items + 1 PRIVATE item so pageSize=2 spans multiple pages
    await prisma.storeProduct.createMany({
      data: [
        {
          storeId,
          branchId,
          categoryId: altCat.id,
          name: 'Philips Blender Pro 900',
          sellingPrice: 65000_00,
          costPrice: 40000_00,
          physicalStock: 4,
          visibility: 'STORE_CATALOG',
        },
        {
          storeId,
          branchId,
          categoryId,
          name: 'Logitech Wireless Mouse',
          sellingPrice: 18000_00,
          costPrice: 9000_00,
          physicalStock: 10,
          visibility: 'STORE_CATALOG',
        },
        {
          storeId,
          branchId,
          categoryId: altCat.id,
          name: 'Samsung Air Fryer 5L',
          sellingPrice: 145000_00,
          costPrice: 95000_00,
          physicalStock: 2,
          visibility: 'MARKETPLACE',
        },
        {
          storeId,
          branchId,
          categoryId: altCat.id,
          name: 'Hidden Private Blender',
          sellingPrice: 50000_00,
          costPrice: 25000_00,
          physicalStock: 3,
          visibility: 'PRIVATE',
        },
      ],
    });

    const page1 = await queryPublicStoreCatalog({
      ownerId: sellerId,
      page: 1,
      pageSize: 2,
      includeCategories: true,
    });
    expect(page1).not.toBeNull();
    expect(page1!.products).toHaveLength(2);
    expect(page1!.meta.total).toBeGreaterThanOrEqual(4);
    expect(page1!.categories?.some((c) => c.id === altCat.id)).toBe(true);
    // Private fields such as costPrice must never be selected
    expect('costPrice' in page1!.products[0]!).toBe(false);

    // Server search finds items regardless of page position and excludes PRIVATE items
    const searchBlender = await queryPublicStoreCatalog({
      ownerId: sellerId,
      q: 'Blender',
      page: 1,
      pageSize: 2,
    });
    expect(searchBlender!.products.map((p) => p.name)).toEqual(['Philips Blender Pro 900']);
    expect(searchBlender!.meta.total).toBe(1);

    // Category filter across full catalog
    const catFiltered = await queryPublicStoreCatalog({
      ownerId: sellerId,
      categoryId: altCat.id,
      page: 1,
      pageSize: 10,
    });
    expect(catFiltered!.products.map((p) => p.name)).not.toContain('Hidden Private Blender');
    expect(catFiltered!.products.map((p) => p.name)).not.toContain('Logitech Wireless Mouse');
    expect(catFiltered!.meta.total).toBe(2);
  });
});
