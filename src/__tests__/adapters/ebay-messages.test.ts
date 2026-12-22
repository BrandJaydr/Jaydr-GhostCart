import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { EbayTradingError } from '@/lib/adapters/ebay/trading';
import { buildGetMyMessagesRequest, fetchMessageHeaders, parseGetMyMessages } from '@/lib/adapters/ebay/messages';

const fx = (name: string) => readFileSync(path.join(__dirname, '../fixtures/ebay', name), 'utf8');

describe('buildGetMyMessagesRequest', () => {
  it('asks for headers only, from the inbox, since a time', () => {
    const xml = buildGetMyMessagesRequest('2026-12-14T09:00:00.000Z');
    expect(xml).toContain('<GetMyMessagesRequest xmlns="urn:ebay:apis:eBLBaseComponents">');
    expect(xml).toContain('<DetailLevel>ReturnHeaders</DetailLevel>');
    expect(xml).toContain('<FolderID>0</FolderID>');
    expect(xml).toContain('<StartTime>2026-12-14T09:00:00.000Z</StartTime>');
  });

  it('refuses a start time that is not a date, so nothing odd is placed in the XML', () => {
    expect(() => buildGetMyMessagesRequest('</StartTime><Evil/>')).toThrow(/start time/i);
  });
});

describe('parseGetMyMessages', () => {
  const headers = parseGetMyMessages(fx('get-my-messages.xml'));

  it('returns one header per buyer message: id, item, time, read flag', () => {
    expect(headers).toEqual([
      { messageId: '900000000001', itemId: '110000000001', receivedAt: '2026-12-21T08:30:00.000Z', read: false },
      { messageId: '900000000002', itemId: '110000000002', receivedAt: '2026-12-20T17:00:00.000Z', read: true },
      { messageId: '900000000003', itemId: null, receivedAt: '2026-12-21T07:45:00.000Z', read: false },
    ]);
  });

  it("leaves out eBay's own notices (sender eBay), which are not buyer messages", () => {
    expect(headers.map((h) => h.messageId)).not.toContain('900000000004');
  });

  it('never returns a sender or a subject, in any form', () => {
    const everything = JSON.stringify(headers);
    expect(everything).not.toMatch(/secret|buyer|subject|parcel|canada/i);
    for (const h of headers) expect(Object.keys(h).sort()).toEqual(['itemId', 'messageId', 'read', 'receivedAt']);
  });

  it('reads a response with no messages as an empty list', () => {
    const xml = '<GetMyMessagesResponse xmlns="urn:ebay:apis:eBLBaseComponents"><Ack>Success</Ack></GetMyMessagesResponse>';
    expect(parseGetMyMessages(xml)).toEqual([]);
  });

  it('skips a message with no id rather than inventing one', () => {
    const xml =
      '<GetMyMessagesResponse xmlns="urn:ebay:apis:eBLBaseComponents"><Ack>Success</Ack><Messages><Message><Read>false</Read></Message></Messages></GetMyMessagesResponse>';
    expect(parseGetMyMessages(xml)).toEqual([]);
  });

  it('treats a missing Read flag as unread and a missing date as unknown', () => {
    const xml =
      '<GetMyMessagesResponse xmlns="urn:ebay:apis:eBLBaseComponents"><Ack>Success</Ack><Messages><Message><MessageID>7</MessageID></Message></Messages></GetMyMessagesResponse>';
    expect(parseGetMyMessages(xml)).toEqual([{ messageId: '7', itemId: null, receivedAt: null, read: false }]);
  });

  it('throws EbayTradingError on a Failure ack, flagging a rejected token', () => {
    const failing = fx('failure-auth.xml').replace(/GetMyeBaySellingResponse/g, 'GetMyMessagesResponse');
    try {
      parseGetMyMessages(failing);
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(EbayTradingError);
      expect((err as EbayTradingError).needsReconnect).toBe(true);
      expect((err as EbayTradingError).code).toBe('931');
    }
  });

  it('throws a retryable EbayTradingError on a response it cannot read', () => {
    expect(() => parseGetMyMessages('<not-closed')).toThrow(EbayTradingError);
  });
});

describe('fetchMessageHeaders', () => {
  const opts = { accessToken: 'TOK', environment: 'sandbox' as const, since: '2026-12-14T09:00:00.000Z' };
  const ok = () => new Response(fx('get-my-messages.xml'), { status: 200 });

  it('posts the request with the call name and the user token', async () => {
    const fetchImpl = vi.fn(async () => ok());
    const out = await fetchMessageHeaders({ ...opts, fetchImpl: fetchImpl as never });
    expect(out).toHaveLength(3);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.sandbox.ebay.com/ws/api.dll');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({
      'X-EBAY-API-CALL-NAME': 'GetMyMessages',
      'X-EBAY-API-IAF-TOKEN': 'TOK',
      'X-EBAY-API-COMPATIBILITY-LEVEL': '1193',
    });
    expect(String(init.body)).toContain('<StartTime>2026-12-14T09:00:00.000Z</StartTime>');
  });

  it('turns an HTTP 401 into a reconnect error', async () => {
    const fetchImpl = vi.fn(async () => new Response('', { status: 401 }));
    await expect(fetchMessageHeaders({ ...opts, fetchImpl: fetchImpl as never })).rejects.toMatchObject({ needsReconnect: true });
  });

  it('retries once on a 503, then succeeds', async () => {
    const sleep = vi.fn(async () => undefined);
    const fetchImpl = vi.fn().mockResolvedValueOnce(new Response('', { status: 503 })).mockResolvedValueOnce(ok());
    await expect(fetchMessageHeaders({ ...opts, fetchImpl: fetchImpl as never, sleep })).resolves.toHaveLength(3);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it('gives up with a retryable error after a second 503', async () => {
    const fetchImpl = vi.fn(async () => new Response('', { status: 503 }));
    await expect(fetchMessageHeaders({ ...opts, fetchImpl: fetchImpl as never, sleep: async () => undefined })).rejects.toMatchObject({
      retryable: true,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});
