/**
 * Shared types and defaults for the notification center
 * (Docs/superpowers/specs/2026-12-21-notification-center-design.md).
 */

export type NoticeType = 'order' | 'message' | 'sync' | 'attention' | 'price' | 'system';
export type NoticeSeverity = 'info' | 'important';
export type NoticeSource = 'ebay' | 'aliexpress' | 'whatsapp' | 'ghostcart';
export type Channel = 'inapp' | 'browser' | 'email' | 'whatsapp';
export type PromptState = 'unasked' | 'snoozed' | 'declined' | 'done';

export const NOTICE_TYPES: NoticeType[] = ['order', 'message', 'sync', 'attention', 'price', 'system'];

export type ChannelMatrix = Partial<Record<NoticeType, Partial<Record<Channel, boolean>>>>;

const row = (browser: boolean, email: boolean, whatsapp: boolean): Record<Channel, boolean> => ({
  inapp: true,
  browser,
  email,
  whatsapp,
});

/** Per-type defaults. Global email/WhatsApp switches (default off) sit on top of these. */
export const DEFAULT_CHANNELS: Record<NoticeType, Record<Channel, boolean>> = {
  order: row(true, true, false),
  message: row(true, true, true),
  sync: row(true, true, true),
  attention: row(false, true, false),
  price: row(false, true, false),
  system: row(false, false, false),
};

/** Account problems and GhostCart's own messages can't be hidden from the inbox. */
export function canDisableInApp(type: NoticeType): boolean {
  return type !== 'sync' && type !== 'system';
}

/** Whether `channel` is on for `type`: an override wins, otherwise the default. */
export function channelOn(matrix: ChannelMatrix, type: NoticeType, channel: Channel): boolean {
  if (channel === 'inapp' && !canDisableInApp(type)) return true;
  const override = matrix[type]?.[channel];
  return typeof override === 'boolean' ? override : DEFAULT_CHANNELS[type][channel];
}

export interface Notice {
  id: string;
  type: NoticeType;
  severity: NoticeSeverity;
  source: NoticeSource;
  title: string;
  body: string | null;
  link: string | null;
  groupKey: string | null;
  groupCount: number;
  createdAt: string;
  updatedAt: string;
  readAt: string | null;
  dismissedAt: string | null;
}
