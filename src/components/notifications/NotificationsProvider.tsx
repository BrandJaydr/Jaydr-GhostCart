'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/layout/ToastProvider';
import { arrivalToast, latestMark, newArrivals } from '@/lib/notifications/poll';
import { browserSupportsPush, enableBrowserAlerts, pushPermission } from '@/lib/notifications/push-client';
import { shouldShowPrompt, type Prefs } from '@/lib/notifications/prompt';
import type { Notice } from '@/lib/notifications/types';

/** How often the open, visible tab checks for new notices. */
export const POLL_MS = 30_000;

interface NotificationsContextType {
  /** The newest notices (not dismissed), as of the last check. */
  items: Notice[];
  unread: number;
  refresh: () => Promise<void>;
  markRead: (ids: string[] | 'all') => Promise<void>;
  dismiss: (id: string) => Promise<void>;
  undismiss: (id: string) => Promise<void>;
}

interface PrefsInfo {
  prefs: Prefs;
  available: { browser: boolean; email: boolean; whatsapp: boolean };
}

const PROMPT_SESSION_KEY = 'gc-notify-prompt-shown';

function promptShownThisSession(): boolean {
  try {
    return sessionStorage.getItem(PROMPT_SESSION_KEY) === '1';
  } catch {
    return false;
  }
}

function markPromptShown(): void {
  try {
    sessionStorage.setItem(PROMPT_SESSION_KEY, '1');
  } catch {
    // Storage blocked: the prompt may show once more on the next page load, which is harmless.
  }
}

const NotificationsContext = createContext<NotificationsContextType | undefined>(undefined);

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const toast = useToast();
  const router = useRouter();
  const [items, setItems] = useState<Notice[]>([]);
  const [unread, setUnread] = useState(0);
  const seenMark = useRef<string | null>(null);
  const firstPoll = useRef(true);
  // The poll closure outlives renders; keep the latest toast/router reachable.
  const prefsInfo = useRef<PrefsInfo | null>(null);
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const routerRef = useRef(router);
  routerRef.current = router;

  const savePromptChoice = useCallback((patch: Record<string, unknown>) => {
    void fetch('/api/notifications/prefs', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    })
      .then(async (res) => {
        const body = (await res.json()) as { data?: { prefs: Prefs } };
        if (res.ok && body.data && prefsInfo.current) prefsInfo.current.prefs = body.data.prefs;
      })
      .catch(() => undefined);
  }, []);

  /** After a notice arrives: once per session, offer to reach the user outside GhostCart. */
  const maybePrompt = useCallback(() => {
    const info = prefsInfo.current;
    if (!info) return;
    const available = {
      browser: info.available.browser && browserSupportsPush() && pushPermission() !== 'denied',
      email: info.available.email,
    };
    if (!shouldShowPrompt(info.prefs, new Date(), promptShownThisSession(), available)) return;
    markPromptShown();
    const actions: { label: string; onClick: () => void }[] = [];
    if (available.browser) {
      actions.push({
        label: 'Browser alerts',
        // The permission question must be asked from this click.
        onClick: () => {
          void enableBrowserAlerts().then((result) =>
            savePromptChoice({ promptAction: result === 'ok' ? 'accepted' : 'notnow' }),
          );
        },
      });
    }
    if (available.email) {
      actions.push({
        label: 'Email me when I’m away',
        onClick: () => savePromptChoice({ emailEnabled: true, promptAction: 'accepted' }),
      });
    }
    actions.push({ label: 'Not now', onClick: () => savePromptChoice({ promptAction: 'notnow' }) });
    toastRef.current.addToast({
      type: 'info',
      title: 'Get these outside GhostCart too?',
      description: 'We can reach you when something’s waiting and you’re not here. You can change this in Settings.',
      duration: 60_000,
      actions,
      onClose: () => savePromptChoice({ promptAction: 'notnow' }),
    });
  }, [savePromptChoice]);

  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/notifications?limit=20&visible=1', { cache: 'no-store' });
      if (!res.ok) return;
      const body = (await res.json()) as { data?: { items: Notice[]; unread: number } };
      if (!body.data) return;
      const { items: next, unread: count } = body.data;

      if (firstPoll.current) {
        // Only set the starting point: never toast what was already there.
        firstPoll.current = false;
        seenMark.current = latestMark(next) ?? new Date(0).toISOString();
      } else {
        const arrivals = newArrivals(next, seenMark.current);
        const mark = latestMark(next);
        if (mark && (seenMark.current === null || mark > seenMark.current)) seenMark.current = mark;
        if (arrivals.length > 0) {
          const t = arrivalToast(arrivals);
          toastRef.current.addToast({
            type: 'info',
            title: t.title,
            description: t.description,
            duration: 8000,
            actions: [
              {
                label: 'View',
                onClick: () => {
                  if (t.link && t.link.startsWith('/')) routerRef.current.push(t.link);
                  else if (t.link) window.open(t.link, '_blank', 'noopener,noreferrer');
                  else routerRef.current.push('/notifications');
                },
              },
            ],
          });
          maybePrompt();
        }
      }
      setItems(next);
      setUnread(count);
    } catch {
      // Offline or the server is restarting: the next check will try again.
    }
  }, [maybePrompt]);

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/notifications/prefs', { cache: 'no-store' })
      .then(async (res) => {
        const body = (await res.json()) as { data?: PrefsInfo };
        if (!cancelled && res.ok && body.data) prefsInfo.current = body.data;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const check = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    check();
    const timer = setInterval(check, POLL_MS);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [refresh]);

  const markRead = useCallback(async (ids: string[] | 'all') => {
    const now = new Date().toISOString();
    setItems((prev) => prev.map((i) => (ids === 'all' || ids.includes(i.id) ? { ...i, readAt: i.readAt ?? now } : i)));
    setUnread((prev) => (ids === 'all' ? 0 : Math.max(0, prev - ids.length)));
    try {
      await fetch('/api/notifications/read', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(ids === 'all' ? { all: true } : { ids }),
      });
    } finally {
      void refresh();
    }
  }, [refresh]);

  const setDismissed = useCallback(
    async (id: string, dismissed: boolean) => {
      try {
        await fetch(`/api/notifications/${id}`, {
          method: 'PATCH',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ dismissed }),
        });
      } finally {
        void refresh();
      }
    },
    [refresh],
  );

  const value = useMemo<NotificationsContextType>(
    () => ({
      items,
      unread,
      refresh,
      markRead,
      dismiss: (id) => setDismissed(id, true),
      undismiss: (id) => setDismissed(id, false),
    }),
    [items, unread, refresh, markRead, setDismissed],
  );

  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}

export function useNotifications() {
  const ctx = useContext(NotificationsContext);
  if (ctx === undefined) throw new Error('useNotifications must be used within a NotificationsProvider');
  return ctx;
}
