'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Loader2,
  ArrowLeft,
  ArrowRight,
  Camera,
  Sparkles,
  Check,
  Tag as TagIcon,
  CircleAlert,
  UserCheck,
  MapPin,
  Phone,
  Pencil,
} from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { Link, useRouter } from '@/i18n/routing';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Select } from '@/components/ui/select';
import { ImageUploader } from '@/components/shared/image-uploader';
import { ContactFields } from '@/components/shared/contact-fields';
import { SpecsEditor } from '@/components/seller/specs-editor';
import { CategoryPicker } from '@/components/seller/category-picker';
import { LocationField } from '@/components/shared/location-field';
import type { ContactChannels } from '@/lib/contact';
import type { SellerPublishingDefaults } from '@/lib/seller-defaults';
import { useToast } from '@/components/ui/toast';
import { listingConditions, type ListingSpec } from '@/lib/validators/listing';
import { formatRWF, cn } from '@/lib/utils';

type Category = { id: string; name: string; slug?: string };
type ListingKind = 'PRODUCT' | 'SERVICE';
type Data = {
  images: string[];
  title: string;
  categoryId: string;
  kind: ListingKind;
  condition: string;
  location: string;
  latitude: number | null;
  longitude: number | null;
  price: number | '';
  description: string;
  tags: string[];
  specs: ListingSpec[];
  showPhone: boolean;
  contact: ContactChannels;
  stockQty: number | '';
};

const EMPTY: Data = {
  images: [],
  title: '',
  categoryId: '',
  kind: 'PRODUCT',
  condition: 'GOOD',
  location: '',
  latitude: null,
  longitude: null,
  price: '',
  description: '',
  tags: [],
  specs: [],
  showPhone: false,
  contact: {},
  stockQty: '',
};

const TOTAL = 6;

export function AddProductWizard({
  categories,
  kind = 'PRODUCT',
  defaultLocation,
  sellerDefaults,
}: {
  categories: Category[];
  kind?: ListingKind;
  defaultLocation?: { location: string; latitude: number | null; longitude: number | null };
  sellerDefaults?: SellerPublishingDefaults;
}) {
  const t = useTranslations('sell');
  const tc = useTranslations('marketplace');
  const tCommon = useTranslations('common');
  const locale = useLocale();
  const router = useRouter();
  const { toast } = useToast();

  const isService = kind === 'SERVICE';
  // Saved seller defaults (from User profile + latest contact preferences) —
  // stable primitives so the draft loader only applies missing values.
  const defLoc = sellerDefaults?.location ?? defaultLocation?.location ?? '';
  const defLat = sellerDefaults?.latitude ?? defaultLocation?.latitude ?? null;
  const defLng = sellerDefaults?.longitude ?? defaultLocation?.longitude ?? null;
  const defShowPhone = sellerDefaults?.showPhone ?? false;
  const defContact = sellerDefaults?.contact ?? {};
  const hasSavedSellerProfile = Boolean(sellerDefaults?.hasSavedLocation || sellerDefaults?.hasSavedContact);

  const [step, setStep] = useState(1);
  const [data, setData] = useState<Data>({
    ...EMPTY,
    kind,
    location: defLoc,
    latitude: defLat,
    longitude: defLng,
    showPhone: defShowPhone,
    contact: defContact,
  });
  // Local, appendable category list so a seller-added category shows immediately.
  const [cats, setCats] = useState<Category[]>(categories);
  const [loaded, setLoaded] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [duplicate, setDuplicate] = useState<{ id: string; title: string } | null>(null);
  const [publishError, setPublishError] = useState<string | null>(null);

  // Load an existing draft to resume where the seller left off, preserving
  // saved seller defaults whenever the draft didn't specify them yet.
  useEffect(() => {
    fetch('/api/seller/draft')
      .then((r) => r.json())
      .then((j) => {
        if (j?.draft?.data) {
          const d = j.draft.data;
          const draftKindMatches = !d.kind || d.kind === kind;
          const draftContact = d.contactInfo && Object.keys(d.contactInfo).length > 0 ? d.contactInfo : defContact;
          setData({
            ...EMPTY,
            ...d,
            kind,
            categoryId: draftKindMatches ? (d.categoryId ?? '') : '',
            location: d.location || defLoc,
            latitude: d.latitude ?? defLat,
            longitude: d.longitude ?? defLng,
            showPhone: typeof d.showPhone === 'boolean' ? d.showPhone : defShowPhone,
            contact: draftContact,
          });
          setStep(j.draft.step ?? 1);
        }
      })
      .finally(() => setLoaded(true));
    // Stable props from the server; listed to satisfy exhaustive-deps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, defLoc, defLat, defLng, defShowPhone]);

  // Autosave (debounced) at every change so nothing is lost on a dropped connection.
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!loaded) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      void fetch('/api/seller/draft', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          data: {
            ...data,
            price: data.price === '' ? null : data.price,
            contactInfo: data.contact,
          },
          step,
        }),
      });
    }, 700);
  }, [data, step, loaded]);

  const set = <K extends keyof Data>(k: K, v: Data[K]) => {
    if (publishError) setPublishError(null);
    setData((d) => ({ ...d, [k]: v }));
  };

  const selectedCategory = cats.find((c) => c.id === data.categoryId);
  const categoryName = selectedCategory?.name;

  async function publish(force = false) {
    setPublishing(true);
    setDuplicate(null);
    setPublishError(null);
    try {
      const cleanPrice =
        data.price === '' || data.price === null || data.price === undefined
          ? 0
          : typeof data.price === 'string'
            ? parseFloat(String(data.price).replace(/[^0-9.]/g, '')) || 0
            : Number(data.price) || 0;

      const res = await fetch(`/api/seller/listings${force ? '?force=1' : ''}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: data.title,
          description: data.description,
          price: Math.round(cleanPrice),
          categoryId: data.categoryId || null,
          kind: data.kind,
          condition: data.condition,
          location: data.location,
          latitude: data.latitude,
          longitude: data.longitude,
          images: data.images,
          tags: data.tags,
          specs: isService ? [] : data.specs.filter((s) => s.label.trim() && s.value.trim()),
          showPhone: data.showPhone,
          contactInfo: data.contact,
          // Only send stockQty for products when the seller filled it in.
          ...(!isService && data.stockQty !== '' && Number(data.stockQty) > 0
            ? { stockQty: Number(data.stockQty) }
            : {}),
        }),
      });
      const j = await res.json();
      // Subscription gate: redirect to subscription page instead of a cryptic error.
      if (res.status === 402 && j.requiresSubscription) {
        router.push('/dashboard/subscription');
        return;
      }
      if (!res.ok) {
        // Build a helpful message: combine the top-level message with any field errors.
        const fieldErrors = j.error?.fields
          ? Object.entries(j.error.fields as Record<string, string>)
              .map(([, msg]) => msg)
              .join(', ')
          : null;
        const msg = fieldErrors
          ? `${j.error?.message ?? 'Please fix the following'}: ${fieldErrors}`
          : (j.error?.message ?? 'Could not publish. Please check all fields and try again.');
        setPublishError(msg);
        toast(msg, 'error');
        return;
      }
      if (j.duplicate) {
        setDuplicate(j.duplicate);
        return;
      }
      toast(t('published'), 'success');
      router.push(`/marketplace/${j.id}`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not publish. Please try again.';
      setPublishError(msg);
      toast(msg, 'error');
    } finally {
      setPublishing(false);
    }
  }

  if (!loaded) {
    return (
      <div className="flex items-center justify-center py-20 text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin" />
      </div>
    );
  }

  const canNext =
    (step === 1 && data.images.length > 0) ||
    (step === 2 && data.title.trim().length >= 3) ||
    (step === 3 && !!data.categoryId) ||
    // Description must be at least 10 chars to pass backend validation. Location is optional.
    (step === 4 && data.description.trim().length >= 10) ||
    step === 5 ||
    step === 6;

  return (
    <div className="mx-auto max-w-lg">
      {/* Reusable seller info summary — reassures repeat sellers they don't need to re-enter profile details */}
      {hasSavedSellerProfile && (
        <div className="mb-5 rounded-xl border border-primary/20 bg-primary/5 p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-primary">
              <UserCheck className="h-3.5 w-3.5" />
              {t('savedSellerBannerTitle')}
            </span>
            <div className="flex items-center gap-3">
              {step !== 5 && (
                <button
                  type="button"
                  onClick={() => setStep(5)}
                  className="font-medium text-primary hover:underline"
                >
                  {t('changeForThisItem')}
                </button>
              )}
              <Link href="/profile/settings" className="text-muted-foreground hover:text-foreground hover:underline">
                {t('editProfileDefaults')}
              </Link>
            </div>
          </div>
          <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
            {sellerDefaults?.sellerName && (
              <span className="font-medium text-foreground">{sellerDefaults.sellerName}</span>
            )}
            {data.location && (
              <span className="inline-flex items-center gap-1">
                <MapPin className="h-3 w-3 text-primary" /> {data.location}
              </span>
            )}
            {(data.contact.phone || data.contact.whatsapp || data.contact.email) && (
              <span className="inline-flex items-center gap-1">
                <Phone className="h-3 w-3 text-primary" />
                {[data.contact.phone || data.contact.whatsapp, data.contact.email].filter(Boolean).join(' · ')}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Progress */}
      <div className="mb-6">
        <div className="mb-2 flex items-center justify-between text-xs text-muted-foreground">
          <span>{t('stepOf', { step, total: TOTAL })}</span>
          <span className="inline-flex items-center gap-1 text-success">
            <Check className="h-3 w-3" /> {t('autosaved')}
          </span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-secondary">
          <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${(step / TOTAL) * 100}%` }} />
        </div>
      </div>

      {step === 1 && (
        <Step
          title={isService ? t('service1Title') : t('step1Title')}
          hint={isService ? t('service1Hint') : t('step1Hint')}
        >
          <ImageUploader value={data.images} onChange={(v) => set('images', v)} max={6} />
          {data.images.length === 0 && (
            <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
              <Camera className="h-4 w-4" /> {isService ? t('servicePhotoNudge') : t('photoNudge')}
            </p>
          )}
        </Step>
      )}

      {step === 2 && (
        <Step
          title={isService ? t('service2Title') : t('step2Title')}
          hint={isService ? t('service2Hint') : t('step2Hint')}
        >
          <TitleAutocomplete
            value={data.title}
            onChange={(v) => set('title', v)}
            onPickCategory={(name) => {
              const match = cats.find((c) => c.name.toLowerCase() === name.toLowerCase());
              if (match) set('categoryId', match.id);
            }}
            locale={locale}
            placeholder={isService ? t('servicePlaceholder') : t('titlePlaceholder')}
          />
        </Step>
      )}

      {step === 3 && (
        <Step
          title={isService ? t('service3Title') : t('step3Title')}
          hint={isService ? t('service3Hint') : t('step3Hint')}
        >
          <CategoryPicker
            categories={cats}
            value={data.categoryId}
            onChange={(id) => set('categoryId', id)}
            onAdded={(cat) => setCats((prev) => [...prev, cat])}
            kind={data.kind}
            label={tc('form.categoryLabel')}
          />

          {/* Condition is meaningless for a service — hide it entirely. */}
          {!isService && (
            <div className="space-y-1.5">
              <Label>{tc('condition')}</Label>
              <div className="flex flex-wrap gap-2">
                {listingConditions.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => set('condition', c)}
                    className={cn(
                      'rounded-full border px-3 py-1.5 text-sm font-medium transition-colors',
                      data.condition === c
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-input text-muted-foreground hover:bg-secondary'
                    )}
                  >
                    {tc(`condition.${c}`)}
                  </button>
                ))}
              </div>
            </div>
          )}

          <PriceField
            serviceLabel={isService ? t('servicePriceLabel') : undefined}
            value={data.price}
            onChange={(v) => set('price', v)}
            categoryId={data.categoryId}
            location={data.location}
            locale={locale}
          />

          {/* Product features (RAM, processor, year, …) — buyers see the details.
              Not applicable to a service. */}
          {!isService && (
            <SpecsEditor
              value={data.specs}
              onChange={(v) => set('specs', v)}
              title={data.title}
              categorySlug={selectedCategory?.slug}
              categoryName={selectedCategory?.name}
            />
          )}

          {/* Stock quantity — optional, products only. Services don't have stock. */}
          {!isService && (
            <div className="space-y-1.5">
              <Label>{t('stockQtyLabel')}</Label>
              <Input
                type="number"
                inputMode="numeric"
                min={0}
                max={100000}
                value={data.stockQty}
                onChange={(e) => {
                  const raw = e.target.value;
                  set('stockQty', raw === '' ? '' : Math.max(0, parseInt(raw, 10) || 0));
                }}
                placeholder={t('stockQtyPlaceholder')}
              />
              <p className="text-xs text-muted-foreground">{t('stockQtyHint')}</p>
            </div>
          )}

          {data.categoryId && (
            <TagField categoryId={data.categoryId} tags={data.tags} onChange={(v) => set('tags', v)} />
          )}
        </Step>
      )}

      {step === 4 && (
        <Step
          title={isService ? t('service4Title') : t('step4Title')}
          hint={isService ? t('service4Hint') : t('step4Hint')}
        >
          <SuggestDescription data={data} categoryName={categoryName} onDraft={(d) => set('description', d)} />
          <Textarea
            value={data.description}
            onChange={(e) => set('description', e.target.value)}
            placeholder={isService ? t('serviceDescriptionPlaceholder') : t('descriptionPlaceholder')}
            rows={5}
          />
          <p className={cn(
            'text-xs',
            data.description.trim().length < 10 && data.description.length > 0
              ? 'text-destructive'
              : 'text-muted-foreground'
          )}>
            {data.description.trim().length < 10
              ? `${t('charCount', { count: data.description.length })} — at least 10 characters required`
              : t('charCount', { count: data.description.length })}
          </p>
        </Step>
      )}

      {step === 5 && (
        <Step
          title={isService ? t('service5Title') : t('step5Title')}
          hint={isService ? t('service5Hint') : t('step5Hint')}
        >
          <p className="rounded-lg bg-secondary/50 px-3 py-2 text-xs text-muted-foreground">
            {t('listingLocationScopeHint')}
          </p>
          <div className="space-y-1.5">
            <Label>
              {tc('form.locationLabel')}{' '}
              <span className="font-normal text-muted-foreground">({tCommon('optional')})</span>
            </Label>
            <LocationField
              location={data.location}
              latitude={data.latitude}
              longitude={data.longitude}
              savedLocation={defLoc ? { location: defLoc, latitude: defLat, longitude: defLng } : null}
              onChange={(g) =>
                setData((d) => ({ ...d, location: g.location, latitude: g.latitude, longitude: g.longitude }))
              }
            />
          </div>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={data.showPhone}
              onChange={(e) => set('showPhone', e.target.checked)}
              className="h-4 w-4 rounded border-input text-primary"
            />
            {t('showPhone')}
          </label>
          <p className="text-xs text-muted-foreground">
            {data.showPhone ? t('showPhoneOn') : t('showPhoneOff')}
          </p>

          <ContactFields value={data.contact} onChange={(v) => set('contact', v)} />
        </Step>
      )}

      {step === 6 && (
        <Step
          title={isService ? t('service6Title') : t('step6Title')}
          hint={isService ? t('service6Hint') : t('step6Hint')}
        >
          <Review
            data={data}
            categoryName={categoryName}
            sellerName={sellerDefaults?.sellerName}
            locale={locale}
            isService={isService}
            conditionLabel={(c) => tc(`condition.${c}`)}
            onEditSellerDetails={() => setStep(5)}
          />
          {publishError && (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
              <p>{publishError}</p>
            </div>
          )}
          {duplicate && (
            <div className="flex items-start gap-2 rounded-lg border border-accent/40 bg-accent/5 p-3 text-sm">
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
              <div className="flex-1">
                <p>{t('duplicateWarning', { title: duplicate.title })}</p>
                <div className="mt-2 flex gap-2">
                  <Button size="sm" variant="outline" onClick={() => router.push(`/marketplace/${duplicate.id}`)}>
                    {t('updateInstead')}
                  </Button>
                  <Button size="sm" onClick={() => publish(true)} disabled={publishing}>
                    {t('publishAnyway')}
                  </Button>
                </div>
              </div>
            </div>
          )}
        </Step>
      )}

      {/* Nav */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
        {step > 1 ? (
          <Button variant="ghost" onClick={() => setStep((s) => s - 1)}>
            <ArrowLeft className="h-4 w-4" /> {t('back')}
          </Button>
        ) : (
          <span />
        )}
        <div className="flex flex-wrap items-center gap-2">
          {/* Fast track for repeat sellers: on Step 4, jump directly to Review */}
          {step === 4 && hasSavedSellerProfile && (
            <Button
              type="button"
              variant="accent"
              onClick={() => setStep(6)}
              disabled={!canNext}
            >
              {t('skipToReview')} <ArrowRight className="h-4 w-4" />
            </Button>
          )}
          {step < TOTAL ? (
            <Button
              variant={step === 4 && hasSavedSellerProfile ? 'outline' : 'default'}
              onClick={() => setStep((s) => s + 1)}
              disabled={!canNext}
            >
              {t('next')} <ArrowRight className="h-4 w-4" />
            </Button>
          ) : (
            <Button variant="accent" onClick={() => publish(false)} disabled={publishing || !data.title || !data.categoryId}>
              {publishing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              {t('publish')}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

function Step({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-bold">{title}</h2>
        <p className="text-sm text-muted-foreground">{hint}</p>
      </div>
      {children}
    </div>
  );
}

function TitleAutocomplete({
  value,
  onChange,
  onPickCategory,
  locale,
  placeholder,
}: {
  value: string;
  onChange: (v: string) => void;
  onPickCategory: (name: string) => void;
  locale: string;
  placeholder: string;
}) {
  const [suggestions, setSuggestions] = useState<{ value: string; type: string }[]>([]);
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const search = useCallback(
    (q: string) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(async () => {
        if (q.trim().length < 2) return setSuggestions([]);
        const res = await fetch(`/api/suggestions/titles?q=${encodeURIComponent(q)}&locale=${locale}`);
        const j = await res.json();
        setSuggestions(j.suggestions ?? []);
        setOpen(true);
      }, 250);
    },
    [locale]
  );

  return (
    <div className="relative">
      <Input
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          search(e.target.value);
        }}
        onFocus={() => suggestions.length && setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        placeholder={placeholder}
        autoFocus
      />
      {open && suggestions.length > 0 && (
        <ul className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg border border-border bg-popover shadow-md">
          {suggestions.map((s) => (
            <li key={s.value + s.type}>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onChange(s.value);
                  if (s.type === 'category') onPickCategory(s.value);
                  setOpen(false);
                }}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-secondary"
              >
                {s.type === 'category' ? (
                  <TagIcon className="h-3.5 w-3.5 text-primary" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5 text-muted-foreground" />
                )}
                {s.value}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PriceField({
  value,
  onChange,
  categoryId,
  location,
  locale,
  serviceLabel,
}: {
  value: number | '';
  onChange: (v: number | '') => void;
  categoryId: string;
  location: string;
  locale: string;
  serviceLabel?: string;
}) {
  const t = useTranslations('sell');
  const [range, setRange] = useState<{ min: number; max: number } | null>(null);

  useEffect(() => {
    if (!categoryId) return setRange(null);
    const sp = new URLSearchParams({ category: categoryId });
    if (location) sp.set('location', location);
    fetch(`/api/suggestions/price?${sp}`)
      .then((r) => r.json())
      .then((j) => (j.count >= 2 && j.min != null ? setRange({ min: j.min, max: j.max }) : setRange(null)));
  }, [categoryId, location]);

  return (
    <div className="space-y-1.5">
      <Label>{serviceLabel ?? t('priceLabel')}</Label>
      <Input
        type="text"
        inputMode="numeric"
        value={value === '' || value === 0 ? '' : value}
        onChange={(e) => {
          const raw = e.target.value;
          if (raw === '') {
            onChange('');
          } else {
            const cleaned = raw.replace(/[^0-9]/g, '');
            onChange(cleaned === '' ? '' : Number(cleaned));
          }
        }}
        placeholder="0"
      />
      {range && (
        <p className="text-xs text-primary">
          {t('priceHint', {
            range: `${formatRWF(range.min * 100, locale)} – ${formatRWF(range.max * 100, locale)}`,
          })}
        </p>
      )}
    </div>
  );
}

function TagField({
  categoryId,
  tags,
  onChange,
}: {
  categoryId: string;
  tags: string[];
  onChange: (v: string[]) => void;
}) {
  const t = useTranslations('sell');
  const [suggestions, setSuggestions] = useState<string[]>([]);

  useEffect(() => {
    fetch(`/api/suggestions/tags?category=${categoryId}`)
      .then((r) => r.json())
      .then((j) => setSuggestions(j.tags ?? []));
  }, [categoryId]);

  const toggle = (tag: string) =>
    onChange(tags.includes(tag) ? tags.filter((x) => x !== tag) : [...tags, tag]);

  if (suggestions.length === 0) return null;
  return (
    <div className="space-y-1.5">
      <Label>{t('tagsLabel')}</Label>
      <div className="flex flex-wrap gap-2">
        {suggestions.map((tag) => (
          <button
            key={tag}
            type="button"
            onClick={() => toggle(tag)}
            className={cn(
              'rounded-full border px-3 py-1 text-sm transition-colors',
              tags.includes(tag)
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-input text-muted-foreground hover:bg-secondary'
            )}
          >
            {tag}
          </button>
        ))}
      </div>
    </div>
  );
}

function SuggestDescription({
  data,
  categoryName,
  onDraft,
}: {
  data: Data;
  categoryName?: string;
  onDraft: (d: string) => void;
}) {
  const t = useTranslations('sell');
  const locale = useLocale();
  const [loading, setLoading] = useState(false);

  async function suggest() {
    setLoading(true);
    try {
      const res = await fetch('/api/suggestions/description', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: data.title,
          category: categoryName,
          kind: data.kind,
          condition: data.kind === 'SERVICE' ? undefined : data.condition,
          location: data.location,
          tags: data.tags,
          locale,
        }),
      });
      const j = await res.json();
      if (j.description) onDraft(j.description);
    } finally {
      setLoading(false);
    }
  }

  return (
    <Button type="button" variant="outline" size="sm" onClick={suggest} disabled={loading || !data.title}>
      {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
      {t('suggestDescription')}
    </Button>
  );
}

function Review({
  data,
  categoryName,
  sellerName,
  locale,
  isService,
  conditionLabel,
  onEditSellerDetails,
}: {
  data: Data;
  categoryName?: string;
  sellerName?: string;
  locale: string;
  isService: boolean;
  conditionLabel: (c: string) => string;
  onEditSellerDetails: () => void;
}) {
  const t = useTranslations('sell');
  const contactSummary = [
    data.contact.phone,
    data.contact.whatsapp && data.contact.whatsapp !== data.contact.phone
      ? `WhatsApp: ${data.contact.whatsapp}`
      : null,
    data.contact.email,
    data.contact.instagram ? `@${data.contact.instagram.replace(/^@+/, '')}` : null,
  ].filter(Boolean);

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4">
      {data.images[0] && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={data.images[0]} alt="" className="h-40 w-full rounded-lg object-cover" />
      )}
      <div>
        <p className="text-lg font-bold text-primary">
          {data.price !== '' && Number(data.price) > 0
            ? formatRWF(Number(data.price) * 100, locale)
            : '—'}
        </p>
        <p className="font-semibold">{data.title || '—'}</p>
        <p className="text-sm text-muted-foreground">
          {[categoryName, isService ? null : conditionLabel(data.condition), data.location]
            .filter(Boolean)
            .join(' · ')}
        </p>
      </div>
      {data.description && <p className="whitespace-pre-wrap text-sm">{data.description}</p>}
      {data.specs.filter((s) => s.label.trim() && s.value.trim()).length > 0 && (
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
          {data.specs
            .filter((s) => s.label.trim() && s.value.trim())
            .map((s, i) => (
              <div key={i} className="flex justify-between gap-2 border-b border-border/50 py-0.5">
                <dt className="text-muted-foreground">{s.label}</dt>
                <dd className="font-medium">{s.value}</dd>
              </div>
            ))}
        </dl>
      )}
      {data.tags.length > 0 && (
        <p className="text-xs text-muted-foreground">{data.tags.join(' · ')}</p>
      )}

      {/* Clear summary of reusable seller + listing location/contact */}
      <div className="rounded-lg border border-border/70 bg-secondary/30 p-3 text-xs">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-foreground">{t('reviewSellerSection')}</span>
          <button
            type="button"
            onClick={onEditSellerDetails}
            className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
          >
            <Pencil className="h-3 w-3" /> {t('changeForThisItem')}
          </button>
        </div>
        <div className="mt-1.5 space-y-1 text-muted-foreground">
          {sellerName && <p><span className="font-medium text-foreground">{sellerName}</span></p>}
          {data.location ? (
            <p className="flex items-center gap-1">
              <MapPin className="h-3 w-3 text-primary" /> {data.location}
            </p>
          ) : null}
          {contactSummary.length > 0 && (
            <p className="flex items-center gap-1">
              <Phone className="h-3 w-3 text-primary" /> {contactSummary.join(' · ')}
            </p>
          )}
        </div>
      </div>

      <p className="text-xs text-muted-foreground">{t('reviewNote')}</p>
    </div>
  );
}
