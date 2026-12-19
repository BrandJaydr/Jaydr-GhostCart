'use client';

import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Save } from 'lucide-react';
import type { ListingFields } from '@/lib/listings/fields';
import { Bone } from '@/components/ui/LoadingSkeleton';
import { useToast } from '@/components/layout/ToastProvider';
import {
  CategoryConditionWidget,
  InventoryWidget,
  ShippingWidget,
  formFromFields,
  formToPayload,
  type FieldErrors,
  type FieldsForm,
} from '../listings/[id]/draft/EbayFields';

export function ListingDefaultsForm() {
  const toast = useToast();
  const [saved, setSaved] = useState<FieldsForm | null>(null);
  const [form, setForm] = useState<FieldsForm | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [justSaved, setJustSaved] = useState(false);

  const load = useCallback(async () => {
    setLoadError(null);
    const res = await fetch('/api/settings/listing-defaults', { cache: 'no-store' });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setLoadError(body.error ?? 'Could not load your listing defaults.');
      return;
    }
    const f = formFromFields(body.data as ListingFields);
    setSaved(f);
    setForm(f);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loadError) {
    return (
      <div className="island p-8 text-center">
        <AlertTriangle className="mx-auto h-8 w-8 text-amber-500" />
        <p className="mt-2 text-sm">{loadError}</p>
        <button type="button" className="btn-primary mt-4" onClick={() => void load()}>Try again</button>
      </div>
    );
  }

  if (!form) {
    return (
      <div className="space-y-3" aria-busy="true">
        <span className="sr-only">Loading listing defaults</span>
        {[0, 1, 2].map((i) => (
          <div key={i} className="widget space-y-3">
            <Bone className="h-4 w-40" />
            <Bone className="h-10 w-full" />
          </div>
        ))}
      </div>
    );
  }

  const patch = (p: Partial<FieldsForm>) => {
    setForm({ ...form, ...p });
    setJustSaved(false);
    setErrors((e) => {
      const next = { ...e };
      for (const k of Object.keys(p)) delete next[k as keyof FieldsForm];
      return next;
    });
  };
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);

  const save = async () => {
    const { payload, errors: errs } = formToPayload(form);
    if (Object.keys(errs).length > 0) {
      setErrors(errs);
      document.getElementById(Object.keys(errs)[0])?.focus();
      return;
    }
    setBusy(true);
    const res = await fetch('/api/settings/listing-defaults', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const body = await res.json().catch(() => ({}));
    setBusy(false);
    if (!res.ok) {
      toast.error('Couldn’t save your defaults', body.error);
      return;
    }
    const f = formFromFields(body.data as ListingFields);
    setSaved(f);
    setForm(f);
    setJustSaved(true);
  };

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <div className="grid gap-3 lg:grid-cols-2">
        <div className="space-y-3">
          <CategoryConditionWidget form={form} errors={errors} onChange={patch} showNote={false} />
          <InventoryWidget form={form} errors={errors} onChange={patch} showSku={false} />
        </div>
        <ShippingWidget form={form} errors={errors} onChange={patch} showDefaultsLink={false} />
      </div>
      <div className="island-bar sticky bottom-24 z-20 flex items-center justify-end gap-3 rounded-[1.25rem] p-3 lg:bottom-3">
        <p className="mr-auto text-sm text-muted-foreground" role="status">
          {justSaved && !dirty ? 'Saved. New drafts will use these values.' : dirty ? 'You have unsaved changes.' : ''}
        </p>
        <button type="submit" className="btn-primary" disabled={busy || !dirty}>
          {busy ? <><Loader2 className="h-4 w-4 animate-spin" /> Saving…</> : justSaved && !dirty ? <><CheckCircle2 className="h-4 w-4" /> Saved</> : <><Save className="h-4 w-4" /> Save defaults</>}
        </button>
      </div>
    </form>
  );
}
