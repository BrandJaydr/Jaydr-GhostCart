'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ExternalLink } from 'lucide-react';
import { useToast } from '@/components/layout/ToastProvider';
import { useNotifications } from '@/components/notifications/NotificationsProvider';
import { SOURCE_LABEL, TYPE_ICON, TYPE_LABEL } from '@/components/notifications/NoticeRow';
import { formatRelative } from '@/lib/format';
import { NOTICE_TYPES, type Notice, type NoticeType } from '@/lib/notifications/types';

const PAGE = 20;

export function NoticeList() {
  const { markRead, dismiss, undismiss, unread } = useNotifications();
  const toast = useToast();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [type, setType] = useState<NoticeType | ''>('');
  const [showDismissed, setShowDismissed] = useState(false);
  const [items, setItems] = useState<Notice[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);

  const query = useCallback(
    (before?: string) => {
      const p = new URLSearchParams({ filter, limit: String(PAGE) });
      if (type) p.set('type', type);
      if (showDismissed) p.set('dismissed', '1');
      if (before) p.set('before', before);
      return `/api/notifications?${p.toString()}`;
    },
    [filter, type, showDismissed],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(query(), { cache: 'no-store' });
      const body = (await res.json()) as { data?: { items: Notice[] } };
      setItems(body.data?.items ?? []);
      setMore((body.data?.items.length ?? 0) === PAGE);
    } finally {
      setLoading(false);
    }
  }, [query]);

  // Reload when the filters change, and when the bell's own check sees a different unread count.
  useEffect(() => {
    void load();
  }, [load, unread]);

  const loadMore = async () => {
    const last = items[items.length - 1];
    if (!last) return;
    const res = await fetch(query(last.updatedAt), { cache: 'no-store' });
    const body = (await res.json()) as { data?: { items: Notice[] } };
    const next = body.data?.items ?? [];
    setItems((prev) => [...prev, ...next]);
    setMore(next.length === PAGE);
  };

  const onDismiss = async (n: Notice) => {
    await dismiss(n.id);
    await load();
    toast.addToast({
      type: 'info',
      title: 'Notification dismissed',
      duration: 8000,
      actions: [
        {
          label: 'Undo',
          onClick: () => {
            void undismiss(n.id).then(load);
          },
        },
      ],
    });
  };

  const onOpen = (n: Notice) => {
    if (n.readAt === null) void markRead([n.id]).then(load);
  };

  const tab = (value: 'all' | 'unread', label: string) => (
    <button
      type="button"
      onClick={() => setFilter(value)}
      aria-pressed={filter === value}
      className={`rounded-full px-4 py-2 text-sm font-medium transition-colors ${
        filter === value ? 'bg-[var(--accent-soft)] text-foreground' : 'text-muted-foreground hover:bg-island-muted'
      }`}
    >
      {label}
    </button>
  );

  return (
    <div className="space-y-3">
      <div className="island flex flex-wrap items-center gap-2 p-3">
        <div className="flex gap-1" role="group" aria-label="Show">
          {tab('all', 'All')}
          {tab('unread', 'Unread')}
        </div>
        <label className="ml-auto flex items-center gap-2 text-sm">
          <span className="sr-only sm:not-sr-only text-muted-foreground">Type</span>
          <select
            value={type}
            onChange={(e) => setType(e.target.value as NoticeType | '')}
            className="h-10 rounded-xl border border-[var(--island-border)] bg-island px-3 text-sm"
            aria-label="Filter by type"
          >
            <option value="">All types</option>
            {NOTICE_TYPES.map((t) => (
              <option key={t} value={t}>
                {TYPE_LABEL[t]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex min-h-[40px] items-center gap-2 text-sm text-muted-foreground">
          <input type="checkbox" checked={showDismissed} onChange={(e) => setShowDismissed(e.target.checked)} />
          Show dismissed
        </label>
        <button
          type="button"
          className="btn-secondary"
          disabled={unread === 0}
          onClick={() => void markRead('all').then(load)}
        >
          Mark all read
        </button>
      </div>

      <div className="island divide-y divide-border p-2" aria-busy={loading}>
        {!loading && items.length === 0 && (
          <p className="px-3 py-10 text-center text-sm text-muted-foreground">You’re all caught up.</p>
        )}
        {items.map((n) => {
          const Icon = TYPE_ICON[n.type];
          const isUnread = n.readAt === null;
          const external = n.link !== null && !n.link.startsWith('/');
          return (
            <article
              key={n.id}
              className={`flex flex-wrap items-start gap-3 px-3 py-3 ${n.dismissedAt ? 'opacity-60' : ''}`}
            >
              <span className="icon-chip mt-0.5" aria-hidden="true">
                <Icon className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <p className={`text-sm ${isUnread ? 'font-semibold' : 'font-medium text-muted-foreground'}`}>
                  {isUnread && <span className="mr-2 inline-block h-2 w-2 rounded-full bg-[var(--accent)]" aria-label="Unread" />}
                  {n.title}
                </p>
                {n.body && <p className="mt-0.5 text-sm text-muted-foreground">{n.body}</p>}
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {SOURCE_LABEL[n.source]} · {TYPE_LABEL[n.type]} · {formatRelative(n.updatedAt)}
                  {n.dismissedAt ? ' · dismissed' : ''}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {n.link &&
                  (external ? (
                    <a
                      href={n.link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn-secondary"
                      onClick={() => onOpen(n)}
                    >
                      Open <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  ) : (
                    <Link href={n.link} className="btn-secondary" onClick={() => onOpen(n)}>
                      Open
                    </Link>
                  ))}
                {n.dismissedAt ? (
                  <button type="button" className="btn-ghost" onClick={() => void undismiss(n.id).then(load)}>
                    Restore
                  </button>
                ) : (
                  <button type="button" className="btn-ghost" onClick={() => void onDismiss(n)}>
                    Dismiss
                  </button>
                )}
              </div>
            </article>
          );
        })}
        {more && (
          <div className="p-3 text-center">
            <button type="button" className="btn-secondary" onClick={() => void loadMore()}>
              Load more
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
