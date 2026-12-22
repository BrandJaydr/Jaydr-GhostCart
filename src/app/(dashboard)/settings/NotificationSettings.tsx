'use client';

import { useCallback, useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import { Bone } from '@/components/ui/LoadingSkeleton';
import { useToast } from '@/components/layout/ToastProvider';
import { TYPE_LABEL } from '@/components/notifications/NoticeRow';
import {
  browserAlertsOn,
  disableBrowserAlerts,
  enableBrowserAlerts,
  pushPermission,
} from '@/lib/notifications/push-client';
import type { Prefs } from '@/lib/notifications/prompt';
import {
  NOTICE_TYPES,
  canDisableInApp,
  channelOn,
  type Channel,
  type NoticeType,
} from '@/lib/notifications/types';

interface Available {
  browser: boolean;
  email: boolean;
  whatsapp: boolean;
}

const COLUMN_LABEL: Record<Channel, string> = {
  inapp: 'In app',
  browser: 'Browser',
  email: 'Email',
  whatsapp: 'WhatsApp',
};

export function NotificationSettings() {
  const toast = useToast();
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [available, setAvailable] = useState<Available | null>(null);
  const [number, setNumber] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [browserOn, setBrowserOn] = useState(false);
  const [permission, setPermission] = useState<ReturnType<typeof pushPermission>>('default');

  const load = useCallback(async () => {
    const res = await fetch('/api/notifications/prefs', { cache: 'no-store' });
    const body = (await res.json()) as { data?: { prefs: Prefs; available: Available } };
    if (body.data) {
      setPrefs(body.data.prefs);
      setAvailable(body.data.available);
      setNumber(body.data.prefs.whatsappNumber ?? '');
    }
  }, []);

  useEffect(() => {
    void load();
    setPermission(pushPermission());
    void browserAlertsOn().then(setBrowserOn);
  }, [load]);

  const toggleBrowser = async () => {
    setBusy(true);
    try {
      if (browserOn) {
        await disableBrowserAlerts();
        setBrowserOn(false);
        toast.success('Browser alerts turned off on this device');
        return;
      }
      const result = await enableBrowserAlerts();
      setPermission(pushPermission());
      if (result === 'ok') {
        setBrowserOn(true);
        toast.success('Browser alerts turned on for this device');
      } else if (result === 'failed') {
        toast.error('Couldn’t turn on browser alerts', 'Try again in a moment.');
      } else if (result === 'unconfigured') {
        toast.error('Browser alerts aren’t set up on this server');
      }
    } finally {
      setBusy(false);
    }
  };

  const sendTest = async (channel: 'browser' | 'email' | 'whatsapp') => {
    setBusy(true);
    try {
      const res = await fetch('/api/notifications/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ channel }),
      });
      const body = (await res.json()) as { data?: { sent: boolean }; error?: string };
      if (!res.ok) toast.error(body.error ?? 'Couldn’t send the test');
      else if (body.data?.sent) {
        toast.success(
          'Test sent',
          channel === 'email'
            ? 'Check your inbox in a minute.'
            : channel === 'whatsapp'
              ? 'It should arrive on WhatsApp in a moment.'
              : 'It should reach this device in a few seconds.',
        );
      } else if (channel === 'email') {
        toast.error('The test email didn’t go out', 'Check the mail server settings.');
      } else if (channel === 'whatsapp') {
        toast.error('The test message didn’t go out', 'Check the WhatsApp settings on the server.');
      } else {
        toast.error('Nothing to send to', 'Turn on browser alerts on a device first.');
      }
    } finally {
      setBusy(false);
    }
  };

  const save = async (patch: Record<string, unknown>, okMessage?: string): Promise<boolean> => {
    setBusy(true);
    try {
      const res = await fetch('/api/notifications/prefs', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const body = (await res.json()) as {
        data?: { prefs: Prefs };
        error?: string;
        details?: Record<string, string[]>;
      };
      if (!res.ok || !body.data) {
        const detail = body.details ? Object.values(body.details).flat()[0] : undefined;
        toast.error(body.error ?? 'Couldn’t save', detail);
        return false;
      }
      setPrefs(body.data.prefs);
      if (okMessage) toast.success(okMessage);
      return true;
    } finally {
      setBusy(false);
    }
  };

  if (!prefs || !available) {
    return (
      <section className="island space-y-3 p-5" aria-label="Notifications">
        <Bone className="h-5 w-40" />
        <Bone className="h-24 w-full" />
      </section>
    );
  }

  const outside = (Object.keys(available) as (keyof Available)[]).filter((k) => available[k]);
  const columns: Channel[] = ['inapp', ...(outside as Channel[])];

  // Flip the box at once; put it back if the save fails.
  const optimistic = async (apply: (p: Prefs) => Prefs, patch: Record<string, unknown>) => {
    const before = prefs;
    setPrefs(apply(before));
    const saved = await save(patch);
    if (!saved) setPrefs(before);
  };

  const toggle = (type: NoticeType, channel: Channel, value: boolean) =>
    optimistic(
      (p) => ({
        ...p,
        channels: { ...p.channels, [type]: { ...p.channels[type], [channel]: value } },
      }),
      { channels: { [type]: { [channel]: value } } },
    );

  return (
    <section className="island space-y-5 p-4 sm:p-5" aria-label="Notifications">
      <header className="flex items-start gap-3">
        <span className="icon-chip" aria-hidden="true">
          <Bell className="h-4 w-4" />
        </span>
        <div>
          <h2 className="text-base font-semibold">Notifications</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Everything lands in your inbox in GhostCart. Choose what else should reach you when
            you’re away.
          </p>
        </div>
      </header>

      {outside.length === 0 && (
        <p className="rounded-xl bg-island-muted px-4 py-3 text-sm text-muted-foreground">
          Email, browser and WhatsApp alerts aren’t set up on this server yet. Your inbox in
          GhostCart works as normal.
        </p>
      )}

      {available.browser && (
        <div className="space-y-3 rounded-xl border border-[var(--island-border)] p-4">
          <div>
            <p className="text-sm font-medium">Browser alerts</p>
            <p className="text-xs text-muted-foreground">
              A pop-up on this device when something arrives while you’re away. Only the headline is
              sent.
            </p>
          </div>
          {permission === 'unsupported' && (
            <p className="rounded-lg bg-island-muted px-3 py-2 text-xs text-muted-foreground">
              This browser can’t show alerts. On iPhone, add GhostCart to your Home Screen first,
              then open it from there.
            </p>
          )}
          {permission === 'denied' && (
            <p className="rounded-lg bg-island-muted px-3 py-2 text-xs text-muted-foreground">
              Alerts are blocked for GhostCart in this browser. Allow notifications for this site in
              your browser’s settings, then come back.
            </p>
          )}
          {permission !== 'unsupported' && permission !== 'denied' && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={browserOn ? 'btn-secondary' : 'btn-primary'}
                disabled={busy}
                onClick={() => void toggleBrowser()}
              >
                {browserOn ? 'Turn off on this device' : 'Turn on for this device'}
              </button>
              {browserOn && (
                <button
                  type="button"
                  className="btn-ghost"
                  disabled={busy}
                  onClick={() => void sendTest('browser')}
                >
                  Send a test
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {available.email && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--island-border)] p-4">
          <div>
            <p className="text-sm font-medium">Email when I’m away</p>
            <p className="text-xs text-muted-foreground">
              One email at most per hour, with a short list of what’s waiting. Never message text.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              className="btn-ghost"
              disabled={busy}
              onClick={() => void sendTest('email')}
            >
              Send a test
            </button>
            <label className="flex min-h-[44px] items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={prefs.emailEnabled}
                disabled={busy}
                onChange={(e) =>
                  void optimistic((p) => ({ ...p, emailEnabled: e.target.checked }), {
                    emailEnabled: e.target.checked,
                  })
                }
              />
              {prefs.emailEnabled ? 'On' : 'Off'}
            </label>
          </div>
        </div>
      )}

      {available.whatsapp && (
        <div className="space-y-3 rounded-xl border border-[var(--island-border)] p-4">
          <div>
            <p className="text-sm font-medium">WhatsApp alerts</p>
            <p className="text-xs text-muted-foreground">
              A short message when something important is waiting and you’re away. Off unless you
              turn it on.
            </p>
          </div>
          <label className="block text-sm">
            <span className="text-muted-foreground">Your WhatsApp number</span>
            <input
              type="tel"
              inputMode="tel"
              placeholder="+14155550123"
              value={number}
              onChange={(e) => setNumber(e.target.value)}
              disabled={prefs.whatsappEnabled}
              className="mt-1 h-11 w-full max-w-xs rounded-xl border border-[var(--island-border)] bg-island px-3"
            />
          </label>
          {!prefs.whatsappEnabled && (
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-1"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
              />
              <span>
                I agree to receive GhostCart alerts on WhatsApp. Messages may be charged to this
                workspace.
              </span>
            </label>
          )}
          {prefs.whatsappEnabled ? (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn-secondary"
                disabled={busy}
                onClick={() => void save({ whatsappEnabled: false }, 'WhatsApp alerts turned off')}
              >
                Turn off WhatsApp alerts
              </button>
              <button
                type="button"
                className="btn-ghost"
                disabled={busy}
                onClick={() => void sendTest('whatsapp')}
              >
                Send a test
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="btn-primary"
              disabled={busy || !consent || !number.trim()}
              onClick={() =>
                void save(
                  { whatsappEnabled: true, whatsappConsent: true, whatsappNumber: number.trim() },
                  'WhatsApp alerts turned on',
                )
              }
            >
              Turn on WhatsApp alerts
            </button>
          )}
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">Where each kind of notification is sent</caption>
          <thead>
            <tr className="text-left text-[11px] text-muted-foreground sm:text-xs">
              <th scope="col" className="py-2 pr-2 font-medium sm:pr-3">
                What
              </th>
              {columns.map((c) => (
                <th key={c} scope="col" className="px-1 py-2 text-center font-medium sm:px-3">
                  {COLUMN_LABEL[c]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {NOTICE_TYPES.map((type) => (
              <tr key={type}>
                <th scope="row" className="py-1 pr-2 text-left font-medium sm:pr-3">
                  {TYPE_LABEL[type]}
                </th>
                {columns.map((c) => {
                  const locked = c === 'inapp' && !canDisableInApp(type);
                  return (
                    <td key={c} className="p-0 text-center">
                      {/* The whole cell is the tap target, not just the 20px box. */}
                      <label
                        className={`flex h-11 w-full items-center justify-center ${locked ? 'cursor-not-allowed' : 'cursor-pointer'}`}
                      >
                        <input
                          type="checkbox"
                          className="h-5 w-5"
                          aria-label={`${TYPE_LABEL[type]} ${COLUMN_LABEL[c]}`}
                          checked={channelOn(prefs.channels, type, c)}
                          disabled={busy || locked}
                          onChange={(e) => void toggle(type, c, e.target.checked)}
                        />
                      </label>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
