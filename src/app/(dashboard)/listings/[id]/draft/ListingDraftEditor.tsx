'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Download,
  Loader2,
  Save,
  Trash2,
} from 'lucide-react';
import { StatusPill } from '@/components/ui/StatusPill';
import { SafeImage } from '@/components/ui/SafeImage';
import { useToast } from '@/components/layout/ToastProvider';
import { formatMoney, formatRelative, marketplaceName, markupPercent } from '@/lib/format';
import { formatMoneyInput, parseMoney } from '@/lib/input/forgiving';
import { DraftSkeleton } from '@/components/ui/LoadingSkeleton';
import { checkEbayReadiness, type ItemSpecific, type ListingFields } from '@/lib/listings/fields';
import {
  CategoryConditionWidget,
  InventoryWidget,
  ItemSpecificsWidget,
  ReadinessWidget,
  ShippingWidget,
  formFromFields,
  formToPayload,
  type FieldErrors,
  type FieldsForm,
} from './EbayFields';

interface Listing {
  id: string;
  productId: string;
  marketplace: string;
  state: string;
  title: string | null;
  description: string | null;
  listPriceCents: number | null;
  currency: string;
  imageUrls: string[] | null;
  updatedAt: string;
  fields?: ListingFields;
  itemSpecifics?: ItemSpecific[];
}

/** Drop blank rows and values so "unchanged" compares equal after a save. */
const cleanSpecifics = (list: ItemSpecific[]): ItemSpecific[] =>
  list
    .map((x) => ({ name: x.name.trim(), values: x.values.map((v) => v.trim()).filter(Boolean) }))
    .filter((x) => x.name.length > 0);

interface ProductInfo {
  title: string;
  supplierPriceCents: number;
  currency: string;
}

const TITLE_LIMIT = 80;
/** Rough eBay final value fee for the margin preview. Real fees vary by category. */
const FEE_RATE = 0.1325;
const FEE_FIXED_CENTS = 30;

export function ListingDraftEditor({ listingId }: { listingId: string }) {
  const toast = useToast();
  const [listing, setListing] = useState<Listing | null>(null);
  const [product, setProduct] = useState<ProductInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState('');
  const [priceError, setPriceError] = useState(false);
  // "Saved ✓" shows on the Save button itself for a moment after a plain save.
  const [justSaved, setJustSaved] = useState(false);
  const savedTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(savedTimer.current), []);
  const priceRef = useRef<HTMLInputElement>(null);
  const [images, setImages] = useState<string[]>([]);
  const [busy, setBusy] = useState<null | 'save' | 'ready'>(null);
  const [form, setForm] = useState<FieldsForm>(formFromFields(undefined));
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [specifics, setSpecifics] = useState<ItemSpecific[]>([]);
  const patchForm = (patch: Partial<FieldsForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    setFieldErrors((e) => {
      const next = { ...e };
      for (const k of Object.keys(patch)) delete next[k as keyof FieldsForm];
      return next;
    });
  };

  const hydrate = (l: Listing) => {
    setListing(l);
    setTitle(l.title ?? '');
    setDescription(l.description ?? '');
    setPrice(formatMoneyInput(l.listPriceCents));
    setPriceError(false);
    setImages(l.imageUrls ?? []);
    setForm(formFromFields(l.fields));
    setFieldErrors({});
    setSpecifics(l.itemSpecifics ?? []);
  };

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await fetch(`/api/listings/${listingId}`, { cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(res.status === 404 ? 'This listing doesn’t exist in your workspace.' : body.error ?? 'Could not load the listing.');
      hydrate(body.data);
      const pr = await fetch(`/api/products/${body.data.productId}`, { cache: 'no-store' });
      if (pr.ok) {
        const pb = await pr.json();
        setProduct({ title: pb.data.title, supplierPriceCents: pb.data.supplierPriceCents, currency: pb.data.currency });
      }
    } catch (err) {
      setLoadError((err as Error).message);
    }
  }, [listingId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Lenient: "$24.99", "24,99", "24.99 USD" all mean 2499 cents.
  const priceCents = useMemo(() => parseMoney(price), [price]);
  const priceInvalid = price.trim() !== '' && priceCents === null;

  const dirty =
    listing !== null &&
    (title !== (listing.title ?? '') ||
      description !== (listing.description ?? '') ||
      priceCents !== listing.listPriceCents ||
      JSON.stringify(images) !== JSON.stringify(listing.imageUrls ?? []) ||
      JSON.stringify(form) !== JSON.stringify(formFromFields(listing.fields)) ||
      JSON.stringify(cleanSpecifics(specifics)) !== JSON.stringify(listing.itemSpecifics ?? []));

  // Live checklist from what's on screen, not only what's saved.
  const parsedFields = useMemo(() => formToPayload(form), [form]);
  const readiness = useMemo(
    () =>
      checkEbayReadiness({
        ...(parsedFields.payload as unknown as ListingFields),
        format: 'FixedPrice',
        duration: 'GTC',
        title,
        description,
        listPriceCents: priceCents,
        currency: listing?.currency ?? 'USD',
        imageUrls: images,
        itemSpecifics: cleanSpecifics(specifics),
      }),
    [parsedFields, title, description, priceCents, listing?.currency, images, specifics],
  );

  const save = async (nextState?: 'ready_for_review' | 'draft') => {
    if (!listing) return;
    if (!title.trim()) {
      toast.error('Add a title before saving');
      return;
    }
    if (priceInvalid) {
      setPriceError(true);
      priceRef.current?.focus();
      return;
    }
    if (Object.keys(parsedFields.errors).length > 0) {
      setFieldErrors(parsedFields.errors);
      document.getElementById(Object.keys(parsedFields.errors)[0])?.focus();
      return;
    }
    setBusy(nextState === 'ready_for_review' ? 'ready' : 'save');
    const payload: Record<string, unknown> = {
      ...parsedFields.payload,
      itemSpecifics: cleanSpecifics(specifics),
      title: title.trim(),
      description: description.trim() || ' ',
      imageUrls: images,
      currency: listing.currency || 'USD',
    };
    if (priceCents !== null) payload.listPriceCents = priceCents;
    if (nextState) payload.state = nextState;

    const res = await fetch(`/api/listings/${listing.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    setBusy(null);
    if (!res.ok) {
      toast.error('Couldn’t save the draft', body.error);
      return;
    }
    hydrate(body.data);
    if (nextState) {
      toast.success(nextState === 'ready_for_review' ? 'Marked as ready' : 'Moved back to draft');
    } else {
      setJustSaved(true);
      clearTimeout(savedTimer.current);
      savedTimer.current = setTimeout(() => setJustSaved(false), 1500);
    }
  };

  if (loadError) {
    return (
      <div className="island mx-auto max-w-lg p-10 text-center">
        <AlertTriangle className="mx-auto h-10 w-10 text-amber-500" />
        <h1 className="mt-3 text-lg font-semibold">Can’t show this listing</h1>
        <p className="mt-1 text-sm text-muted-foreground">{loadError}</p>
        <div className="mt-6 flex justify-center gap-2">
          <button type="button" className="btn-primary" onClick={() => void load()}>Try again</button>
          <Link href="/listings" className="btn-secondary">Back to listings</Link>
        </div>
      </div>
    );
  }

  if (!listing) return <DraftSkeleton />;

  const cost = product?.supplierPriceCents ?? null;
  const fees = priceCents === null ? null : Math.round(priceCents * FEE_RATE) + FEE_FIXED_CENTS;
  const profit = priceCents === null || cost === null || fees === null ? null : priceCents - cost - fees;
  const markup = markupPercent(priceCents, cost);
  const currency = listing.currency || 'USD';
  const isReady = listing.state === 'ready_for_review';
  const missing = readiness.filter((i) => !i.ok).length;

  return (
    <div className="space-y-3">
      <section className="flex flex-col gap-3 px-1 pt-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <Link href="/listings" className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-3.5 w-3.5" /> Listings
          </Link>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">Listing draft</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <StatusPill status={listing.state} />
            <span>{marketplaceName(listing.marketplace)}</span>
            <span>· saved {formatRelative(listing.updatedAt)}</span>
            {product && (
              <span>
                · from <Link href={`/products/${listing.productId}/review`} className="text-accent hover:underline">{product.title}</Link>
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-col items-start gap-1 sm:items-end">
          <a href={`/api/ebay/export/csv?id=${listing.id}`} className="btn-secondary h-10">
            <Download className="h-4 w-4" /> Export eBay CSV
          </a>
          <a href={`/api/ebay/export/csv?id=${listing.id}&format=simple`} className="px-1 text-xs text-muted-foreground hover:text-foreground hover:underline">
            Simple CSV for spreadsheets
          </a>
        </div>
      </section>

      <div className="grid gap-3 lg:grid-cols-[minmax(0,7fr)_minmax(0,4fr)]">
        <div className="space-y-3">
          <section aria-label="Listing content" className="widget">
            <p className="widget-title">Content</p>
            <div className="mt-4 space-y-4">
              <div>
                <div className="flex items-baseline justify-between">
                  <label htmlFor="title" className="field-label">Title</label>
                  <span className={`text-xs tabular-nums ${title.length > TITLE_LIMIT ? 'text-red-600' : 'text-muted-foreground'}`}>
                    {title.length}/{TITLE_LIMIT}
                  </span>
                </div>
                <input
                  id="title"
                  className="field"
                  value={title}
                  maxLength={TITLE_LIMIT}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </div>
              <div>
                <label htmlFor="description" className="field-label">Description</label>
                <textarea id="description" rows={8} className="field leading-relaxed" value={description} onChange={(e) => setDescription(e.target.value)} />
              </div>
            </div>
          </section>

          <section aria-label="Images" className="widget">
            <p className="widget-title">Images <span className="font-normal text-muted-foreground">({images.length})</span></p>
            {images.length === 0 ? (
              <p className="mt-4 text-sm text-muted-foreground">No images. Marketplaces usually require at least one.</p>
            ) : (
              <ul className="mt-4 grid grid-cols-3 gap-2 sm:grid-cols-4">
                {images.map((src, i) => (
                  <li key={src} className="group relative aspect-square overflow-hidden rounded-xl bg-island-muted">
                    <SafeImage src={src} alt={`Listing image ${i + 1}`} className="h-full w-full object-cover" />
                    {i === 0 && <span className="pill absolute left-2 top-2 bg-black/60 text-white">Main</span>}
                    <button
                      type="button"
                      className="absolute right-1 top-1 flex h-11 w-11 items-center sm:right-1.5 sm:top-1.5 sm:h-8 sm:w-8 justify-center rounded-lg bg-black/60 text-white opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100"
                      aria-label={`Remove image ${i + 1}`}
                      onClick={() => setImages(images.filter((_, j) => j !== i))}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <CategoryConditionWidget form={form} errors={fieldErrors} onChange={patchForm} />
          <ItemSpecificsWidget specifics={specifics} onChange={setSpecifics} />
          <ShippingWidget form={form} errors={fieldErrors} onChange={patchForm} />
        </div>

        <div className="space-y-3">
          <section aria-label="Pricing" className="widget">
            <p className="widget-title">Pricing</p>
            <div className="mt-4">
              <label htmlFor="price" className="field-label">List price ({currency})</label>
              <input
                ref={priceRef}
                id="price"
                type="text"
                inputMode="decimal"
                autoComplete="off"
                placeholder="0.00"
                className="field h-12 text-lg font-semibold tabular-nums"
                value={price}
                onChange={(e) => {
                  setPrice(e.target.value);
                  setPriceError(false);
                }}
                onBlur={() => {
                  if (priceCents !== null) setPrice(formatMoneyInput(priceCents));
                  else if (priceInvalid) setPriceError(true);
                }}
                aria-invalid={priceError}
                aria-describedby={priceError ? 'price-error' : undefined}
              />
              {priceError && (
                <p id="price-error" className="field-error" role="alert">
                  Enter one amount, like 24.99. Currency symbols and commas are fine.
                </p>
              )}
            </div>
            <dl className="mt-5 space-y-2.5 text-sm">
              <div className="flex justify-between"><dt className="text-muted-foreground">Supplier cost</dt><dd className="tabular-nums">{formatMoney(cost, currency)}</dd></div>
              <div className="flex justify-between"><dt className="text-muted-foreground">Est. marketplace fees</dt><dd className="tabular-nums">{fees === null ? '—' : `−${formatMoney(fees, currency)}`}</dd></div>
              <div className="h-px bg-border" />
              <div className="flex justify-between font-semibold">
                <dt>Est. profit</dt>
                <dd className={`tabular-nums ${profit !== null && profit < 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                  {formatMoney(profit, currency)}
                </dd>
              </div>
              <div className="flex justify-between text-xs text-muted-foreground"><dt>Markup over cost</dt><dd className="tabular-nums">{markup === null ? '—' : `${markup}%`}</dd></div>
            </dl>
            <p className="mt-4 text-xs leading-relaxed text-muted-foreground">
              Fees are an estimate ({(FEE_RATE * 100).toFixed(2)}% + {formatMoney(FEE_FIXED_CENTS, currency)}); actual eBay fees depend on category.
            </p>
          </section>

          <InventoryWidget form={form} errors={fieldErrors} onChange={patchForm} />

          {isReady ? (
            // E4: the end of the flow. One clear primary action: export for eBay.
            <section aria-label="Ready for eBay" className="widget animate-fade-in gap-3 text-center">
              <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[var(--accent-soft)] text-accent">
                <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
              </span>
              <div>
                <h2 className="text-lg font-semibold tracking-tight">Ready for eBay</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {missing === 0
                    ? 'Export the file, then upload it in Seller Hub under Reports → Uploads.'
                    : `Marked ready, but ${missing} ${missing === 1 ? 'item is' : 'items are'} still missing below. eBay may reject the file.`}
                </p>
              </div>
              <a href={`/api/ebay/export/csv?id=${listing.id}`} className="btn-primary h-11 w-full">
                <Download className="h-4 w-4" /> Export eBay CSV
              </a>
              {dirty && (
                <button type="button" className="btn-secondary h-11 w-full" onClick={() => void save()} disabled={busy !== null} aria-live="polite">
                  {busy === 'save' ? <><Loader2 className="h-4 w-4 animate-spin" /> Saving…</> : <><Save className="h-4 w-4" /> Save changes</>}
                </button>
              )}
              <button type="button" className="btn-ghost mx-auto" onClick={() => void save('draft')} disabled={busy !== null}>
                Move back to draft
              </button>
            </section>
          ) : (
            <section aria-label="Draft actions" className="widget gap-2">
              <button type="button" className="btn-primary h-11 w-full" onClick={() => void save()} disabled={busy !== null || !dirty} aria-live="polite">
                {busy === 'save' ? (
                  <><Loader2 className="h-4 w-4 animate-spin" /> Saving…</>
                ) : justSaved && !dirty ? (
                  <><CheckCircle2 className="h-4 w-4" /> Saved</>
                ) : dirty ? (
                  <><Save className="h-4 w-4" /> Save draft</>
                ) : (
                  'All changes saved'
                )}
              </button>
              <button type="button" className="btn-secondary h-11 w-full" onClick={() => void save('ready_for_review')} disabled={busy !== null || priceCents === null}>
                {busy === 'ready' ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                Save &amp; mark ready
              </button>
              {price.trim() === '' && <p className="text-center text-xs text-muted-foreground">Set a price to mark it ready.</p>}
              <p className="mt-2 text-center text-xs text-muted-foreground">
                Direct submission to eBay comes later. For now, export the CSV and upload it in eBay’s bulk listing tool.
              </p>
            </section>
          )}

          <ReadinessWidget items={readiness} />
        </div>
      </div>
    </div>
  );
}
