'use client';

import { useState } from 'react';
import { Loader2, Trash2 } from 'lucide-react';
import { useRouter } from '@/i18n/routing';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/components/ui/toast';

export function DeleteAccountCard({ email }: { email: string | null }) {
  const router = useRouter();
  const { toast } = useToast();
  const [confirmText, setConfirmText] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleDelete(e: React.FormEvent) {
    e.preventDefault();
    if (confirmText.trim().toUpperCase() !== 'DELETE') return;
    setLoading(true);
    try {
      const res = await fetch('/api/profile/delete-account', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error?.message ?? 'Could not delete account');
      toast('Your Zenova account and personal data have been deleted.', 'success');
      router.push('/');
      router.refresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not delete account', 'error');
    } finally {
      setLoading(false);
    }
  }

  return (
    <form
      onSubmit={handleDelete}
      className="not-prose mt-6 space-y-4 rounded-xl border border-destructive/40 bg-destructive/5 p-5"
    >
      <div>
        <h3 className="text-base font-semibold text-destructive">Delete your account permanently</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Signed in as <span className="font-medium text-foreground">{email ?? 'current user'}</span>.
          This removes your profile, listings, CVs, ID verification documents, and personal contact details
          immediately and signs you out.
        </p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="confirm-delete">Type DELETE to confirm</Label>
        <Input
          id="confirm-delete"
          value={confirmText}
          onChange={(e) => setConfirmText(e.target.value)}
          placeholder="DELETE"
          autoComplete="off"
        />
      </div>

      <Button
        type="submit"
        variant="destructive"
        disabled={loading || confirmText.trim().toUpperCase() !== 'DELETE'}
      >
        {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
        Delete my Zenova account
      </Button>
    </form>
  );
}
