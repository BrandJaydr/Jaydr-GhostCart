'use client';

import { AlertTriangle, Info, MessageSquare, RefreshCw, ShoppingBag, TrendingUp, type LucideIcon } from 'lucide-react';
import { formatRelative } from '@/lib/format';
import type { Notice, NoticeSource, NoticeType } from '@/lib/notifications/types';

export const TYPE_ICON: Record<NoticeType, LucideIcon> = {
  order: ShoppingBag,
  message: MessageSquare,
  sync: RefreshCw,
  attention: AlertTriangle,
  price: TrendingUp,
  system: Info,
};

export const TYPE_LABEL: Record<NoticeType, string> = {
  order: 'Orders',
  message: 'Messages',
  sync: 'eBay sync',
  attention: 'Needs attention',
  price: 'Prices',
  system: 'GhostCart',
};

export const SOURCE_LABEL: Record<NoticeSource, string> = {
  ebay: 'eBay',
  aliexpress: 'AliExpress',
  whatsapp: 'WhatsApp',
  ghostcart: 'GhostCart',
};

/** One notice in the bell panel: icon, title, one line of detail, time, unread dot. */
export function NoticeRow({ notice, onOpen }: { notice: Notice; onOpen: (n: Notice) => void }) {
  const Icon = TYPE_ICON[notice.type];
  const unread = notice.readAt === null;
  return (
    <button
      type="button"
      onClick={() => onOpen(notice)}
      className="flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-island-muted"
    >
      <span className="icon-chip mt-0.5" aria-hidden="true">
        <Icon className="h-4 w-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-sm ${unread ? 'font-semibold' : 'font-medium text-muted-foreground'}`}>
          {notice.title}
        </span>
        {notice.body && <span className="block truncate text-xs text-muted-foreground">{notice.body}</span>}
        <span className="block text-xs text-muted-foreground">
          {SOURCE_LABEL[notice.source]} · {formatRelative(notice.updatedAt)}
        </span>
      </span>
      {unread && <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-[var(--accent)]" aria-label="Unread" />}
    </button>
  );
}
