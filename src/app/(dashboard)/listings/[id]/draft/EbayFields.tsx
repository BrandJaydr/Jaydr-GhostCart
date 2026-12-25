'use client';

import Link from 'next/link';
import { CheckCircle2, Circle, Plus, X } from 'lucide-react';
import {
  EBAY_CONDITIONS,
  type ItemSpecific,
  type ListingFields,
  type ReadinessItem,
} from '@/lib/listings/fields';
import { formatMoneyInput, parseMoney } from '@/lib/input/forgiving';

/** Form state for the eBay fields: strings for text inputs, parsed on save. */
export interface FieldsForm {
  sku: string;
  categoryId: string;
  conditionId: string;
  conditionNote: string;
  quantity: string;
  bestOfferEnabled: boolean;
  bestOfferMin: string;
  shippingPolicy: string;
  returnPolicy: string;
  paymentPolicy: string;
  handlingDays: string;
  locationPostcode: string;
  locationCountry: string;
}

const s = (v: string | number | null | undefined) => (v === null || v === undefined ? '' : String(v));

export function formFromFields(f: ListingFields | undefined): FieldsForm {
  return {
    sku: s(f?.sku),
    categoryId: s(f?.categoryId),
    conditionId: s(f?.conditionId),
    conditionNote: s(f?.conditionNote),
    quantity: s(f?.quantity),
    bestOfferEnabled: f?.bestOfferEnabled ?? false,
    bestOfferMin: formatMoneyInput(f?.bestOfferMinCents ?? null),
    shippingPolicy: s(f?.shippingPolicy),
    returnPolicy: s(f?.returnPolicy),
    paymentPolicy: s(f?.paymentPolicy),
    handlingDays: s(f?.handlingDays),
    locationPostcode: s(f?.locationPostcode),
    locationCountry: s(f?.locationCountry),
  };
}

const intOrNull = (v: string): number | null | 'bad' => {
  const t = v.trim();
  if (!t) return null;
  return /^\d+$/.test(t) ? Number(t) : 'bad';
};

export type FieldErrors = Partial<Record<keyof FieldsForm, string>>;

/** Lenient parse of the form into the PUT payload, with per-field messages. */
export function formToPayload(form: FieldsForm): { payload: Record<string, unknown>; errors: FieldErrors } {
  const errors: FieldErrors = {};
  // People paste "Category: 20349" or "#20349"; keep the digits.
  const category = form.categoryId.replace(/[^\d]/g, '');
  if (form.categoryId.trim() && !category) errors.categoryId = 'Use the category number, like 20349.';
  const quantity = intOrNull(form.quantity);
  if (quantity === 'bad') errors.quantity = 'Enter a whole number, like 5.';
  const handling = intOrNull(form.handlingDays);
  if (handling === 'bad' || (typeof handling === 'number' && handling > 30)) errors.handlingDays = 'Enter 0 to 30 days.';
  const country = form.locationCountry.trim().toUpperCase();
  if (country && !/^[A-Z]{2}$/.test(country)) errors.locationCountry = 'Use a 2-letter code, like US.';
  const bestOfferMin = form.bestOfferMin.trim() ? parseMoney(form.bestOfferMin) : null;
  if (form.bestOfferMin.trim() && bestOfferMin === null) errors.bestOfferMin = 'Enter one amount, like 18.00.';

  return {
    errors,
    payload: {
      sku: form.sku,
      categoryId: category || null,
      conditionId: form.conditionId ? Number(form.conditionId) : null,
      conditionNote: form.conditionNote,
      quantity: typeof quantity === 'number' ? quantity : null,
      bestOfferEnabled: form.bestOfferEnabled,
      bestOfferMinCents: form.bestOfferEnabled ? bestOfferMin : null,
      shippingPolicy: form.shippingPolicy,
      returnPolicy: form.returnPolicy,
      paymentPolicy: form.paymentPolicy,
      handlingDays: typeof handling === 'number' ? handling : null,
      locationPostcode: form.locationPostcode,
      locationCountry: country || null,
    },
  };
}

interface FormProps {
  form: FieldsForm;
  errors: FieldErrors;
  onChange: (patch: Partial<FieldsForm>) => void;
}

function Field({
  id,
  label,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: React.ReactNode;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={id} className="field-label">{label}</label>
      {children}
      {error ? (
        <p id={`${id}-error`} className="field-error" role="alert">{error}</p>
      ) : hint ? (
        <p className="mt-1.5 text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

const inputProps = (id: string, error?: string) => ({
  id,
  className: 'field',
  'aria-invalid': Boolean(error),
  'aria-describedby': error ? `${id}-error` : undefined,
});

export function CategoryConditionWidget({ form, errors, onChange, showNote = true }: FormProps & { showNote?: boolean }) {
  return (
    <section aria-label="Category and condition" className="widget">
      <p className="widget-title">Category &amp; condition</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field
          id="categoryId"
          label="eBay category number"
          error={errors.categoryId}
          hint={<>Find it with eBay’s category search when you list an item, e.g. 20349.</>}
        >
          <input
            {...inputProps('categoryId', errors.categoryId)}
            inputMode="numeric"
            autoComplete="off"
            placeholder="20349"
            value={form.categoryId}
            onChange={(e) => onChange({ categoryId: e.target.value })}
          />
        </Field>
        <Field id="conditionId" label="Condition">
          <select
            id="conditionId"
            className="field"
            value={form.conditionId}
            onChange={(e) => onChange({ conditionId: e.target.value })}
          >
            <option value="">Choose…</option>
            {EBAY_CONDITIONS.map((c) => (
              <option key={c.id} value={c.id}>{c.label}</option>
            ))}
          </select>
        </Field>
        {showNote && form.conditionId !== '' && form.conditionId !== '1000' && (
          <div className="sm:col-span-2">
            <Field id="conditionNote" label="Condition details" hint="Optional. Describe wear, defects or what’s missing.">
              <textarea
                id="conditionNote"
                rows={2}
                className="field"
                value={form.conditionNote}
                onChange={(e) => onChange({ conditionNote: e.target.value })}
              />
            </Field>
          </div>
        )}
      </div>
    </section>
  );
}

export function ItemSpecificsWidget({
  specifics,
  onChange,
}: {
  specifics: ItemSpecific[];
  onChange: (next: ItemSpecific[]) => void;
}) {
  const update = (i: number, patch: Partial<ItemSpecific>) =>
    onChange(specifics.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  return (
    <section aria-label="Item specifics" className="widget">
      <p className="widget-title">Item specifics</p>
      <p className="mt-1 text-xs text-muted-foreground">
        Buyers filter search results by these. Separate several values with commas.
      </p>
      <ul className="mt-4 space-y-2">
        {specifics.map((spec, i) => (
          <li key={i} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] items-center gap-2">
            <input
              className="field"
              aria-label={`Name ${i + 1}`}
              placeholder="Name, e.g. Color"
              value={spec.name}
              onChange={(e) => update(i, { name: e.target.value })}
            />
            <input
              className="field"
              aria-label={`${spec.name || `Item specific ${i + 1}`} value`}
              placeholder="Value"
              value={spec.values.join(', ')}
              onChange={(e) => update(i, { values: e.target.value.split(',').map((v) => v.trimStart()) })}
            />
            <button
              type="button"
              className="btn-ghost h-10 w-10 p-0"
              aria-label={`Remove ${spec.name || `item specific ${i + 1}`}`}
              onClick={() => onChange(specifics.filter((_, j) => j !== i))}
            >
              <X className="h-4 w-4" />
            </button>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="btn-ghost mt-3"
        onClick={() => onChange([...specifics, { name: '', values: [] }])}
      >
        <Plus className="h-4 w-4" /> Add item specific
      </button>
    </section>
  );
}

export function InventoryWidget({ form, errors, onChange, showSku = true }: FormProps & { showSku?: boolean }) {
  return (
    <section aria-label="Inventory" className="widget">
      <p className="widget-title">Inventory &amp; offers</p>
      <div className="mt-4 grid grid-cols-2 gap-4">
        {showSku && (
        <Field id="sku" label="SKU" hint="eBay’s Custom label.">
          <input {...inputProps('sku')} autoComplete="off" spellCheck={false} className="field font-mono" value={form.sku} onChange={(e) => onChange({ sku: e.target.value })} />
        </Field>
        )}
        <Field id="quantity" label="Quantity" error={errors.quantity}>
          <input {...inputProps('quantity', errors.quantity)} inputMode="numeric" autoComplete="off" value={form.quantity} onChange={(e) => onChange({ quantity: e.target.value })} />
        </Field>
      </div>
      <label className="mt-4 flex min-h-[44px] cursor-pointer items-center gap-3 text-sm">
        <input
          type="checkbox"
          className="h-4 w-4 accent-[var(--accent)]"
          checked={form.bestOfferEnabled}
          onChange={(e) => onChange({ bestOfferEnabled: e.target.checked })}
        />
        Accept offers (Best Offer)
      </label>
      {showSku && form.bestOfferEnabled && (
        <div className="mt-2">
          <Field id="bestOfferMin" label="Decline offers below" error={errors.bestOfferMin} hint="Optional. Leave empty to review every offer.">
            <input
              {...inputProps('bestOfferMin', errors.bestOfferMin)}
              inputMode="decimal"
              autoComplete="off"
              placeholder="0.00"
              value={form.bestOfferMin}
              onChange={(e) => onChange({ bestOfferMin: e.target.value })}
            />
          </Field>
        </div>
      )}
    </section>
  );
}

export function ShippingWidget({ form, errors, onChange, showDefaultsLink = true }: FormProps & { showDefaultsLink?: boolean }) {
  return (
    <section aria-label="Shipping and returns" className="widget">
      <p className="widget-title">Shipping &amp; returns</p>
      <p className="mt-1 text-xs text-muted-foreground">
        Use the policy names exactly as they appear in eBay’s Business policies.
        {showDefaultsLink && (
          <> Set them once in <Link href="/settings" className="text-accent hover:underline">Listing defaults</Link>.</>
        )}
      </p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field id="shippingPolicy" label="Shipping policy">
          <input {...inputProps('shippingPolicy')} autoComplete="off" placeholder="e.g. Free shipping 5–10 days" value={form.shippingPolicy} onChange={(e) => onChange({ shippingPolicy: e.target.value })} />
        </Field>
        <Field id="returnPolicy" label="Return policy">
          <input {...inputProps('returnPolicy')} autoComplete="off" placeholder="e.g. 30-day returns" value={form.returnPolicy} onChange={(e) => onChange({ returnPolicy: e.target.value })} />
        </Field>
        <Field id="paymentPolicy" label="Payment policy" hint="Optional on most eBay sites.">
          <input {...inputProps('paymentPolicy')} autoComplete="off" value={form.paymentPolicy} onChange={(e) => onChange({ paymentPolicy: e.target.value })} />
        </Field>
        <Field id="handlingDays" label="Handling time (days)" error={errors.handlingDays} hint="Days until you ship. Dropshipping is often 3–5.">
          <input {...inputProps('handlingDays', errors.handlingDays)} inputMode="numeric" autoComplete="off" value={form.handlingDays} onChange={(e) => onChange({ handlingDays: e.target.value })} />
        </Field>
        <Field id="locationPostcode" label="Item location postcode">
          <input {...inputProps('locationPostcode')} autoComplete="postal-code" value={form.locationPostcode} onChange={(e) => onChange({ locationPostcode: e.target.value })} />
        </Field>
        <Field id="locationCountry" label="Country" error={errors.locationCountry}>
          <input
            {...inputProps('locationCountry', errors.locationCountry)}
            autoComplete="country"
            maxLength={2}
            placeholder="US"
            className="field uppercase"
            value={form.locationCountry}
            onChange={(e) => onChange({ locationCountry: e.target.value })}
          />
        </Field>
      </div>
    </section>
  );
}

export function ReadinessWidget({ items }: { items: ReadinessItem[] }) {
  const missing = items.filter((i) => !i.ok);
  return (
    <section aria-label="eBay checklist" className="widget">
      <p className="widget-title">eBay checklist</p>
      <p className="mt-1 text-xs text-muted-foreground">
        {missing.length === 0
          ? 'Everything eBay’s bulk upload needs is filled in.'
          : `${missing.length} of ${items.length} still to do before the CSV uploads cleanly.`}
      </p>
      <ul className="mt-3 space-y-1.5 text-sm">
        {items.map((i) => (
          <li key={i.key} className="flex items-start gap-2">
            {i.ok ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            ) : (
              <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            )}
            <span>
              <span className={i.ok ? 'text-muted-foreground' : 'font-medium'}>{i.label}</span>
              <span className="sr-only">{i.ok ? ': done' : ': missing'}</span>
              {!i.ok && i.hint && <span className="block text-xs text-muted-foreground">{i.hint}</span>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
