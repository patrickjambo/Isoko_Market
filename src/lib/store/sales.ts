import 'server-only';
import type { Prisma, ReturnCondition, StorePaymentMethod } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { ApiError } from '@/lib/api';
import { francsToMinor } from '@/lib/utils';
import { findSellerStore } from './service';
import { adjustPhysicalStock, deductStockForPosSale } from './inventory';

type TxClient = Prisma.TransactionClient;

/**
 * Generate sequential, concurrency-safe receipt numbers per store (`ZN-YYYYMMDD-XXXX`).
 * Uses a transaction-scoped PostgreSQL advisory lock keyed by `storeId` so
 * simultaneous POS checkouts and online orders never collide on `(storeId, receiptNumber)`.
 */
export async function nextReceiptNumber(storeId: string, tx: TxClient): Promise<string> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sale_receipt:${storeId}`}))`;
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  let seq = (await tx.sale.count({ where: { storeId } })) + 1;

  for (let attempts = 0; attempts < 20; attempts++) {
    const candidate = `ZN-${datePart}-${String(seq + attempts).padStart(4, '0')}`;
    const exists = await tx.sale.findUnique({
      where: { storeId_receiptNumber: { storeId, receiptNumber: candidate } },
      select: { id: true },
    });
    if (!exists) return candidate;
  }

  return `ZN-${datePart}-${Date.now().toString(36).toUpperCase()}`;
}

/** Map legacy Order paymentMethod strings to StorePaymentMethod enum values. */
function mapOrderPaymentMethod(orderMethod?: string | null): StorePaymentMethod {
  if (orderMethod === 'manual_airtel') return 'AIRTEL_MONEY';
  if (orderMethod === 'manual_momo') return 'MTN_MOMO';
  return 'MTN_MOMO';
}

/**
 * Automatically mirror an online Order into the seller's Store `Sale` / `SalePayment`
 * ledger when the seller owns a `Store` or the order came from a `StoreProduct`.
 * Ensures online sales enter Store Management without manual double-entry and are
 * NEVER prematurely marked PAID before the seller confirms payment.
 */
export async function syncOnlineOrderToStoreSale(tx: TxClient, orderId: string): Promise<void> {
  const order = await tx.order.findUnique({
    where: { id: orderId },
    include: {
      listing: { select: { id: true, title: true, price: true } },
      storeProduct: {
        select: {
          id: true,
          storeId: true,
          branchId: true,
          name: true,
          sku: true,
          sellingPrice: true,
          costPrice: true,
        },
      },
      variant: { select: { id: true, name: true, sku: true, sellingPrice: true, costPrice: true } },
      buyer: { select: { id: true, fullName: true, phone: true, email: true } },
      sale: { select: { id: true, paymentStatus: true, paidAmount: true, totalAmount: true } },
    },
  });
  if (!order) return;

  const store = order.storeProduct
    ? await tx.store.findUnique({
        where: { id: order.storeProduct.storeId },
        include: { branches: { where: { isDefault: true }, take: 1 } },
      })
    : await findSellerStore(order.sellerId, tx);

  if (!store) return; // Seller hasn't set up Store Management yet (will sync later if connected).

  const branchId =
    order.storeProduct?.branchId ??
    ('defaultBranch' in store ? store.defaultBranch.id : store.branches[0]?.id);
  if (!branchId) return;

  const title = order.storeProduct?.name ?? order.listing?.title ?? order.itemTitle ?? 'Online item';
  const variantName = order.variant?.name ?? order.variantName ?? null;
  const sku = order.variant?.sku ?? order.storeProduct?.sku ?? null;
  const qty = Math.max(1, order.quantity || 1);
  const totalAmount = Number(order.amount);
  const unitPrice = qty > 0 ? totalAmount / qty : totalAmount;
  const listedUnitPrice =
    order.variant?.sellingPrice ??
    order.storeProduct?.sellingPrice ??
    order.listing?.price ??
    unitPrice;
  const unitCostSnapshot = order.variant?.costPrice ?? order.storeProduct?.costPrice ?? null;

  // Ensure a linked StoreCustomer exists for online buyer tracking (matched by linkedUserId)
  let customer = await tx.storeCustomer.findFirst({
    where: { storeId: store.id, linkedUserId: order.buyerId },
    select: { id: true },
  });
  if (!customer) {
    customer = await tx.storeCustomer.create({
      data: {
        storeId: store.id,
        name: order.buyer.fullName,
        phone: order.buyer.phone ?? null,
        email: order.buyer.email ?? null,
        linkedUserId: order.buyer.id,
      },
      select: { id: true },
    });
  }

  let saleId = order.sale?.id;

  if (!saleId) {
    const receiptNumber = await nextReceiptNumber(store.id, tx);
    const created = await tx.sale.create({
      data: {
        storeId: store.id,
        branchId,
        receiptNumber,
        source: 'ONLINE_ORDER',
        orderId: order.id,
        customerId: customer.id,
        subtotal: totalAmount,
        discountAmount: 0,
        totalAmount,
        paidAmount: 0,
        paymentStatus: order.status === 'CANCELLED' ? 'VOID' : 'UNPAID',
        soldAt: order.createdAt,
        items: {
          create: {
            productId: order.storeProductId ?? null,
            variantId: order.variantId ?? null,
            productName: title,
            sku,
            variantName,
            quantity: qty,
            listedUnitPrice,
            unitPrice,
            discountAmount: 0,
            lineTotal: totalAmount,
            unitCostSnapshot,
          },
        },
      },
      select: { id: true },
    });
    saleId = created.id;
  }

  // Status transitions: never treat PENDING_PAYMENT or BUYER_MARKED_PAID as paid.
  if (order.status === 'CANCELLED') {
    await tx.sale.update({
      where: { id: saleId },
      data: { paymentStatus: 'VOID' },
    });
    return;
  }

  const isConfirmedPaid =
    order.status === 'SELLER_CONFIRMED' || order.status === 'COMPLETED';
  if (isConfirmedPaid) {
    const existingPayment = await tx.salePayment.findFirst({
      where: { saleId, isRefund: false },
      select: { id: true },
    });
    if (!existingPayment) {
      await tx.salePayment.create({
        data: {
          saleId,
          storeId: store.id,
          customerId: customer.id,
          recordedById: order.sellerId,
          amount: totalAmount,
          isRefund: false,
          method: mapOrderPaymentMethod(order.paymentMethod),
          reference: `ORDER-${order.id.slice(-8).toUpperCase()}`,
          note: 'Online order payment confirmed by seller',
          paidAt: order.sellerConfirmedAt ?? new Date(),
        },
      });
    }
    await recomputeSalePaymentTotals(tx, saleId);
  }
}

/**
 * Recompute `paidAmount` and `paymentStatus` purely from immutable `SalePayment`
 * ledger entries so payments/refunds can never drift out of sync.
 */
export async function recomputeSalePaymentTotals(tx: TxClient, saleId: string): Promise<void> {
  const sale = await tx.sale.findUnique({
    where: { id: saleId },
    select: { id: true, totalAmount: true, paymentStatus: true },
  });
  if (!sale || sale.paymentStatus === 'VOID') return;

  const payments = await tx.salePayment.findMany({
    where: { saleId },
    select: { amount: true, isRefund: true },
  });

  const grossPaid = payments.filter((p) => !p.isRefund).reduce((sum, p) => sum + p.amount, 0);
  const totalRefunded = payments.filter((p) => p.isRefund).reduce((sum, p) => sum + p.amount, 0);
  const netPaid = Math.max(0, grossPaid - totalRefunded);

  let status: 'UNPAID' | 'PARTIAL' | 'PAID' | 'REFUNDED';
  if (grossPaid > 0 && netPaid <= 0 && totalRefunded > 0) {
    status = 'REFUNDED';
  } else if (netPaid >= sale.totalAmount && sale.totalAmount > 0) {
    status = 'PAID';
  } else if (grossPaid >= sale.totalAmount && totalRefunded > 0 && netPaid > 0) {
    // Partially refunded after full payment — keep PAID so refunded amount isn't treated as debt
    status = 'PAID';
  } else if (sale.totalAmount === 0 && payments.length > 0) {
    status = 'PAID';
  } else if (netPaid > 0) {
    status = 'PARTIAL';
  } else {
    status = 'UNPAID';
  }

  await tx.sale.update({
    where: { id: saleId },
    data: { paidAmount: netPaid, paymentStatus: status },
  });
}

export type PosLineInput = {
  productId: string;
  variantId?: string | null;
  quantity: number;
  unitPriceFrancs?: number; // negotiated actual unit price in whole RWF
  discountFrancs?: number; // item-level discount in whole RWF
};

export type PosPaymentInput = {
  amountFrancs: number;
  method: StorePaymentMethod;
  reference?: string;
  note?: string;
};

/**
 * Execute an atomic Physical POS Sale:
 *  - Validates stock across all items and deducts physical inventory cleanly.
 *  - Allows per-item price adjustments & discounts without changing catalog prices.
 *  - Supports full, split, partial, and unpaid (credit) transactions.
 *  - Enforces Credit Policy: partial or unpaid sales REQUIRE a linked StoreCustomer.
 */
export async function createPosSale(params: {
  storeId: string;
  branchId: string;
  actorId: string;
  customerId?: string | null;
  items: PosLineInput[];
  cartDiscountFrancs?: number;
  payments?: PosPaymentInput[];
  dueDate?: string | null;
  notes?: string;
}) {
  const {
    storeId,
    branchId,
    actorId,
    customerId,
    items,
    cartDiscountFrancs = 0,
    payments = [],
    dueDate,
    notes,
  } = params;

  if (!items.length) throw new ApiError('BAD_REQUEST', 'Add at least one item to complete a sale.');

  return prisma.$transaction(async (tx) => {
    if (customerId) {
      const cust = await tx.storeCustomer.findFirst({
        where: { id: customerId, storeId },
        select: { id: true },
      });
      if (!cust) throw new ApiError('NOT_FOUND', 'Selected customer not found in your store.');
    }

    const receiptNumber = await nextReceiptNumber(storeId, tx);

    let subtotal = 0;
    let totalItemDiscount = 0;
    const preparedItems: Array<{
      productId: string;
      variantId: string | null;
      productName: string;
      sku: string | null;
      variantName: string | null;
      quantity: number;
      listedUnitPrice: number;
      unitPrice: number;
      discountAmount: number;
      lineTotal: number;
      unitCostSnapshot: number | null;
    }> = [];

    // Pre-create draft sale id cleanly by resolving items first, then creating Sale + deducting stock
    for (const line of items) {
      if (line.quantity <= 0 || !Number.isInteger(line.quantity)) {
        throw new ApiError('BAD_REQUEST', 'Each item quantity must be a positive integer.');
      }

      const product = await tx.storeProduct.findFirst({
        where: { id: line.productId, storeId, isActive: true },
        include: {
          variants: line.variantId ? { where: { id: line.variantId, isActive: true } } : false,
        },
      });
      if (!product) throw new ApiError('NOT_FOUND', 'One or more selected products were not found.');
      if (product.hasVariants && !line.variantId) {
        throw new ApiError('BAD_REQUEST', `Select an option for "${product.name}".`);
      }

      const variant = line.variantId && Array.isArray(product.variants) ? product.variants[0] : null;
      if (line.variantId && !variant) {
        throw new ApiError('NOT_FOUND', `Selected option for "${product.name}" was not found.`);
      }

      const listedUnitPrice = variant?.sellingPrice ?? product.sellingPrice;
      const unitPrice =
        line.unitPriceFrancs !== undefined && line.unitPriceFrancs >= 0
          ? francsToMinor(line.unitPriceFrancs)
          : listedUnitPrice;
      const lineDiscount = Math.max(0, francsToMinor(line.discountFrancs ?? 0));
      const rawLine = unitPrice * line.quantity;
      const cappedLineDiscount = Math.min(rawLine, lineDiscount);
      const lineTotal = Math.max(0, rawLine - cappedLineDiscount);

      subtotal += rawLine;
      totalItemDiscount += cappedLineDiscount;

      preparedItems.push({
        productId: product.id,
        variantId: variant?.id ?? null,
        productName: product.name,
        sku: variant?.sku ?? product.sku,
        variantName: variant?.name ?? null,
        quantity: line.quantity,
        listedUnitPrice,
        unitPrice,
        discountAmount: cappedLineDiscount,
        lineTotal,
        unitCostSnapshot: variant?.costPrice ?? product.costPrice ?? null,
      });
    }

    const cartDiscountMinor = Math.max(0, francsToMinor(cartDiscountFrancs));
    const afterItemDiscounts = Math.max(0, subtotal - totalItemDiscount);
    const appliedCartDiscount = Math.min(afterItemDiscounts, cartDiscountMinor);
    const discountAmount = totalItemDiscount + appliedCartDiscount;
    const totalAmount = Math.max(0, subtotal - discountAmount);

    const validPayments = payments
      .filter((p) => p.amountFrancs > 0)
      .map((p) => ({
        amount: francsToMinor(p.amountFrancs),
        method: p.method,
        reference: p.reference?.trim() || null,
        note: p.note?.trim() || null,
      }));

    const paidAmount = validPayments.reduce((s, p) => s + p.amount, 0);
    if (paidAmount > totalAmount) {
      throw new ApiError('BAD_REQUEST', 'Total payment cannot exceed the sale total.');
    }

    // Credit Policy: partial or unpaid sales require a linked StoreCustomer
    if (paidAmount < totalAmount && !customerId) {
      throw new ApiError(
        'VALIDATION',
        'A customer record is required for partial-payment or credit sales.',
        { customerId: 'Select or register a customer for credit/partial payment sales.' }
      );
    }

    const paymentStatus =
      paidAmount >= totalAmount ? 'PAID' : paidAmount > 0 ? 'PARTIAL' : 'UNPAID';

    const sale = await tx.sale.create({
      data: {
        storeId,
        branchId,
        receiptNumber,
        source: 'POS',
        customerId: customerId ?? null,
        performedById: actorId,
        subtotal,
        discountAmount,
        totalAmount,
        paidAmount,
        paymentStatus,
        dueDate: dueDate ? new Date(dueDate) : null,
        notes: notes?.trim() || null,
        items: { create: preparedItems },
      },
      include: { items: true, customer: true },
    });

    // Deduct stock atomically for every item
    for (const item of preparedItems) {
      await deductStockForPosSale(tx, {
        storeId,
        branchId,
        productId: item.productId,
        variantId: item.variantId,
        quantity: item.quantity,
        saleId: sale.id,
        actorId,
      });
    }

    // Append immutable payment records (supports split payments)
    if (validPayments.length > 0) {
      await tx.salePayment.createMany({
        data: validPayments.map((p) => ({
          saleId: sale.id,
          storeId,
          customerId: customerId ?? null,
          recordedById: actorId,
          amount: p.amount,
          isRefund: false,
          method: p.method,
          reference: p.reference,
          note: p.note,
        })),
      });
    }

    return sale;
  });
}

/**
 * Append a payment or refund record against an existing Sale (never overwrites history).
 */
export async function recordSalePayment(params: {
  storeId: string;
  saleId: string;
  actorId: string;
  amountFrancs: number;
  method: StorePaymentMethod;
  isRefund?: boolean;
  reference?: string;
  note?: string;
}) {
  const { storeId, saleId, actorId, amountFrancs, method, isRefund = false, reference, note } = params;
  const amount = francsToMinor(amountFrancs);
  if (amount <= 0) throw new ApiError('BAD_REQUEST', 'Amount must be greater than zero.');
  const trimmedRef = reference?.trim() || null;

  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sale_payment:${saleId}`}))`;

    const sale = await tx.sale.findFirst({
      where: { id: saleId, storeId },
      select: { id: true, totalAmount: true, paidAmount: true, paymentStatus: true, customerId: true },
    });
    if (!sale) throw new ApiError('NOT_FOUND', 'Sale not found.');
    if (sale.paymentStatus === 'VOID') throw new ApiError('CONFLICT', 'Cannot record payment on a voided sale.');

    if (!isRefund) {
      if (sale.paymentStatus === 'PAID' || sale.paymentStatus === 'REFUNDED') {
        throw new ApiError(
          'CONFLICT',
          'This sale is already settled or refunded and cannot accept additional payments.'
        );
      }
      const remaining = Math.max(0, sale.totalAmount - sale.paidAmount);
      if (remaining <= 0) {
        throw new ApiError('CONFLICT', 'No outstanding balance remains on this sale.');
      }
      if (amount > remaining) {
        throw new ApiError('BAD_REQUEST', 'Payment exceeds the remaining outstanding balance.');
      }
    } else {
      if (sale.paymentStatus === 'REFUNDED' || sale.paidAmount <= 0) {
        throw new ApiError('CONFLICT', 'No refundable payment balance remains on this sale.');
      }
      if (amount > sale.paidAmount) {
        throw new ApiError('BAD_REQUEST', 'Refund cannot exceed remaining paid amount.');
      }
    }

    if (trimmedRef) {
      const duplicate = await tx.salePayment.findFirst({
        where: { saleId: sale.id, isRefund, reference: trimmedRef },
        select: { id: true },
      });
      if (duplicate) {
        throw new ApiError(
          'CONFLICT',
          `A ${isRefund ? 'refund' : 'payment'} with reference "${trimmedRef}" was already recorded for this sale.`
        );
      }
    }

    const payment = await tx.salePayment.create({
      data: {
        saleId: sale.id,
        storeId,
        customerId: sale.customerId,
        recordedById: actorId,
        amount,
        isRefund,
        method,
        reference: trimmedRef,
        note: note?.trim() || null,
      },
    });

    await recomputeSalePaymentTotals(tx, sale.id);
    const updatedSale = await tx.sale.findUnique({ where: { id: sale.id } });
    return { payment, sale: updatedSale };
  });
}

/**
 * Record product restock, preserving historical batch cost without overwriting older batches.
 */
export async function recordProductRestock(params: {
  storeId: string;
  branchId: string;
  productId: string;
  variantId?: string | null;
  actorId: string;
  quantity: number;
  unitCostFrancs: number;
  supplierName?: string;
  supplierContact?: string;
  reference?: string;
  note?: string;
  purchasedAt?: string;
  updateCurrentCost?: boolean;
}) {
  const {
    storeId,
    branchId,
    productId,
    variantId,
    actorId,
    quantity,
    unitCostFrancs,
    supplierName,
    supplierContact,
    reference,
    note,
    purchasedAt,
    updateCurrentCost = true,
  } = params;

  if (!Number.isInteger(quantity) || quantity <= 0) {
    throw new ApiError('BAD_REQUEST', 'Restock quantity must be a positive whole number.');
  }
  if (unitCostFrancs < 0) {
    throw new ApiError('BAD_REQUEST', 'Purchase cost cannot be negative.');
  }

  const unitCost = francsToMinor(unitCostFrancs);
  const totalCost = unitCost * quantity;

  return prisma.$transaction(async (tx) => {
    const product = await tx.storeProduct.findFirst({
      where: { id: productId, storeId, isActive: true },
      select: { id: true, hasVariants: true },
    });
    if (!product) throw new ApiError('NOT_FOUND', 'Product not found.');
    if (product.hasVariants && !variantId) {
      throw new ApiError('BAD_REQUEST', 'Choose which variant received the new stock.');
    }

    const entry = await tx.restockEntry.create({
      data: {
        storeId,
        branchId,
        productId,
        variantId: variantId ?? null,
        recordedById: actorId,
        quantity,
        unitCost,
        totalCost,
        supplierName: supplierName?.trim() || null,
        supplierContact: supplierContact?.trim() || null,
        reference: reference?.trim() || null,
        note: note?.trim() || null,
        purchasedAt: purchasedAt ? new Date(purchasedAt) : new Date(),
      },
    });

    await adjustPhysicalStock(tx, {
      storeId,
      branchId,
      productId,
      variantId,
      delta: quantity,
      type: 'RESTOCK',
      unitCost,
      referenceType: 'RESTOCK',
      referenceId: entry.id,
      actorId,
      note: supplierName ? `Restock from ${supplierName.trim()}` : 'Restock received',
    });

    if (updateCurrentCost && unitCostFrancs > 0) {
      if (variantId) {
        await tx.storeVariant.update({ where: { id: variantId }, data: { costPrice: unitCost } });
      } else {
        await tx.storeProduct.update({ where: { id: productId }, data: { costPrice: unitCost } });
      }
    }

    return entry;
  });
}

/**
 * Process a customer return linked to an original Sale or Order.
 * Only items marked RESALABLE return to available physical inventory immediately.
 */
export async function processProductReturn(params: {
  storeId: string;
  branchId: string;
  actorId: string;
  saleId?: string | null;
  orderId?: string | null;
  reason: string;
  resolution: 'REFUND' | 'EXCHANGE' | 'CREDIT';
  refundMethod?: StorePaymentMethod;
  refundReference?: string;
  note?: string;
  items: Array<{
    saleItemId?: string | null;
    productId: string;
    variantId?: string | null;
    quantity: number;
    condition: ReturnCondition;
    unitRefundFrancs?: number;
  }>;
}) {
  const {
    storeId,
    branchId,
    actorId,
    saleId,
    orderId,
    reason,
    resolution,
    refundMethod = 'CASH',
    refundReference,
    note,
    items,
  } = params;

  if (!items.length) throw new ApiError('BAD_REQUEST', 'Select at least one item to return.');

  return prisma.$transaction(async (tx) => {
    let resolvedSale = saleId
      ? await tx.sale.findFirst({
          where: { id: saleId, storeId },
          include: { items: true },
        })
      : null;

    if (!resolvedSale && orderId) {
      resolvedSale = await tx.sale.findFirst({
        where: { orderId, storeId },
        include: { items: true },
      });
    }

    if (!resolvedSale) {
      throw new ApiError('NOT_FOUND', 'Original sale was not found in your store.');
    }
    if (resolvedSale.paymentStatus === 'VOID') {
      throw new ApiError('CONFLICT', 'Cannot process a return against a voided sale.');
    }

    // Serialize concurrent return submissions on the same sale
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`sale_return:${resolvedSale.id}`}))`;

    const preparedReturnItems: Array<{
      saleItemId: string;
      productId: string;
      variantId: string | null;
      productName: string;
      quantity: number;
      condition: ReturnCondition;
      restocked: boolean;
      unitRefund: number;
    }> = [];

    const batchQtyBySaleItem = new Map<string, number>();
    const batchRefundBySaleItem = new Map<string, number>();

    for (const item of items) {
      if (item.quantity <= 0 || !Number.isInteger(item.quantity)) {
        throw new ApiError('BAD_REQUEST', 'Return quantity must be positive.');
      }
      if (!item.saleItemId) {
        throw new ApiError('BAD_REQUEST', 'Each return item requires a valid saleItemId.');
      }
      if (item.unitRefundFrancs !== undefined && item.unitRefundFrancs < 0) {
        throw new ApiError('BAD_REQUEST', 'Refund amount cannot be negative.');
      }

      const product = await tx.storeProduct.findFirst({
        where: { id: item.productId, storeId },
        select: { id: true, name: true },
      });
      if (!product) throw new ApiError('NOT_FOUND', 'Returned product not found in store.');

      const origItem = resolvedSale.items.find((si) => si.id === item.saleItemId);
      if (!origItem) {
        throw new ApiError('BAD_REQUEST', 'Return item does not belong to original sale.');
      }
      if (origItem.productId && origItem.productId !== item.productId) {
        throw new ApiError('BAD_REQUEST', 'Return product does not match the original sale item.');
      }
      if (item.variantId && origItem.variantId && item.variantId !== origItem.variantId) {
        throw new ApiError('BAD_REQUEST', 'Return variant does not match the original sale item.');
      }

      const priorReturns = await tx.saleReturnItem.findMany({
        where: { saleItemId: origItem.id },
        select: { quantity: true, unitRefund: true },
      });
      const returnedSoFar = priorReturns.reduce((sum, r) => sum + r.quantity, 0);
      const refundedSoFar = priorReturns.reduce((sum, r) => sum + r.unitRefund * r.quantity, 0);

      const batchQty = (batchQtyBySaleItem.get(origItem.id) ?? 0) + item.quantity;
      if (returnedSoFar + batchQty > origItem.quantity) {
        throw new ApiError('CONFLICT', `Cannot return more units of "${origItem.productName}" than were sold.`);
      }
      batchQtyBySaleItem.set(origItem.id, batchQty);

      if (resolution === 'EXCHANGE' && (item.unitRefundFrancs ?? 0) > 0) {
        throw new ApiError('BAD_REQUEST', 'Exchange returns cannot include a cash refund amount.');
      }

      const batchRefundPrior = batchRefundBySaleItem.get(origItem.id) ?? 0;
      const maxCumulativeForReturnedQty = Math.ceil(
        (origItem.lineTotal * (returnedSoFar + batchQty)) / Math.max(1, origItem.quantity)
      );
      const remainingLineRefundable = Math.max(
        0,
        maxCumulativeForReturnedQty - refundedSoFar - batchRefundPrior
      );
      const defaultUnitRefund =
        resolution === 'REFUND' || resolution === 'CREDIT'
          ? Math.min(
              Math.round(origItem.lineTotal / Math.max(1, origItem.quantity)),
              Math.floor(remainingLineRefundable / Math.max(1, item.quantity))
            )
          : 0;
      const unitRefund =
        resolution === 'EXCHANGE'
          ? 0
          : item.unitRefundFrancs !== undefined
            ? francsToMinor(item.unitRefundFrancs)
            : defaultUnitRefund;

      const lineRefund = unitRefund * item.quantity;
      if (lineRefund > remainingLineRefundable) {
        throw new ApiError(
          'BAD_REQUEST',
          `Refund amount for "${origItem.productName}" exceeds the remaining refundable amount on the original sale item.`
        );
      }
      batchRefundBySaleItem.set(origItem.id, batchRefundPrior + lineRefund);

      preparedReturnItems.push({
        saleItemId: origItem.id,
        productId: item.productId,
        variantId: item.variantId ?? origItem.variantId ?? null,
        productName: product.name,
        quantity: item.quantity,
        condition: item.condition,
        restocked: item.condition === 'RESALABLE',
        unitRefund,
      });
    }

    const totalRefund = preparedReturnItems.reduce(
      (sum, it) => sum + it.unitRefund * it.quantity,
      0
    );

    if (resolution === 'REFUND' && totalRefund > resolvedSale.paidAmount) {
      throw new ApiError(
        'BAD_REQUEST',
        'Refund amount exceeds the remaining paid balance on this sale.'
      );
    }

    const ret = await tx.saleReturn.create({
      data: {
        storeId,
        saleId: resolvedSale.id,
        orderId: orderId ?? resolvedSale.orderId ?? null,
        customerId: resolvedSale.customerId ?? null,
        processedById: actorId,
        reason: reason.trim(),
        resolution,
        refundAmount: totalRefund,
        note: note?.trim() || null,
        items: { create: preparedReturnItems },
      },
      include: { items: true },
    });

    // Restore stock ONLY for confirmed RESALABLE items; log DAMAGED / INSPECTION accurately
    for (const ri of ret.items) {
      if (ri.condition === 'RESALABLE') {
        await adjustPhysicalStock(tx, {
          storeId,
          branchId,
          productId: ri.productId,
          variantId: ri.variantId,
          delta: ri.quantity,
          type: 'RETURN_RESALABLE',
          referenceType: 'RETURN',
          referenceId: ret.id,
          actorId,
          note: `Resalable return: ${reason.trim()}`,
        });
      } else if (ri.condition === 'DAMAGED') {
        const prod = await tx.storeProduct.findUnique({
          where: { id: ri.productId },
          select: { physicalStock: true, reservedStock: true },
        });
        if (prod) {
          await tx.stockMovement.create({
            data: {
              storeId,
              branchId,
              productId: ri.productId,
              variantId: ri.variantId,
              actorId,
              type: 'RETURN_DAMAGED',
              quantityDelta: 0,
              beforePhysical: prod.physicalStock,
              afterPhysical: prod.physicalStock,
              beforeReserved: prod.reservedStock,
              afterReserved: prod.reservedStock,
              referenceType: 'RETURN',
              referenceId: ret.id,
              note: `Damaged return (not returned to stock): ${reason.trim()}`,
            },
          });
        }
      }
    }

    // Record refund entry in payment ledger when linked to a paid sale
    if (resolution === 'REFUND' && totalRefund > 0) {
      await tx.salePayment.create({
        data: {
          saleId: resolvedSale.id,
          storeId,
          customerId: resolvedSale.customerId,
          recordedById: actorId,
          amount: totalRefund,
          isRefund: true,
          method: refundMethod,
          reference: refundReference?.trim() || `RET-${ret.id.slice(-6).toUpperCase()}`,
          note: `Return refund: ${reason.trim()}`,
        },
      });
      await recomputeSalePaymentTotals(tx, resolvedSale.id);
    }

    return ret;
  });
}

/** Approve/complete an INSPECTION_REQUIRED return item into either RESALABLE or DAMAGED. */
export async function finalizeReturnInspection(params: {
  storeId: string;
  branchId: string;
  actorId: string;
  returnItemId: string;
  outcome: 'RESALABLE' | 'DAMAGED';
}) {
  const { storeId, branchId, actorId, returnItemId, outcome } = params;
  return prisma.$transaction(async (tx) => {
    const item = await tx.saleReturnItem.findUnique({
      where: { id: returnItemId },
      include: { saleReturn: { select: { storeId: true, reason: true } } },
    });
    if (!item || item.saleReturn.storeId !== storeId) {
      throw new ApiError('NOT_FOUND', 'Return item not found.');
    }
    if (item.condition !== 'INSPECTION_REQUIRED') {
      throw new ApiError('CONFLICT', 'This item has already been inspected.');
    }

    await tx.saleReturnItem.update({
      where: { id: item.id },
      data: { condition: outcome, restocked: outcome === 'RESALABLE' },
    });

    if (outcome === 'RESALABLE') {
      await adjustPhysicalStock(tx, {
        storeId,
        branchId,
        productId: item.productId,
        variantId: item.variantId,
        delta: item.quantity,
        type: 'RETURN_RESALABLE',
        referenceType: 'RETURN',
        referenceId: item.returnId,
        actorId,
        note: `Inspection passed — returned to stock`,
      });
    } else {
      const prod = await tx.storeProduct.findUnique({
        where: { id: item.productId },
        select: { physicalStock: true, reservedStock: true },
      });
      if (prod) {
        await tx.stockMovement.create({
          data: {
            storeId,
            branchId,
            productId: item.productId,
            variantId: item.variantId,
            actorId,
            type: 'RETURN_DAMAGED',
            quantityDelta: 0,
            beforePhysical: prod.physicalStock,
            afterPhysical: prod.physicalStock,
            beforeReserved: prod.reservedStock,
            afterReserved: prod.reservedStock,
            referenceType: 'RETURN',
            referenceId: item.returnId,
            note: 'Inspection failed — marked damaged',
          },
        });
      }
    }

    return { ok: true, outcome };
  });
}
