'use client';

import {
  LayoutGrid,
  Boxes,
  ShoppingCart,
  Calculator,
  CreditCard,
  Users,
  BarChart3,
  Settings,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Link, usePathname } from '@/i18n/routing';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

type TabKey =
  | 'navOverview'
  | 'navProducts'
  | 'navOrders'
  | 'navPos'
  | 'navPayments'
  | 'navCustomers'
  | 'navReports'
  | 'navSettings';

const TABS: Array<{ href: string; key: TabKey; icon: LucideIcon; exact?: boolean }> = [
  { href: '/dashboard/store', key: 'navOverview', icon: LayoutGrid, exact: true },
  { href: '/dashboard/store/products', key: 'navProducts', icon: Boxes },
  { href: '/dashboard/store/orders', key: 'navOrders', icon: ShoppingCart },
  { href: '/dashboard/store/pos', key: 'navPos', icon: Calculator },
  { href: '/dashboard/store/payments', key: 'navPayments', icon: CreditCard },
  { href: '/dashboard/store/customers', key: 'navCustomers', icon: Users },
  { href: '/dashboard/store/reports', key: 'navReports', icon: BarChart3 },
  { href: '/dashboard/store/settings', key: 'navSettings', icon: Settings },
];

export function StoreSubnav() {
  const t = useTranslations('storeMgmt');
  const pathname = usePathname();

  return (
    <nav
      aria-label={t('title')}
      className="flex gap-1.5 overflow-x-auto border-b border-border pb-2.5"
    >
      {TABS.map((tab) => {
        const active = tab.exact ? pathname === tab.href : pathname.startsWith(tab.href);
        const Icon = tab.icon;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            className={cn(
              'inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition-colors',
              active
                ? 'bg-primary text-primary-foreground shadow-sm'
                : 'border border-border bg-card text-muted-foreground hover:bg-secondary hover:text-foreground'
            )}
          >
            <Icon className="h-4 w-4 shrink-0" />
            <span>{t(tab.key)}</span>
          </Link>
        );
      })}
    </nav>
  );
}
