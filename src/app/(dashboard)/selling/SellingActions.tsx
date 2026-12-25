'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Link2, Loader2, RefreshCw } from 'lucide-react';
import { useToast } from '@/components/layout/ToastProvider';

/** "Sync now": reads the eBay account, then refreshes the server-rendered page. */
export function SyncButton({ label = 'Sync now', primary = false }: { label?: string; primary?: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const sync = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/ebay/sync', { method: 'POST' });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error('Couldn’t sync with eBay', body.error);
        router.refresh();
        return;
      }
      const s = body.data as {
        active: number; sold: number; unsold: number; partial: boolean; warnings: string[];
        orders: { synced: number } | null;
      };
      if (s.partial) toast.error('Synced, with a problem', s.warnings[0]);
      else {
        const orders = s.orders ? `, ${s.orders.synced} order${s.orders.synced === 1 ? '' : 's'}` : '';
        toast.success('Synced with eBay', `${s.active} active, ${s.sold} sold, ${s.unsold} unsold${orders}`);
      }
      router.refresh();
    } finally {
      setBusy(false);
    }
  };

  return (
    <button type="button" className={primary ? 'btn-primary h-10' : 'btn-secondary h-10'} onClick={() => void sync()} disabled={busy}>
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
      {busy ? 'Syncing…' : label}
    </button>
  );
}

/** Starts eBay's sign-in (OAuth) and sends the browser there. */
export function ConnectButton({ environment, label = 'Connect eBay' }: { environment: 'sandbox' | 'production'; label?: string }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const connect = async () => {
    setBusy(true);
    const res = await fetch('/api/ebay/authorize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ environment }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.data?.authorizationUrl) {
      setBusy(false);
      toast.error('Couldn’t start the eBay connection', body.error);
      return;
    }
    window.location.href = body.data.authorizationUrl as string;
  };

  return (
    <button type="button" className="btn-primary h-10" onClick={() => void connect()} disabled={busy}>
      {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />}
      {label}
    </button>
  );
}
