import type { Metadata } from 'next';
import { ImportForm } from './ImportForm';
import { aliExpressApiConfigured } from '@/lib/adapters/aliexpress/adapter';

export const metadata: Metadata = {
  title: 'Import product',
};

/** Screen 2 of the vertical slice: paste a supplier URL to start an import. */
export const dynamic = 'force-dynamic';

export default function ImportPage() {
  return (
    <div className="mx-auto max-w-3xl space-y-3">
      <section className="px-1 pt-2">
        <h1 className="text-2xl font-semibold tracking-tight">Import a product</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Paste a supplier product link. GhostCart normalizes it, then you review it before it can be listed.
        </p>
      </section>
      <ImportForm inline={process.env.IMPORT_MODE === 'inline'} aliexpressApi={aliExpressApiConfigured()} />
    </div>
  );
}
