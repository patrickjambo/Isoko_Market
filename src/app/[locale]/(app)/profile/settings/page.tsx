import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Link, redirect } from '@/i18n/routing';
import { getCurrentUser } from '@/lib/auth';
import { SettingsForm } from '@/components/profile/settings-form';
import { PushNotificationCard } from '@/components/notifications/push-notification-card';

export default async function SettingsPage({ params }: { params: { locale: string } }) {
  setRequestLocale(params.locale);
  const user = await getCurrentUser();
  if (!user) {
    redirect({ href: '/login', locale: params.locale });
    return null;
  }

  const t = await getTranslations('profile');

  return (
    <div className="container max-w-lg py-6">
      <h1 className="mb-6 text-2xl font-bold tracking-tight">{t('settings')}</h1>
      <SettingsForm
        initial={{
          fullName: user.fullName,
          businessName: user.businessName ?? '',
          email: user.email ?? '',
          phone: user.phone ?? '',
          bio: user.bio ?? '',
          location: user.location ?? '',
          latitude: user.latitude,
          longitude: user.longitude,
          avatarUrl: user.avatarUrl,
          paymentNumber: user.paymentNumber,
          paymentProvider: user.paymentProvider,
          payoutKind: user.payoutKind,
        }}
      />

      <div className="mt-8">
        <PushNotificationCard />
      </div>

      <div className="mt-8 rounded-xl border border-border p-4 text-sm">
        <p className="font-medium text-foreground">Account &amp; Privacy</p>
        <p className="mt-1 text-muted-foreground">
          Need to permanently remove your Zenova account and personal data?
        </p>
        <Link
          href="/delete-account"
          className="mt-2 inline-block font-medium text-destructive hover:underline"
        >
          Delete account &amp; data →
        </Link>
      </div>
    </div>
  );
}
