import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';
import { Link } from '@/i18n/routing';
import { Prose } from '@/components/shared/prose';
import { Button } from '@/components/ui/button';
import { getCurrentUser } from '@/lib/auth';
import { env } from '@/lib/env';
import { DeleteAccountCard } from '@/components/profile/delete-account-card';

const BASE = env.NEXT_PUBLIC_APP_URL;

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: { locale: string };
}): Promise<Metadata> {
  return {
    title: 'Delete Account & Data | Zenova Rwanda',
    description:
      'How to permanently delete your Zenova Rwanda account and personal data in-app or online.',
    alternates: {
      canonical: `${BASE}/en/delete-account`,
      languages: {
        en: `${BASE}/en/delete-account`,
        rw: `${BASE}/rw/delete-account`,
        fr: `${BASE}/fr/delete-account`,
      },
    },
    openGraph: {
      title: 'Delete Account & Data | Zenova Rwanda',
      description: 'Request immediate deletion of your Zenova account and personal data.',
      url: `${BASE}/${params.locale}/delete-account`,
      type: 'website',
    },
  };
}

export default async function DeleteAccountPage({ params }: { params: { locale: string } }) {
  setRequestLocale(params.locale);
  const user = await getCurrentUser();

  return (
    <Prose title="Delete Your Zenova Account">
      <p>
        This page explains how to permanently delete your <strong>Zenova Rwanda</strong> account
        and associated personal data.
      </p>

      <h2>What gets deleted immediately</h2>
      <ul>
        <li>Your account profile (name, email address, phone number, bio, avatar, and saved location).</li>
        <li>Your National ID verification details and uploaded private documents.</li>
        <li>Your active marketplace listings, saved CVs, and push notification tokens.</li>
      </ul>

      <h2>What may be retained</h2>
      <p>
        Completed order receipts and financial transaction records required for anti-fraud or
        Rwandan legal/tax compliance are retained in anonymized form without your personal contact
        details.
      </p>

      <h2>How to delete your account</h2>
      {user ? (
        <DeleteAccountCard email={user.email} />
      ) : (
        <div className="not-prose mt-4 space-y-3 rounded-xl border border-border bg-muted/30 p-5">
          <p className="text-sm text-foreground">
            <strong>Option 1 (Instant self-service):</strong> Sign in to your Zenova account, then
            return to this page or open <strong>Profile → Settings → Delete account</strong>.
          </p>
          <Button asChild size="sm">
            <Link href="/login?returnTo=/delete-account">Sign in to delete account</Link>
          </Button>
          <p className="pt-2 text-sm text-muted-foreground">
            <strong>Option 2 (Email request):</strong> If you no longer have access to your account,
            email{' '}
            <a href="mailto:support@zenova.rw" className="font-medium text-primary underline">
              support@zenova.rw
            </a>{' '}
            from your registered email address with the subject <em>&ldquo;Account Deletion Request&rdquo;</em>.
          </p>
        </div>
      )}
    </Prose>
  );
}
