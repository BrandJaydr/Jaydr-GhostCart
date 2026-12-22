'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Bell } from 'lucide-react';
import { badgeText } from '@/lib/notifications/rules';
import type { Notice } from '@/lib/notifications/types';
import { useNotifications } from './NotificationsProvider';
import { NoticeRow } from './NoticeRow';

const PANEL_SIZE = 8;

/** Top-bar bell: unread badge and a panel of the newest notices. */
export function NotificationBell() {
  const { items, unread, markRead } = useNotifications();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const open1 = (n: Notice) => {
    if (n.readAt === null) void markRead([n.id]);
    setOpen(false);
    if (n.link?.startsWith('/')) router.push(n.link);
    else if (n.link) window.open(n.link, '_blank', 'noopener,noreferrer');
  };

  const badge = badgeText(unread);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        className="relative inline-flex h-11 w-11 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-island-muted hover:text-foreground"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
        onClick={() => setOpen((v) => !v)}
      >
        <Bell className="h-5 w-5" aria-hidden="true" />
        {badge && (
          <span
            data-testid="notification-badge"
            className="absolute right-1 top-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-red-600 px-1 text-[11px] font-semibold leading-none text-white"
          >
            {badge}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          className="island fixed left-3 right-3 top-[5.25rem] z-50 p-2 sm:absolute sm:left-auto sm:right-0 sm:top-12 sm:w-96"
        >
          <div className="max-h-[60vh] overflow-y-auto">
            {items.length === 0 ? (
              <p className="px-3 py-6 text-center text-sm text-muted-foreground">You’re all caught up.</p>
            ) : (
              items.slice(0, PANEL_SIZE).map((n) => <NoticeRow key={n.id} notice={n} onOpen={open1} />)
            )}
          </div>
          <div className="mt-1 flex items-center justify-between gap-2 border-t border-border px-1 pt-2">
            <button
              type="button"
              className="btn-ghost !min-h-[36px] px-3 text-xs"
              disabled={unread === 0}
              onClick={() => void markRead('all')}
            >
              Mark all read
            </button>
            <Link href="/notifications" className="btn-ghost !min-h-[36px] px-3 text-xs" onClick={() => setOpen(false)}>
              See all
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
