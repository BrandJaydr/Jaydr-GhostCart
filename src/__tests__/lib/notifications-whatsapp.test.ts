import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

const { buildTemplatePayload, sendWhatsApp, whatsappConfigured } = await import('@/lib/notifications/channels/whatsapp');

const fetchMock = vi.fn();
const sleep = vi.fn(async () => undefined);
const reply = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue(reply(200, { messages: [{ id: 'wamid.1' }] }));
  sleep.mockClear();
  vi.stubGlobal('fetch', fetchMock);
  process.env.WHATSAPP_TOKEN = 'tok';
  process.env.WHATSAPP_PHONE_NUMBER_ID = '123456';
  process.env.WHATSAPP_TEMPLATE = 'ghostcart_alert';
  delete process.env.WHATSAPP_TEMPLATE_LANG;
  delete process.env.WHATSAPP_API_URL;
});
afterEach(() => vi.unstubAllGlobals());

describe('whatsappConfigured', () => {
  it('needs the token, the phone number id and the template name', () => {
    expect(whatsappConfigured()).toBe(true);
    for (const k of ['WHATSAPP_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_TEMPLATE']) {
      const saved = process.env[k];
      delete process.env[k];
      expect(whatsappConfigured()).toBe(false);
      process.env[k] = saved;
    }
  });
});

describe('buildTemplatePayload', () => {
  it('is the Cloud API template body, with digits-only recipient and three text parameters', () => {
    expect(buildTemplatePayload('+1 (415) 555-0123', 3, 'New eBay order', 'https://app.example/notifications')).toEqual({
      messaging_product: 'whatsapp',
      to: '14155550123',
      type: 'template',
      template: {
        name: 'ghostcart_alert',
        language: { code: 'en_US' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: '3' },
              { type: 'text', text: 'New eBay order' },
              { type: 'text', text: 'https://app.example/notifications' },
            ],
          },
        ],
      },
    });
  });

  it('uses the configured template language', () => {
    process.env.WHATSAPP_TEMPLATE_LANG = 'fr';
    const p = buildTemplatePayload('+33612345678', 1, 't', 'u') as { template: { language: { code: string } } };
    expect(p.template.language.code).toBe('fr');
  });

  it('cuts a 400-character title to 60 with an ellipsis', () => {
    const p = JSON.stringify(buildTemplatePayload('+14155550123', 1, 'x'.repeat(400), 'u'));
    const title = JSON.parse(p).template.components[0].parameters[1].text as string;
    expect(title).toHaveLength(60);
    expect(title.endsWith('…')).toBe(true);
  });

  it('flattens line breaks and runs of spaces, which WhatsApp rejects inside a template parameter', () => {
    const p = JSON.parse(JSON.stringify(buildTemplatePayload('+14155550123', 1, 'two\nlines\t and     gaps', 'u')));
    expect(p.template.components[0].parameters[1].text).toBe('two lines and gaps');
  });
});

describe('sendWhatsApp', () => {
  const send = () => sendWhatsApp('+14155550123', 2, 'Reconnect eBay', 'https://app.example/notifications', { sleep });

  it('does nothing and reports false when WhatsApp is not set up', async () => {
    delete process.env.WHATSAPP_TOKEN;
    await expect(send()).resolves.toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('posts the template to the Cloud API with a bearer token', async () => {
    await expect(send()).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://graph.facebook.com/v20.0/123456/messages');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ authorization: 'Bearer tok', 'content-type': 'application/json' });
    expect(JSON.parse(init.body)).toMatchObject({ messaging_product: 'whatsapp', to: '14155550123', type: 'template' });
  });

  it('can be pointed at another API root', async () => {
    process.env.WHATSAPP_API_URL = 'http://127.0.0.1:9999/v1';
    await send();
    expect(fetchMock.mock.calls[0][0]).toBe('http://127.0.0.1:9999/v1/123456/messages');
  });

  it('retries once after a server error, then gives up', async () => {
    fetchMock.mockResolvedValue(reply(503));
    await expect(send()).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it('succeeds when the retry does', async () => {
    fetchMock.mockResolvedValueOnce(reply(500)).mockResolvedValueOnce(reply(200));
    await expect(send()).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('retries once after a network error', async () => {
    fetchMock.mockRejectedValueOnce(new Error('ECONNRESET')).mockResolvedValueOnce(reply(200));
    await expect(send()).resolves.toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fetchMock.mockReset().mockRejectedValue(new Error('ECONNRESET'));
    await expect(send()).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does not retry a client error, and never logs the phone number', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    fetchMock.mockResolvedValue(reply(400, { error: { code: 131030, message: 'Recipient 14155550123 not in allowed list' } }));
    await expect(send()).resolves.toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).toContain('131030');
    expect(logged).not.toContain('14155550123');
    expect(logged).not.toContain('tok');
  });
});
