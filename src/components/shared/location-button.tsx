'use client';

import { useState } from 'react';
import { MapPin, Loader2, Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useToast } from '@/components/ui/toast';
import { getAccuratePosition, geoErrorKey, reverseGeocode } from '@/lib/geolocation';

export type GeoResult = { latitude: number; longitude: number; label?: string; accuracy?: number };

/**
 * "Use my current location" — captures precise GPS from the browser on explicit tap
 * (never blocks the form). Calls `onError` with a friendly message if permission
 * is denied or GPS fails so parent forms can show an inline manual fallback.
 */
export function LocationButton({
  onLocated,
  onError,
  done = false,
  label,
}: {
  onLocated: (g: GeoResult) => void;
  onError?: (message: string) => void;
  done?: boolean;
  label?: string;
}) {
  const t = useTranslations('common');
  const { toast } = useToast();
  const [loading, setLoading] = useState(false);

  async function locate() {
    setLoading(true);
    try {
      const { latitude, longitude, accuracy } = await getAccuratePosition();
      const addrLabel = await reverseGeocode(latitude, longitude);
      onLocated({ latitude, longitude, label: addrLabel, accuracy });
      toast(
        accuracy > 500 ? t('locationApprox') : t('locationCaptured'),
        accuracy > 500 ? 'info' : 'success'
      );
    } catch (err) {
      const msg = t(geoErrorKey(err));
      if (onError) onError(msg);
      else toast(msg, 'error');
    } finally {
      setLoading(false);
    }
  }

  return (
    <button
      type="button"
      onClick={locate}
      disabled={loading}
      className="inline-flex items-center gap-1.5 rounded-lg border border-input bg-background px-3 py-2 text-sm font-medium text-primary transition-colors hover:bg-secondary disabled:opacity-60"
    >
      {loading ? (
        <Loader2 className="h-4 w-4 animate-spin" />
      ) : done ? (
        <Check className="h-4 w-4 text-success" />
      ) : (
        <MapPin className="h-4 w-4" />
      )}
      {label ?? t('useMyLocation')}
    </button>
  );
}
