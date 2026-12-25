'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  FileText,
  ImageOff,
  Loader2,
  Pencil,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import type { CanonicalProduct } from '@/lib/types/canonical';
import { StatusPill } from '@/components/ui/StatusPill';
import { SafeImage } from '@/components/ui/SafeImage';
import { formatMoneyInput, parseMoney } from '@/lib/input/forgiving';
import { ReviewSkeleton } from '@/components/ui/LoadingSkeleton';
import { useToast } from '@/components/layout/ToastProvider';
import { formatMoney, formatRelative } from '@/lib/format';
import type { CanonicalVariant } from '@/lib/types/canonical';

function formatVariantPriceRange(variants: CanonicalVariant[], currency: string): string {
  const prices = variants.map((v) => v.priceCents).filter((p): p is number => p !== null);
  if (prices.length === 0) return 'Prices not reported';
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  return min === max ? formatMoney(min, currency) : `${formatMoney(min, currency)} – ${formatMoney(max, currency)}`;
}

type Product = CanonicalProduct & {
  reviewStatus?: string;
  normalizationCompleteness?: number | null;
  supplierName?: string | null;
  supplierAdapter?: string | null;
};

const AVAILABILITY = [
  { value: 'in_stock', label: 'In stock' },
  { value: 'limited', label: 'Limited stock' },
  { value: 'out_of_stock', label: 'Out of stock' },
  { value: 'unknown', label: 'Unknown' },
];

interface Draft {
  title: string;
  description: string;
  price: string;
  availability: string;
}

function toDraft(p: Product): Draft {
  return {
    title: p.title ?? '',
    description: p.description ?? '',
    price: formatMoneyInput(p.supplierPriceCents ?? 0),
    availability: p.availability ?? 'unknown',
  };
}


const FIELD_LABELS: Record<string, string> = {
  title: 'Title',
  description: 'Description',
  primary_image_url: 'Photos',
  supplier_price_cents: 'Cost',
  availability: 'Availability',
  variations: 'Variations',
  currency: 'Currency',
  identifiers: 'Identifiers',
};

/** Human label for a confidence field ("supplier_price_cents" → "Cost"). */
function fieldLabel(field: string): string {
  const known = FIELD_LABELS[field];
  if (known) return known;
  const words = field.replace(/_/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** ["Description", "Cost", "Variations"] → "Description, cost and variations". */
function joinFields(fields: string[]): string {
  const [first, ...rest] = fields;
  const tail = rest.map((f) => f.toLowerCase());
  if (tail.length === 0) return first ?? '';
  return `${[first, ...tail.slice(0, -1)].join(', ')} and ${tail[tail.length - 1]}`;
}
export function ProductReviewClient({ productId }: { productId: string }) {
  const router = useRouter();
  const toast = useToast();
  const [product, setProduct] = useState<Product | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeImage, setActiveImage] = useState(0);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<null | 'save' | 'approved' | 'rejected' | 'listing'>(null);
  const [costError, setCostError] = useState(false);
  // Brief "Saved" note in the Details header, where the person is looking (no toast).
  const [justSaved, setJustSaved] = useState(false);
  const savedTimer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(savedTimer.current), []);
  const costRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const res = await fetch(`/api/products/${productId}`, { cache: 'no-store' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(res.status === 404 ? 'This product doesn’t exist in your workspace.' : body.error ?? 'Could not load the product.');
      setProduct(body.data);
      setDraft(toDraft(body.data));
    } catch (err) {
      setLoadError((err as Error).message);
    }
  }, [productId]);

  useEffect(() => {
    void load();
  }, [load]);

  const saveEdits = async () => {
    if (!product || !draft) return;
    const changes: Record<string, unknown> = {};
    if (draft.title.trim() !== product.title) changes.title = draft.title.trim();
    if (draft.description !== (product.description ?? '')) changes.description = draft.description;
    // Lenient: "$12.40", "12,40", "US $12.40" all mean 1240 cents. Empty means not known yet.
    const cents = draft.price.trim() === '' ? 0 : parseMoney(draft.price);
    if (cents === null) {
      setCostError(true);
      costRef.current?.focus();
      return;
    }
    if (cents !== product.supplierPriceCents) changes.supplier_price_cents = cents;
    if (draft.availability !== product.availability) changes.availability = draft.availability;
    if (Object.keys(changes).length === 0) {
      setEditing(false);
      return;
    }
    if (changes.title === '') {
      toast.error('Title can’t be empty');
      return;
    }
    setBusy('save');
    const res = await fetch(`/api/products/${productId}/corrections`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(changes),
    });
    setBusy(null);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error('Couldn’t save your changes', body.error);
      return;
    }
    setEditing(false);
    await load();
    setJustSaved(true);
    clearTimeout(savedTimer.current);
    savedTimer.current = setTimeout(() => setJustSaved(false), 4000);
  };

  const setStatus = async (status: 'approved' | 'rejected') => {
    setBusy(status);
    const res = await fetch(`/api/products/${productId}/review-status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    setBusy(null);
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast.error(status === 'approved' ? 'Couldn’t approve' : 'Couldn’t reject', body.error);
      return;
    }
    toast.success(status === 'approved' ? 'Product approved' : 'Product rejected');
    await load();
  };

  const createListing = async () => {
    setBusy('listing');
    const res = await fetch('/api/listings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId, marketplace: 'ebay' }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.data?.id) {
      setBusy(null);
      toast.error('Couldn’t create the listing draft', body.error);
      return;
    }
    router.push(`/listings/${body.data.id}/draft`);
  };

  if (loadError) {
    return (
      <div className="island mx-auto max-w-lg p-10 text-center">
        <AlertTriangle className="mx-auto h-10 w-10 text-amber-500" />
        <h1 className="mt-3 text-lg font-semibold">Can’t show this product</h1>
        <p className="mt-1 text-sm text-muted-foreground">{loadError}</p>
        <div className="mt-6 flex justify-center gap-2">
          <button type="button" className="btn-primary" onClick={() => void load()}>Try again</button>
          <Link href="/products" className="btn-secondary">Back to products</Link>
        </div>
      </div>
    );
  }

  if (!product || !draft) return <ReviewSkeleton />;

  const status = product.reviewStatus ?? 'pending_review';
  const images = [product.primaryImageUrl, ...(product.additionalImageUrls ?? [])].filter(Boolean) as string[];
  const confidence = product.confidence ?? [];
  const overall = confidence.length
    ? Math.round((confidence.reduce((a, c) => a + (c.score ?? 0), 0) / confidence.length) * 100)
    : null;
  // One line per distinct message, listing every field it applies to (no repeated sentences).
  const warnings = [...confidence
    .flatMap((c) => (c.warnings ?? []).map((text) => ({ field: fieldLabel(c.field), text })))
    .reduce((acc, w) => acc.set(w.text, [...(acc.get(w.text) ?? []), w.field]), new Map<string, string[]>())]
    .map(([text, fields]) => ({ fields: joinFields(fields), text }));
  const variants = product.variants ?? [];
  const optionNames = [...new Set(variants.flatMap((v) => Object.keys(v.options ?? {})))];
  const linkOnlyImport = product.supplierAdapter === 'aliexpress' && confidence.some((c) => c.field === 'variations' && c.score < 0.5);

  return (
    <div className="space-y-3">
      <section className="flex flex-col gap-3 px-1 pt-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <Link href="/products" className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-3.5 w-3.5" /> Products
          </Link>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-balance">{product.title}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {/* Keyed on status so the pill fades in when it changes (UI plan D3). */}
            <span key={status} className="inline-flex animate-fade-in"><StatusPill status={status} /></span>
            {product.supplierName && <span>{product.supplierName} ·</span>}
            <span>Imported {formatRelative(product.importedAt)}</span>
            <span>· {images.length} {images.length === 1 ? 'image' : 'images'}</span>
            {variants.length > 0 && <span>· {variants.length} variations</span>}
            {product.identifiers?.sku && <span>· SKU {String(product.identifiers.sku)}</span>}
          </div>
        </div>
      </section>

      <div className="grid gap-3 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        {/* Gallery island */}
        <section aria-label="Images" className="island p-3">
          <div className="aspect-square overflow-hidden rounded-2xl bg-island-muted">
            {images.length > 0 ? (
              <SafeImage src={images[activeImage] ?? images[0]} alt={product.title} className="h-full w-full object-cover" />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
                <ImageOff className="h-8 w-8" /> No images from the supplier
              </div>
            )}
          </div>
          {images.length > 1 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {images.map((src, i) => (
                <button
                  key={src}
                  type="button"
                  onClick={() => setActiveImage(i)}
                  aria-label={`Show image ${i + 1}`}
                  aria-pressed={i === activeImage}
                  className={`h-16 w-16 overflow-hidden rounded-xl border-2 ${i === activeImage ? 'border-accent' : 'border-transparent opacity-70 hover:opacity-100'}`}
                >
                  <SafeImage src={src} alt="" className="h-full w-full object-cover" />
                </button>
              ))}
            </div>
          )}
        </section>

        <div className="space-y-3">
          {/* Details island */}
          <section aria-label="Product details" className="widget">
            <div className="flex items-center justify-between">
              <p className="widget-title">Details</p>
              <span role="status" className="ml-auto mr-2 text-xs font-medium text-emerald-700 dark:text-emerald-300">
                {justSaved && !editing && (
                  <span className="inline-flex items-center gap-1">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> Saved. The supplier’s original values are kept.
                  </span>
                )}
              </span>
              {!editing ? (
                <button type="button" className="btn-ghost h-9 px-3" onClick={() => { setJustSaved(false); setEditing(true); }}>
                  <Pencil className="h-4 w-4" /> Edit
                </button>
              ) : null}
            </div>

            {editing ? (
              <div className="mt-4 space-y-4">
                <div>
                  <label htmlFor="title" className="field-label">Title</label>
                  <input id="title" className="field" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
                </div>
                <div>
                  <label htmlFor="description" className="field-label">Description</label>
                  <textarea id="description" rows={5} className="field" value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="price" className="field-label">Supplier cost ({product.currency})</label>
                    <input
                      ref={costRef}
                      id="price"
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder="0.00"
                      className="field tabular-nums"
                      value={draft.price}
                      onChange={(e) => {
                        setDraft({ ...draft, price: e.target.value });
                        setCostError(false);
                      }}
                      onBlur={() => {
                        if (draft.price.trim() === '') return;
                        const cents = parseMoney(draft.price);
                        if (cents === null) setCostError(true);
                        else setDraft({ ...draft, price: formatMoneyInput(cents) });
                      }}
                      aria-invalid={costError}
                      aria-describedby={costError ? 'price-error' : undefined}
                    />
                    {costError && (
                      <p id="price-error" className="field-error" role="alert">
                        Enter one amount, like 12.40. Currency symbols and commas are fine.
                      </p>
                    )}
                  </div>
                  <div>
                    <label htmlFor="availability" className="field-label">Availability</label>
                    <select id="availability" className="field" value={draft.availability} onChange={(e) => setDraft({ ...draft, availability: e.target.value })}>
                      {AVAILABILITY.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
                    </select>
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <button type="button" className="btn-secondary" onClick={() => { setDraft(toDraft(product)); setCostError(false); setEditing(false); }}>
                    <RotateCcw className="h-4 w-4" /> Cancel
                  </button>
                  <button type="button" className="btn-primary" onClick={() => void saveEdits()} disabled={busy === 'save'}>
                    {busy === 'save' ? <><Loader2 className="h-4 w-4 animate-spin" /> Saving…</> : 'Save changes'}
                  </button>
                </div>
              </div>
            ) : (
              <dl className="mt-4 grid gap-x-6 gap-y-4 sm:grid-cols-2">
                <div>
                  <dt className="text-xs text-muted-foreground">Supplier cost</dt>
                  {product.supplierPriceCents > 0 ? (
                    <dd className="mt-0.5 text-xl font-semibold tabular-nums">{formatMoney(product.supplierPriceCents, product.currency)}</dd>
                  ) : (
                    <dd className="mt-0.5">
                      <button type="button" onClick={() => setEditing(true)} className="text-base font-semibold text-amber-700 hover:underline dark:text-amber-300">
                        Cost needed — add it
                      </button>
                    </dd>
                  )}
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Availability</dt>
                  <dd className="mt-1 text-sm font-medium">{AVAILABILITY.find((a) => a.value === product.availability)?.label ?? product.availability}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-xs text-muted-foreground">Description</dt>
                  <dd className="mt-1 whitespace-pre-line text-sm leading-relaxed">{product.description || <span className="text-muted-foreground">No description</span>}</dd>
                </div>
                <div className="sm:col-span-2">
                  <dt className="text-xs text-muted-foreground">Source</dt>
                  <dd className="mt-1 text-sm">
                    <a href={product.sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex max-w-full items-center gap-1 text-accent hover:underline">
                      <span className="truncate">{product.sourceUrl}</span>
                      <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                    </a>
                  </dd>
                </div>
              </dl>
            )}
          </section>

          {/* Data quality island */}
          <section aria-label="Data quality" className="widget">
            <div className="flex items-center justify-between">
              <p className="widget-title">Data quality</p>
              {overall !== null && <span className="text-sm font-semibold tabular-nums">{overall}%</span>}
            </div>
            <ul className="mt-4 space-y-3">
              {confidence.map((c) => {
                const pct = Math.round((c.score ?? 0) * 100);
                return (
                  <li key={c.field}>
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground">{fieldLabel(c.field)}</span>
                      <span className="tabular-nums">{pct}%</span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-island-muted">
                      <div className={`h-full rounded-full ${pct >= 80 ? 'bg-emerald-500' : pct >= 50 ? 'bg-amber-500' : 'bg-red-500'}`} style={{ width: `${pct}%` }} />
                    </div>
                  </li>
                );
              })}
            </ul>
            {warnings.length > 0 && (
              <ul className="mt-4 space-y-2">
                {warnings.map((w, i) => (
                  <li key={i} className="flex gap-2 rounded-xl bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span><span className="font-medium">{w.fields}:</span> {w.text}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      {/* Variations island */}
      <section aria-label="Variations" className="widget">
        <div className="flex items-center justify-between gap-3">
          <p className="widget-title">Variations
            {variants.length > 0 && <span className="font-normal text-muted-foreground">({variants.length})</span>}
          </p>
          {variants.length > 0 && (
            <span className="text-xs text-muted-foreground">
              {formatVariantPriceRange(variants, product.currency)}
            </span>
          )}
        </div>
        {variants.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">
            {linkOnlyImport
              ? 'Variations, prices and stock aren’t on AliExpress’s public page. Add AliExpress API keys (see DEPLOY.md) and re-import to bring in every variation.'
              : 'This product has a single variation.'}
          </p>
        ) : (
          <div className="mt-3 -mx-1 overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th scope="col" className="px-1 py-2 font-medium">Image</th>
                  {optionNames.map((name) => <th key={name} scope="col" className="px-2 py-2 font-medium">{name}</th>)}
                  <th scope="col" className="px-2 py-2 font-medium">SKU</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Cost</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Stock</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--island-border)]">
                {variants.map((v) => (
                  <tr key={v.sku}>
                    <td className="px-1 py-2">
                      <SafeImage src={v.imageUrl} alt="" className="h-10 w-10 rounded-lg object-cover" style={{ width: 40, height: 40 }} />
                    </td>
                    {optionNames.map((name) => <td key={name} className="px-2 py-2">{v.options?.[name] ?? '—'}</td>)}
                    <td className="max-w-[10rem] truncate px-2 py-2 font-mono text-xs text-muted-foreground" title={v.sku}>{v.sku}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{v.priceCents === null ? '—' : formatMoney(v.priceCents, v.currency)}</td>
                    <td className={`px-2 py-2 text-right tabular-nums ${v.stock === 0 ? 'text-red-600 dark:text-red-400' : ''}`}>
                      {v.stock === null ? '—' : v.stock === 0 ? 'Sold out' : v.stock}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Decision bar: a floating island that stays in reach. */}
      <section
        aria-label="Review decision"
        className="island-bar sticky bottom-24 z-20 flex flex-col gap-3 rounded-[1.25rem] p-4 sm:flex-row sm:items-center lg:bottom-3"
      >
        {/* Reject sits at the far left, away from Approve, so a slip of the finger doesn't hit it. */}
        <p key={status} className="animate-fade-in text-sm sm:order-2 sm:flex-1">
          {status === 'pending_review' && 'Check the details above, then approve this product to list it.'}
          {status === 'approved' && 'Approved. Create a listing draft to set your price and export it.'}
          {status === 'rejected' && 'Rejected products can’t be listed. You can still approve it if you change your mind.'}
        </p>
        <div className="flex items-center gap-2 sm:contents">
          {status !== 'rejected' && status !== 'approved' && (
            <button type="button" className="btn-danger sm:order-1" onClick={() => void setStatus('rejected')} disabled={busy !== null}>
              {busy === 'rejected' ? <Loader2 className="h-4 w-4 animate-spin" /> : <XCircle className="h-4 w-4" />} Reject
            </button>
          )}
          {status !== 'approved' ? (
            <button type="button" className="btn-primary ml-auto sm:order-3" onClick={() => void setStatus('approved')} disabled={busy !== null || editing}>
              {busy === 'approved' ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />} Approve
            </button>
          ) : (
            <button type="button" className="btn-primary ml-auto sm:order-3" onClick={() => void createListing()} disabled={busy !== null || editing}>
              {busy === 'listing' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileText className="h-4 w-4" />} Create listing draft
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
