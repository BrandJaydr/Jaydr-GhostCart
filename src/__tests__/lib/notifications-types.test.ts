import { describe, expect, it } from 'vitest';
import { NOTICE_TYPES, canDisableInApp, channelOn } from '@/lib/notifications/types';

describe('canDisableInApp', () => {
  it('keeps sync and system notices on', () => {
    expect(canDisableInApp('sync')).toBe(false);
    expect(canDisableInApp('system')).toBe(false);
  });
  it('lets the other four types be turned off', () => {
    for (const t of NOTICE_TYPES.filter((t) => t !== 'sync' && t !== 'system')) {
      expect(canDisableInApp(t)).toBe(true);
    }
  });
});

describe('channelOn defaults', () => {
  it('sends orders to the browser and email, not WhatsApp', () => {
    expect(channelOn({}, 'order', 'browser')).toBe(true);
    expect(channelOn({}, 'order', 'email')).toBe(true);
    expect(channelOn({}, 'order', 'whatsapp')).toBe(false);
  });
  it('keeps system notices in the app only', () => {
    expect(channelOn({}, 'system', 'inapp')).toBe(true);
    expect(channelOn({}, 'system', 'email')).toBe(false);
    expect(channelOn({}, 'system', 'browser')).toBe(false);
  });
  it('sends price changes to email only', () => {
    expect(channelOn({}, 'price', 'browser')).toBe(false);
    expect(channelOn({}, 'price', 'email')).toBe(true);
  });
  it('makes messages and sync problems WhatsApp-eligible', () => {
    expect(channelOn({}, 'message', 'whatsapp')).toBe(true);
    expect(channelOn({}, 'sync', 'whatsapp')).toBe(true);
  });
});

describe('channelOn overrides', () => {
  it('lets an override win over the default', () => {
    expect(channelOn({ order: { email: false } }, 'order', 'email')).toBe(false);
    expect(channelOn({ price: { browser: true } }, 'price', 'browser')).toBe(true);
  });
  it('ignores an attempt to turn off in-app for sync', () => {
    expect(channelOn({ sync: { inapp: false } }, 'sync', 'inapp')).toBe(true);
  });
  it('honours turning off in-app for orders', () => {
    expect(channelOn({ order: { inapp: false } }, 'order', 'inapp')).toBe(false);
  });
});
