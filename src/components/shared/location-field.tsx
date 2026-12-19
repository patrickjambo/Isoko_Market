'use client';

import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';
import {
  Search,
  Loader2,
  MapPin,
  Check,
  AlertTriangle,
  BookmarkCheck,
  ChevronDown,
  ChevronUp,
  ListFilter,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { LocationButton, type GeoResult } from '@/components/shared/location-button';
import { searchPlaces, getAccuratePosition, reverseGeocode, type PlaceResult } from '@/lib/geolocation';
import {
  RWANDA_PROVINCES,
  RWANDA_KIGALI_SECTORS,
  districtCentroid,
  formatManualLocation,
  isInRwanda,
} from '@/lib/rwanda';
import { cn } from '@/lib/utils';

const MapPicker = dynamic(
  () => import('@/components/shared/map-picker').then((m) => m.MapPicker),
  {
    ssr: false,
    loading: () => <div className="h-64 w-full animate-pulse rounded-lg border border-border bg-secondary/40" />,
  }
);

export type LocationValue = {
  location: string;
  latitude: number | null;
  longitude: number | null;
};

/**
 * Flexible, non-blocking location control supporting three equal paths:
 *  1. Use Saved Seller Location (1-tap reuse when provided by seller profile)
 *  2. Use My Current Location (optional GPS capture with friendly fallback)
 *  3. Select Location Manually (Country / Province / District / Sector / Cell + search + map pin)
 *
 * Automatic GPS detection is strictly optional and never blocks publishing or editing.
 */
export function LocationField({
  location,
  latitude,
  longitude,
  onChange,
  placeholder,
  autoLocate = false,
  savedLocation,
  defaultManualOpen = false,
}: {
  location: string;
  latitude: number | null;
  longitude: number | null;
  onChange: (v: LocationValue) => void;
  placeholder?: string;
  /** Only opt-in if a caller explicitly requests background GPS; disabled by default in publishing forms. */
  autoLocate?: boolean;
  /** Optional saved default location from the seller's profile. */
  savedLocation?: LocationValue | null;
  /** Expand the manual Country/Province/District/Sector/Cell selector immediately. */
  defaultManualOpen?: boolean;
}) {
  const t = useTranslations('common');
  const [results, setResults] = useState<PlaceResult[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [autoLocating, setAutoLocating] = useState(false);
  const [geoWarning, setGeoWarning] = useState<string | null>(null);
  const [manualOpen, setManualOpen] = useState(defaultManualOpen);

  // Structured manual fields (Country → Province → District → Sector → Cell/Village).
  const [country, setCountry] = useState('Rwanda');
  const [customCountry, setCustomCountry] = useState('');
  const [province, setProvince] = useState('');
  const [district, setDistrict] = useState('');
  const [sector, setSector] = useState('');
  const [cell, setCell] = useState('');

  // GPS accuracy of the last capture (metres). null = set manually (pin/search/selector).
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const autoTried = useRef(false);
  const hasPin = latitude != null && longitude != null;

  const hasSaved = Boolean(savedLocation?.location?.trim());
  const isUsingSaved =
    hasSaved &&
    savedLocation!.location.trim().toLowerCase() === location.trim().toLowerCase();

  useEffect(() => {
    if (!autoLocate || autoTried.current || hasPin) return;
    autoTried.current = true;
    setAutoLocating(true);
    (async () => {
      try {
        const fix = await getAccuratePosition();
        if (!isInRwanda(fix.latitude, fix.longitude)) return;
        setAccuracy(fix.accuracy);
        const label = await reverseGeocode(fix.latitude, fix.longitude);
        onChangeRef.current({
          location: label ?? location,
          latitude: fix.latitude,
          longitude: fix.longitude,
        });
      } catch {
        /* denied / unavailable — manual search & selector always stay usable */
      } finally {
        setAutoLocating(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function onType(v: string) {
    setGeoWarning(null);
    onChange({ location: v, latitude, longitude });
    if (timer.current) clearTimeout(timer.current);
    if (v.trim().length < 3) {
      setResults([]);
      setOpen(false);
      return;
    }
    setLoading(true);
    timer.current = setTimeout(async () => {
      const r = await searchPlaces(v);
      setResults(r);
      setOpen(true);
      setLoading(false);
    }, 350);
  }

  function applyManual(next: {
    country?: string;
    customCountry?: string;
    province?: string;
    district?: string;
    sector?: string;
    cell?: string;
  }) {
    const c = next.country ?? country;
    const cc = next.customCountry ?? customCountry;
    const p = next.province ?? province;
    const d = next.district ?? district;
    const s = next.sector ?? sector;
    const cl = next.cell ?? cell;

    const effectiveCountry = c === 'OTHER' ? cc : c;
    const formatted = formatManualLocation({
      country: effectiveCountry,
      province: c === 'Rwanda' ? p : undefined,
      district: c === 'Rwanda' ? d : undefined,
      sector: s,
      cell: cl,
    });

    if (!formatted) return;
    setGeoWarning(null);
    setAccuracy(null);

    // Derive approximate district centroid coordinates for map/near-me without needing GPS.
    const centroid = c === 'Rwanda' ? districtCentroid(d || p) : null;
    onChange({
      location: formatted,
      latitude: centroid ? centroid.lat : null,
      longitude: centroid ? centroid.lng : null,
    });
  }

  const provinceNames = Object.keys(RWANDA_PROVINCES);
  const districtOptions = province ? (RWANDA_PROVINCES[province] ?? []) : [];
  const kigaliSectors = district ? (RWANDA_KIGALI_SECTORS[district] ?? []) : [];

  return (
    <div className="space-y-2.5">
      {/* Action row: 3 flexible location paths */}
      <div className="flex flex-wrap items-center gap-2">
        {hasSaved && (
          <button
            type="button"
            onClick={() => {
              setGeoWarning(null);
              setAccuracy(null);
              onChange({
                location: savedLocation!.location,
                latitude: savedLocation!.latitude ?? null,
                longitude: savedLocation!.longitude ?? null,
              });
            }}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium transition-colors',
              isUsingSaved
                ? 'border-primary bg-primary/10 text-primary'
                : 'border-input bg-background text-foreground hover:bg-secondary'
            )}
          >
            <BookmarkCheck className="h-4 w-4 shrink-0" />
            <span className="max-w-[200px] truncate">
              {t('useSavedLocation')}: {savedLocation!.location}
            </span>
          </button>
        )}

        <LocationButton
          done={!geoWarning && hasPin && accuracy != null}
          onLocated={(g: GeoResult) => {
            if (!isInRwanda(g.latitude, g.longitude)) {
              // Don't apply off-country IP/Wi-Fi fixes; guide user cleanly to manual entry.
              setGeoWarning(t('locOutsideRwanda'));
              setManualOpen(true);
              return;
            }
            setGeoWarning(null);
            setAccuracy(g.accuracy ?? null);
            onChange({
              location: g.label ?? location,
              latitude: g.latitude,
              longitude: g.longitude,
            });
          }}
          onError={(msg) => {
            setGeoWarning(`${msg} ${t('locManualFallback')}`);
            setManualOpen(true);
          }}
        />

        <button
          type="button"
          onClick={() => setManualOpen((o) => !o)}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium transition-colors',
            manualOpen
              ? 'border-primary/60 bg-secondary text-foreground'
              : 'border-input bg-background text-muted-foreground hover:bg-secondary hover:text-foreground'
          )}
        >
          <ListFilter className="h-4 w-4" />
          <span>{t('selectManually')}</span>
          {manualOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>
      </div>

      {autoLocating && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" /> {t('detectingLocation')}
        </p>
      )}

      {/* Friendly non-blocking GPS warning when denied / unavailable / inaccurate */}
      {geoWarning && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-lg border border-accent/40 bg-accent/10 px-3 py-2 text-xs text-foreground"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
          <span>{geoWarning}</span>
        </div>
      )}

      {/* Saved location badge */}
      {isUsingSaved && !geoWarning && (
        <p className="flex items-center gap-1.5 text-xs font-medium text-primary">
          <Check className="h-3.5 w-3.5 shrink-0" />
          {t('usingSavedLocationNote')}
        </p>
      )}

      {/* Structured manual selector: Country · Province · District · Sector · Cell/Village */}
      {manualOpen && (
        <div className="space-y-3 rounded-xl border border-border bg-secondary/25 p-3">
          <div className="grid gap-2.5 sm:grid-cols-2">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">{t('locCountry')}</Label>
              <Select
                value={country}
                onChange={(e) => {
                  const nextCountry = e.target.value;
                  setCountry(nextCountry);
                  if (nextCountry !== 'Rwanda') {
                    setProvince('');
                    setDistrict('');
                    setSector('');
                  }
                  applyManual({
                    country: nextCountry,
                    province: '',
                    district: '',
                    sector: '',
                  });
                }}
              >
                <option value="Rwanda">Rwanda</option>
                <option value="OTHER">{t('locOtherCountry')}</option>
              </Select>
            </div>

            {country === 'OTHER' ? (
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">{t('locCountryName')}</Label>
                <Input
                  value={customCountry}
                  onChange={(e) => {
                    setCustomCountry(e.target.value);
                    applyManual({ customCountry: e.target.value });
                  }}
                  placeholder="e.g. Uganda, Kenya"
                />
              </div>
            ) : (
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">{t('locProvince')}</Label>
                <Select
                  value={province}
                  onChange={(e) => {
                    const nextProv = e.target.value;
                    setProvince(nextProv);
                    setDistrict('');
                    setSector('');
                    setCell('');
                    applyManual({ province: nextProv, district: '', sector: '', cell: '' });
                  }}
                >
                  <option value="">{t('locPickProvince')}</option>
                  {provinceNames.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </Select>
              </div>
            )}

            {country === 'Rwanda' && (
              <>
                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">{t('locDistrict')}</Label>
                  <Select
                    value={district}
                    disabled={!province}
                    onChange={(e) => {
                      const nextDist = e.target.value;
                      setDistrict(nextDist);
                      setSector('');
                      applyManual({ district: nextDist, sector: '' });
                    }}
                  >
                    <option value="">
                      {province ? t('locPickDistrict') : t('locPickProvinceFirst')}
                    </option>
                    {districtOptions.map((d) => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </Select>
                </div>

                <div className="space-y-1">
                  <Label className="text-xs text-muted-foreground">{t('locSector')}</Label>
                  {kigaliSectors.length > 0 ? (
                    <Select
                      value={sector}
                      disabled={!district}
                      onChange={(e) => {
                        setSector(e.target.value);
                        applyManual({ sector: e.target.value });
                      }}
                    >
                      <option value="">{t('locPickSectorOptional')}</option>
                      {kigaliSectors.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <Input
                      value={sector}
                      disabled={!district}
                      onChange={(e) => {
                        setSector(e.target.value);
                        applyManual({ sector: e.target.value });
                      }}
                      placeholder={t('locSectorPlaceholder')}
                    />
                  )}
                </div>

                <div className="space-y-1 sm:col-span-2">
                  <Label className="text-xs text-muted-foreground">{t('locCellVillage')}</Label>
                  <Input
                    value={cell}
                    onChange={(e) => {
                      setCell(e.target.value);
                      applyManual({ cell: e.target.value });
                    }}
                    placeholder={t('locCellPlaceholder')}
                  />
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* GPS / Pin confidence indicator */}
      {!autoLocating && !geoWarning && hasPin && accuracy != null && accuracy > 150 && (
        <p className="flex items-start gap-1.5 rounded-lg border border-accent/30 bg-accent/10 px-2.5 py-2 text-xs text-accent-foreground">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" />
          <span>{t('locApprox', { m: Math.round(accuracy) })}</span>
        </p>
      )}
      {!autoLocating && !geoWarning && !isUsingSaved && hasPin && (accuracy == null || accuracy <= 150) && (
        <p className="flex items-center gap-1.5 text-xs font-medium text-success">
          <Check className="h-3.5 w-3.5 shrink-0" />
          {accuracy != null ? t('locPrecise', { m: Math.round(accuracy) }) : t('locSet')}
        </p>
      )}

      {/* Search / Direct text input (always works, syncs with GPS, manual picker & map pin) */}
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={location}
          onChange={(e) => onType(e.target.value)}
          onFocus={() => results.length > 0 && setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          placeholder={placeholder ?? t('searchPlacePlaceholder')}
          className="pl-9"
        />
        {loading && (
          <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />
        )}
        {open && results.length > 0 && (
          <ul className="absolute z-30 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-border bg-popover shadow-md">
            {results.map((r, i) => (
              <li key={`${r.latitude},${r.longitude},${i}`}>
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setAccuracy(null);
                    setGeoWarning(null);
                    onChange({ location: r.label, latitude: r.latitude, longitude: r.longitude });
                    setOpen(false);
                  }}
                  className="flex w-full items-start gap-2 px-3 py-2 text-left text-sm hover:bg-secondary"
                >
                  <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
                  <span>{r.label}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {hasPin && (
        <div className="space-y-1 pt-1">
          <p className="text-xs font-medium text-muted-foreground">{t('confirmOnMap')}</p>
          <MapPicker
            value={{ lat: latitude, lng: longitude }}
            onChange={(lat, lng, label) => {
              setAccuracy(null);
              setGeoWarning(null);
              onChange({ location: label ?? location, latitude: lat, longitude: lng });
            }}
          />
        </div>
      )}
    </div>
  );
}
