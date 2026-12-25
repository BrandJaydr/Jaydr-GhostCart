'use client';

/**
 * Browser side of browser alerts. Everything here runs from a button click:
 * the permission prompt must be asked inside the click handler, so it is the
 * first thing `enableBrowserAlerts` does.
 */

export type EnableResult = 'ok' | 'denied' | 'unsupported' | 'unconfigured' | 'failed';

export function browserSupportsPush(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

/** 'unsupported' covers iPhone Safari outside a Home Screen app. */
export function pushPermission(): NotificationPermission | 'unsupported' {
  return browserSupportsPush() ? Notification.permission : 'unsupported';
}

function keyBytes(base64Url: string): Uint8Array {
  const pad = '='.repeat((4 - (base64Url.length % 4)) % 4);
  const raw = atob((base64Url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!browserSupportsPush()) return null;
  const reg = await navigator.serviceWorker.getRegistration('/sw.js');
  return reg ? reg.pushManager.getSubscription() : null;
}

/** Is this browser subscribed (and is the permission still granted)? */
export async function browserAlertsOn(): Promise<boolean> {
  try {
    return pushPermission() === 'granted' && (await currentSubscription()) !== null;
  } catch {
    return false;
  }
}

export async function enableBrowserAlerts(): Promise<EnableResult> {
  if (!browserSupportsPush()) return 'unsupported';
  // First, while the click is still fresh.
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return 'denied';

  try {
    const res = await fetch('/api/notifications/prefs', { cache: 'no-store' });
    const body = (await res.json()) as { data?: { vapidPublicKey?: string } };
    const key = body.data?.vapidPublicKey;
    if (!key) return 'unconfigured';

    const reg = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    const sub =
      (await reg.pushManager.getSubscription()) ??
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));

    const json = sub.toJSON();
    const saved = await fetch('/api/notifications/push', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
    });
    if (!saved.ok) {
      await sub.unsubscribe().catch(() => undefined);
      return 'failed';
    }
    return 'ok';
  } catch {
    return 'failed';
  }
}

export async function disableBrowserAlerts(): Promise<void> {
  const sub = await currentSubscription();
  if (!sub) return;
  const endpoint = sub.endpoint;
  await sub.unsubscribe().catch(() => undefined);
  await fetch('/api/notifications/push', {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint }),
  }).catch(() => undefined);
}
