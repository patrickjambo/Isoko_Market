import { setRequestLocale, getTranslations } from 'next-intl/server';
import { Store, ExternalLink } from 'lucide-react';
import { Link } from '@/i18n/routing';
import { requireWorkspace } from '@/lib/workspace-guard';
import { StoreSubnav } from '@/components/store/store-subnav';

export const dynamic = 'force-dynamic';

export default async function StoreManagementLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: { locale: string };
}) {
  setRequestLocale(params.locale);
  const user = await requireWorkspace('seller', params.locale);
  const t = await getTranslations('storeMgmt');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-primary/10 text-primary">
            <Store className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-foreground">{t('title')}</h1>
            <p className="text-xs text-muted-foreground">{t('subtitle')}</p>
          </div>
        </div>
        <Link
          href={`/profile/${user.id}#store`}
          className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-secondary"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          {t('viewPublicStore')}
        </Link>
      </div>

      <StoreSubnav />

      <div>{children}</div>
    </div>
  );
}
