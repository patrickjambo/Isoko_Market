import { z } from 'zod';

export const visibilitySchema = z.enum(['PRIVATE', 'STORE_CATALOG', 'MARKETPLACE']);
export const paymentMethodSchema = z.enum([
  'CASH',
  'MTN_MOMO',
  'AIRTEL_MONEY',
  'BANK_TRANSFER',
  'CARD',
  'OTHER',
]);
export const returnConditionSchema = z.enum(['RESALABLE', 'DAMAGED', 'INSPECTION_REQUIRED']);

export const storeSettingsSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  tagline: z.string().trim().max(160).optional().nullable(),
  description: z.string().trim().max(1000).optional().nullable(),
  phone: z.string().trim().max(40).optional().nullable(),
  whatsappPhone: z.string().trim().max(40).optional().nullable(),
  email: z.string().trim().email().max(120).optional().nullable().or(z.literal('')),
  location: z.string().trim().max(160).optional().nullable(),
  district: z.string().trim().max(80).optional().nullable(),
  sector: z.string().trim().max(80).optional().nullable(),
  receiptFooter: z.string().trim().max(300).optional().nullable(),
  lowStockDefaultThreshold: z.coerce.number().int().min(0).max(10000).optional(),
  branchName: z.string().trim().min(2).max(100).optional(),
  branchAddress: z.string().trim().max(200).optional().nullable(),
});

export const variantInputSchema = z.object({
  id: z.string().cuid().optional(),
  name: z.string().trim().min(1).max(80),
  attributes: z.record(z.string().trim().max(60)).optional().default({}),
  sku: z.string().trim().max(64).optional().nullable(),
  barcode: z.string().trim().max(64).optional().nullable(),
  sellingPriceFrancs: z.coerce.number().min(0).max(1_000_000_000).optional().nullable(),
  costPriceFrancs: z.coerce.number().min(0).max(1_000_000_000).optional().nullable(),
  physicalStock: z.coerce.number().int().min(0).max(1_000_000).optional().default(0),
  isActive: z.boolean().optional().default(true),
});

export const quickProductSchema = z.object({
  name: z.string().trim().min(1, 'Product name is required').max(160),
  sellingPriceFrancs: z.coerce.number().min(0, 'Selling price must be 0 or more').max(1_000_000_000),
  physicalStock: z.coerce.number().int().min(0).max(1_000_000),
  costPriceFrancs: z.coerce.number().min(0).max(1_000_000_000).optional().nullable(),
  categoryId: z.string().trim().optional().nullable(),
  sku: z.string().trim().max(64).optional().nullable(),
  barcode: z.string().trim().max(64).optional().nullable(),
  photoUrls: z.array(z.string().trim().max(500)).max(8).optional().default([]),
  description: z.string().trim().max(4000).optional().nullable(),
  specifications: z.record(z.string().trim().max(300)).optional().nullable(),
  lowStockThreshold: z.coerce.number().int().min(0).max(10000).optional().nullable(),
  unitLabel: z.string().trim().max(30).optional().nullable(),
  visibility: visibilitySchema.optional().default('STORE_CATALOG'),
  variants: z.array(variantInputSchema).max(50).optional(),
});

export const bulkProductsSchema = z.object({
  items: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(160),
        sellingPriceFrancs: z.coerce.number().min(0).max(1_000_000_000),
        physicalStock: z.coerce.number().int().min(0).max(1_000_000),
        costPriceFrancs: z.coerce.number().min(0).max(1_000_000_000).optional().nullable(),
        categoryId: z.string().trim().optional().nullable(),
        sku: z.string().trim().max(64).optional().nullable(),
        barcode: z.string().trim().max(64).optional().nullable(),
        description: z.string().trim().max(2000).optional().nullable(),
        lowStockThreshold: z.coerce.number().int().min(0).max(10000).optional().nullable(),
        visibility: visibilitySchema.optional().default('STORE_CATALOG'),
      })
    )
    .min(1)
    .max(500),
});

export const updateProductSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  sellingPriceFrancs: z.coerce.number().min(0).max(1_000_000_000).optional(),
  costPriceFrancs: z.coerce.number().min(0).max(1_000_000_000).optional().nullable(),
  categoryId: z.string().trim().optional().nullable(),
  sku: z.string().trim().max(64).optional().nullable(),
  barcode: z.string().trim().max(64).optional().nullable(),
  photoUrls: z.array(z.string().trim().max(500)).max(8).optional(),
  description: z.string().trim().max(4000).optional().nullable(),
  specifications: z.record(z.string().trim().max(300)).optional().nullable(),
  lowStockThreshold: z.coerce.number().int().min(0).max(10000).optional().nullable(),
  unitLabel: z.string().trim().max(30).optional().nullable(),
  visibility: visibilitySchema.optional(),
  isActive: z.boolean().optional(),
  hasVariants: z.boolean().optional(),
  variants: z.array(variantInputSchema).max(50).optional(),
  adjustStockDelta: z.coerce.number().int().min(-100000).max(100000).optional(),
  adjustVariantId: z.string().cuid().optional().nullable(),
  adjustType: z.enum(['DAMAGE', 'MANUAL_ADJUST', 'RESTOCK']).optional(),
  adjustNote: z.string().trim().max(300).optional(),
  promoteToMarketplace: z
    .object({
      condition: z.enum(['NEW', 'LIKE_NEW', 'GOOD', 'FAIR']).optional().default('NEW'),
      location: z.string().trim().max(120).optional(),
      district: z.string().trim().max(80).optional(),
    })
    .optional(),
});

export const connectListingsSchema = z.object({
  items: z
    .array(
      z.object({
        listingId: z.string().cuid(),
        physicalStock: z.coerce.number().int().min(0).max(1_000_000),
        costPriceFrancs: z.coerce.number().min(0).max(1_000_000_000).optional().nullable(),
        sku: z.string().trim().max(64).optional().nullable(),
        barcode: z.string().trim().max(64).optional().nullable(),
        lowStockThreshold: z.coerce.number().int().min(0).max(10000).optional().nullable(),
      })
    )
    .min(1)
    .max(100),
});

export const restockSchema = z.object({
  productId: z.string().cuid(),
  variantId: z.string().cuid().optional().nullable(),
  quantity: z.coerce.number().int().min(1).max(1_000_000),
  unitCostFrancs: z.coerce.number().min(0).max(1_000_000_000),
  supplierName: z.string().trim().max(120).optional(),
  supplierContact: z.string().trim().max(60).optional(),
  reference: z.string().trim().max(80).optional(),
  note: z.string().trim().max(300).optional(),
  purchasedAt: z.string().trim().optional(),
  updateCurrentCost: z.boolean().optional().default(true),
});

export const customerSchema = z.object({
  name: z.string().trim().min(1, 'Customer name is required').max(120),
  phone: z.string().trim().max(40).optional().nullable(),
  email: z.string().trim().email().max(120).optional().nullable().or(z.literal('')),
  address: z.string().trim().max(200).optional().nullable(),
  notes: z.string().trim().max(500).optional().nullable(),
});

export const posSaleSchema = z.object({
  customerId: z.string().cuid().optional().nullable(),
  items: z
    .array(
      z.object({
        productId: z.string().cuid(),
        variantId: z.string().cuid().optional().nullable(),
        quantity: z.coerce.number().int().min(1).max(10000),
        unitPriceFrancs: z.coerce.number().min(0).max(1_000_000_000).optional(),
        discountFrancs: z.coerce.number().min(0).max(1_000_000_000).optional(),
      })
    )
    .min(1)
    .max(200),
  cartDiscountFrancs: z.coerce.number().min(0).max(1_000_000_000).optional(),
  payments: z
    .array(
      z.object({
        amountFrancs: z.coerce.number().positive().max(1_000_000_000),
        method: paymentMethodSchema,
        reference: z.string().trim().max(120).optional(),
        note: z.string().trim().max(240).optional(),
      })
    )
    .max(10)
    .optional(),
  dueDate: z.string().trim().optional().nullable(),
  notes: z.string().trim().max(500).optional(),
});

export const salePaymentSchema = z.object({
  amountFrancs: z.coerce.number().positive().max(1_000_000_000),
  method: paymentMethodSchema,
  isRefund: z.boolean().optional().default(false),
  reference: z.string().trim().max(120).optional(),
  note: z.string().trim().max(240).optional(),
});

export const createReturnSchema = z.object({
  saleId: z.string().cuid().optional().nullable(),
  orderId: z.string().cuid().optional().nullable(),
  reason: z.string().trim().min(2).max(200),
  resolution: z.enum(['REFUND', 'EXCHANGE', 'CREDIT']).optional().default('REFUND'),
  refundMethod: paymentMethodSchema.optional(),
  refundReference: z.string().trim().max(120).optional(),
  note: z.string().trim().max(300).optional(),
  items: z
    .array(
      z.object({
        saleItemId: z.string().cuid('Valid sale item ID is required'),
        productId: z.string().cuid(),
        variantId: z.string().cuid().optional().nullable(),
        quantity: z.coerce.number().int().min(1).max(10000),
        condition: returnConditionSchema,
        unitRefundFrancs: z.coerce.number().min(0).max(1_000_000_000).optional(),
      })
    )
    .min(1)
    .max(50),
});

export const inspectReturnSchema = z.object({
  outcome: z.enum(['RESALABLE', 'DAMAGED']),
});
