import 'server-only';
import { prisma } from '@/lib/prisma';
import { storeName } from '@/lib/store';
import { categoryName } from '@/lib/i18n-helpers';
import type { Prisma, Store, StoreBranch, User } from '@prisma/client';
import { availableStockOf, reconcileExpiredReservations } from './inventory';

type TxClient = Prisma.TransactionClient;

export type StoreWithDefaultBranch = Store & {
  defaultBranch: StoreBranch;
};

/**
 * Retrieve the seller's Store and default StoreBranch, creating them lazily on
 * first access using existing User profile fields (never creating a duplicate
 * store or altering User profile data). Supports multi-branch expansion later.
 */
export async function getOrCreateSellerStore(
  user: Pick<User, 'id' | 'fullName' | 'businessName' | 'phone' | 'location'>,
  tx?: TxClient
): Promise<StoreWithDefaultBranch> {
  const db = tx ?? prisma;

  const existing = await db.store.findUnique({
    where: { ownerId: user.id },
    include: {
      branches: {
        where: { isActive: true },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      },
    },
  });

  if (existing) {
    let defaultBranch = existing.branches[0];
    if (!defaultBranch) {
      defaultBranch = await db.storeBranch.create({
        data: {
          storeId: existing.id,
          name: 'Main Shop',
          location: existing.location,
          phone: existing.phone,
          isDefault: true,
        },
      });
    }
    return { ...existing, defaultBranch };
  }

  const created = await db.store.create({
    data: {
      ownerId: user.id,
      name: storeName(user),
      phone: user.phone ?? null,
      location: user.location ?? null,
      branches: {
        create: {
          name: 'Main Shop',
          location: user.location ?? null,
          phone: user.phone ?? null,
          isDefault: true,
        },
      },
    },
    include: {
      branches: {
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      },
    },
  });

  return { ...created, defaultBranch: created.branches[0]! };
}

/**
 * Pure store lookup (does not auto-create for service-only providers or buyers
 * who haven't activated Store Management yet).
 */
export async function findSellerStore(
  sellerId: string,
  tx?: TxClient
): Promise<StoreWithDefaultBranch | null> {
  const db = tx ?? prisma;
  const store = await db.store.findUnique({
    where: { ownerId: sellerId },
    include: {
      branches: {
        where: { isActive: true },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      },
    },
  });
  if (!store) return null;
  const defaultBranch = store.branches[0];
  if (!defaultBranch) return null;
  return { ...store, defaultBranch };
}

/**
 * Query a seller's public Store catalogue with server-side search, category
 * filtering, and pagination. Never returns internal `costPrice`, customers,
 * suppliers, or `PRIVATE` inventory records.
 */
export async function queryPublicStoreCatalog(params: {
  ownerId: string;
  locale?: string;
  q?: string;
  categoryId?: string;
  page?: number;
  pageSize?: number;
  includeCategories?: boolean;
}) {
  const {
    ownerId,
    locale = 'en',
    q = '',
    categoryId = '',
    includeCategories = false,
  } = params;
  const page = Math.max(1, params.page ?? 1);
  const pageSize = Math.min(60, Math.max(1, params.pageSize ?? 40));

  const store = await prisma.store.findUnique({
    where: { ownerId },
    select: { id: true, name: true, description: true, isActive: true },
  });
  if (!store || !store.isActive) return null;

  await reconcileExpiredReservations({ storeId: store.id, cooldownMs: 15_000 });

  const baseWhere: Prisma.StoreProductWhereInput = {
    storeId: store.id,
    isActive: true,
    visibility: { in: ['STORE_CATALOG', 'MARKETPLACE'] },
  };

  const trimmedQ = q.trim();
  const where: Prisma.StoreProductWhereInput = {
    ...baseWhere,
    ...(categoryId ? { categoryId } : {}),
    ...(trimmedQ
      ? {
          OR: [
            { name: { contains: trimmedQ, mode: 'insensitive' } },
            { description: { contains: trimmedQ, mode: 'insensitive' } },
            { category: { nameEn: { contains: trimmedQ, mode: 'insensitive' } } },
            { category: { nameRw: { contains: trimmedQ, mode: 'insensitive' } } },
            { category: { nameFr: { contains: trimmedQ, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };

  const [total, items, distinctCats] = await Promise.all([
    prisma.storeProduct.count({ where }),
    prisma.storeProduct.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true,
        name: true,
        description: true,
        sellingPrice: true,
        photoUrls: true,
        physicalStock: true,
        reservedStock: true,
        hasVariants: true,
        visibility: true,
        listingId: true,
        category: { select: { id: true, slug: true, nameEn: true, nameRw: true, nameFr: true } },
        variants: {
          where: { isActive: true },
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            name: true,
            sellingPrice: true,
            physicalStock: true,
            reservedStock: true,
          },
        },
      },
    }),
    includeCategories
      ? prisma.storeProduct.findMany({
          where: { ...baseWhere, categoryId: { not: null } },
          distinct: ['categoryId'],
          select: {
            category: { select: { id: true, nameEn: true, nameRw: true, nameFr: true } },
          },
        })
      : Promise.resolve(null),
  ]);

  const categories = distinctCats
    ? distinctCats
        .map((row) => row.category)
        .filter((c): c is NonNullable<typeof c> => Boolean(c))
        .map((c) => ({ id: c.id, name: categoryName(c, locale) }))
        .sort((a, b) => a.name.localeCompare(b.name))
    : undefined;

  return {
    store,
    products: items.map((p) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      sellingPrice: p.sellingPrice,
      photoUrls: p.photoUrls,
      availableStock: availableStockOf(p.physicalStock, p.reservedStock),
      hasVariants: p.hasVariants,
      visibility: p.visibility,
      listingId: p.listingId,
      category: p.category
        ? { id: p.category.id, slug: p.category.slug, name: categoryName(p.category, locale) }
        : null,
      variants: p.variants.map((v) => ({
        id: v.id,
        name: v.name,
        sellingPrice: v.sellingPrice,
        availableStock: availableStockOf(v.physicalStock, v.reservedStock),
      })),
    })),
    categories,
    meta: {
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    },
  };
}
