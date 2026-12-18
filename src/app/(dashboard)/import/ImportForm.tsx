'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { CheckCircle2, FlaskConical, FileSpreadsheet, Loader2, Store, UploadCloud } from 'lucide-react';
import { normalizeProductUrl } from '@/lib/input/forgiving';

function suppliers(aliexpressApi: boolean) {
  return [
    {
      id: 'mock',
      name: 'Demo supplier',
      description: 'Sample catalog — any URL works. Best for trying the flow.',
      placeholder: 'https://supplier.example/products/12345',
      icon: FlaskConical,
    },
    {
      id: 'csv',
      name: 'CSV feed',
      description: 'A public CSV catalog URL with title, price and image columns.',
      placeholder: 'https://example.com/catalog.csv',
      icon: FileSpreadsheet,
    },
    {
      id: 'aliexpress',
      name: 'AliExpress',
      description: aliexpressApi
        ? 'Any product or share link. Imports every variation with price, stock and images.'
        : 'Any product or share link. Imports the title and all images; prices and variations need API keys.',
      placeholder: 'https://a.aliexpress.com/_… or https://www.aliexpress.com/item/….html',
      icon: Store,
    },
  ] as const;
}

/** Pick the supplier from a pasted link so users don't have to. */
function detectSupplier(value: string): string | null {
  const link = normalizeProductUrl(value);
  if (!link) return null;
  const host = new URL(link).hostname.toLowerCase();
  if (/(^|\.)aliexpress\./.test(host)) return 'aliexpress';
  if (link.toLowerCase().split(/[?#]/)[0].endsWith('.csv')) return 'csv';
  return null;
}

const NOT_A_LINK = 'That doesn’t look like a product link. Paste the link from the supplier’s page or share button.';

type Stage = 'idle' | 'importing' | 'queued';

function newKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function ImportForm({ inline, aliexpressApi = false }: { inline: boolean; aliexpressApi?: boolean }) {
  const router = useRouter();
  const SUPPLIERS = suppliers(aliexpressApi);
  const [supplierId, setSupplierId] = useState<string>('mock');
  const [url, setUrl] = useState('');
  const [stage, setStage] = useState<Stage>('idle');
  const [error, setError] = useState<string | null>(null);
  const [duplicateUrl, setDuplicateUrl] = useState<string | null>(null);

  const useSample = () => {
    setSupplierId('mock');
    setUrl(`https://demo-supplier.example/products/${Math.floor(Math.random() * 900000 + 100000)}`);
    setError(null);
  };

  /** Show the clean link once the field loses focus, so people see exactly what will be imported. */
  const tidy = () => {
    const link = normalizeProductUrl(url);
    if (link && link !== url) setUrl(link);
    if (!link && url.trim()) setError(NOT_A_LINK);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setDuplicateUrl(null);
    const link = normalizeProductUrl(url);
    if (!link) {
      setError(NOT_A_LINK);
      return;
    }
    if (link !== url) setUrl(link);
    setStage('importing');
    try {
      const res = await fetch('/api/products', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: link, supplierId, idempotencyKey: newKey() }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.data?.productId) {
        router.push(`/products/${body.data.productId}/review`);
        return;
      }
      if (res.ok) {
        setStage('queued');
        return;
      }
      if (res.status === 409) {
        setDuplicateUrl(link);
        setError('You already imported this URL.');
      } else if (res.status === 400 && body.details?.url) {
        setError(NOT_A_LINK);
      } else {
        setError(body.error ?? 'The import failed. Try again in a moment.');
      }
    } catch {
      setError('Network error. Check your connection and try again.');
    }
    setStage('idle');
  };

  if (stage === 'queued') {
    return (
      <div className="island p-8 text-center">
        <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" />
        <h2 className="mt-3 text-lg font-semibold">Import queued</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          The worker is processing it. It will appear in Products with “Needs review” when it’s done.
        </p>
        <div className="mt-6 flex justify-center gap-2">
          <Link href="/products" className="btn-primary">Go to products</Link>
          <button type="button" className="btn-secondary" onClick={() => { setUrl(''); setStage('idle'); }}>
            Import another
          </button>
        </div>
      </div>
    );
  }

  const busy = stage === 'importing';

  return (
    <form onSubmit={submit} className="space-y-3">
      <fieldset className="island p-5 sm:p-6">
        <legend className="sr-only">Supplier</legend>
        <p className="widget-title mb-4">Choose a supplier</p>
        <div className="grid gap-2 sm:grid-cols-3">
          {SUPPLIERS.map((s) => {
            const Icon = s.icon;
            const checked = supplierId === s.id;
            return (
              <label
                key={s.id}
                className={`relative flex cursor-pointer flex-col gap-2 rounded-2xl border p-4 transition-colors ${
                  checked ? 'border-accent bg-[var(--accent-soft)]' : 'border-border hover:bg-island-muted'
                }`}
              >
                <input
                  type="radio"
                  name="supplier"
                  value={s.id}
                  checked={checked}
                  onChange={() => setSupplierId(s.id)}
                  className="sr-only"
                />
                <span className="flex items-center gap-2 text-sm font-semibold">
                  <Icon className={`h-4 w-4 ${checked ? 'text-accent' : 'text-muted-foreground'}`} />
                  {s.name}
                </span>
                <span className="text-xs leading-relaxed text-muted-foreground">{s.description}</span>
                {checked && <CheckCircle2 className="absolute right-3 top-3 h-4 w-4 text-accent" aria-hidden="true" />}
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="island p-5 sm:p-6">
        <label htmlFor="url" className="widget-title mb-4">Product URL</label>
        <input
          id="url"
          name="url"
          type="text"
          required
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder={SUPPLIERS.find((x) => x.id === supplierId)?.placeholder}
          className="field h-12 text-base"
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            if (error) setError(null);
            const detected = detectSupplier(e.target.value);
            if (detected) setSupplierId(detected);
          }}
          onBlur={tidy}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? 'url-error' : 'url-hint'}
          disabled={busy}
        />
        {error ? (
          <p id="url-error" className="field-error" role="alert">
            {error}{' '}
            {duplicateUrl && <Link href="/products" className="font-medium underline">Find it in Products</Link>}
          </p>
        ) : (
          <p id="url-hint" className="mt-2 text-xs text-muted-foreground">
            You can paste a whole share message. No supplier link handy?{' '}
            <button type="button" className="font-medium text-accent hover:underline" onClick={useSample}>
              Use a sample URL
            </button>
          </p>
        )}

        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-muted-foreground">
            {inline ? 'Imports run immediately and open the review screen.' : 'Imports run in the background worker.'}
          </p>
          <button type="submit" className="btn-primary h-11 px-6" disabled={busy || !url.trim()}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <UploadCloud className="h-4 w-4" />}
            {busy ? (supplierId === 'aliexpress' ? 'Fetching from AliExpress…' : 'Importing…') : 'Import product'}
          </button>
        </div>
      </div>
    </form>
  );
}
