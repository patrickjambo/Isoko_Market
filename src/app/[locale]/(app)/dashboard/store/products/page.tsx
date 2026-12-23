import { setRequestLocale } from 'next-intl/server';
import { prisma } from '@/lib/prisma';
import { categoryName } from '@/lib/i18n-helpers';
import { StoreProductsManager } from '@/components/store/store-products-manager';

export const dynamic = 'force-dynamic';

export default async function StoreProductsPage({ params }: { params: { locale: string } }) {
  setRequestLocale(params.locale);
  const cats = await prisma.category.findMany({
    where: { kind: 'PRODUCT' },
    orderBy: { nameEn: 'asc' },
    select: { id: true, slug: true, nameEn: true, nameRw: true, nameFr: true },
  });

  return (
    <StoreProductsManager
      categories={cats.map((c) => ({
        id: c.id,
        slug: c.slug,
        name: categoryName(c, params.locale),
      }))}
    />
  );
}
