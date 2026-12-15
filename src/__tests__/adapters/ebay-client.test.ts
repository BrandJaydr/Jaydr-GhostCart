import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  eBayClient,
  type ListingItem,
  type OAuthToken,
} from '../../lib/adapters/ebay/ebay-client';

function jsonResponse(payload: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => payload,
    text: async () => '',
  } as Response;
}

const item: ListingItem = {
  title: 'Test item',
  description: 'Test description',
  category: '12345',
  condition: 'NEW',
  startPrice: 19.99,
  currency: 'USD',
  quantity: 1,
  pictureURLs: [],
  duration: 'Days_30',
  listingType: 'FixedPrice',
};

describe('eBayClient.addListing (GC-121-B2)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('publishes the offer at the documented offer-scoped URL', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock
      .mockResolvedValueOnce(jsonResponse({}))
      .mockResolvedValueOnce(jsonResponse({ offerId: 'offer-123' }))
      .mockResolvedValueOnce(
        jsonResponse({ itemId: 'item-456', viewItemURL: 'https://ebay.com/item' }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const client = new eBayClient({
      appId: 'dummy-app',
      certId: 'dummy-cert',
      devId: 'dummy-dev',
      ruName: 'dummy-ru-name',
      environment: 'sandbox',
    });
    const token: OAuthToken = {
      accessToken: 'dummy-access-token',
      refreshToken: 'dummy-refresh-token',
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      tokenType: 'Application Access Token',
    };
    client.setToken(token);

    const result = await client.addListing(item);

    expect(result.itemId).toBe('item-456');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const [publishUrl, init] = fetchMock.mock.calls[2];
    expect(publishUrl).toBe(
      'https://api.sandbox.ebay.com/sell/inventory/v1/offer/offer-123/publish',
    );
    expect(init?.method).toBe('POST');
    expect(init?.body).toBeUndefined();
  });

  it('uses per-tenant marketplace and policy IDs in the offer body (#164, finding 12)', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock
      .mockResolvedValueOnce(jsonResponse({}))
      .mockResolvedValueOnce(jsonResponse({ offerId: 'offer-789' }))
      .mockResolvedValueOnce(jsonResponse({ itemId: 'item-789', viewItemURL: 'https://ebay.co.uk/item' }));
    vi.stubGlobal('fetch', fetchMock);

    const client = new eBayClient({
      appId: 'dummy-app',
      certId: 'dummy-cert',
      devId: 'dummy-dev',
      ruName: 'dummy-ru-name',
      environment: 'production',
    });
    client.setToken({
      accessToken: 'dummy-access-token',
      refreshToken: 'dummy-refresh-token',
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      tokenType: 'Application Access Token',
    });

    await client.addListing(item, {
      marketplaceId: 'EBAY_GB',
      fulfillmentPolicyId: 'ful-uk',
      paymentPolicyId: 'pay-uk',
      returnPolicyId: 'ret-uk',
    });

    const [, offerInit] = fetchMock.mock.calls[1];
    const offerBody = JSON.parse(offerInit?.body as string);
    expect(offerBody.marketplaceId).toBe('EBAY_GB');
    expect(offerBody.listingPolicies).toEqual({
      fulfillmentPolicyId: 'ful-uk',
      paymentPolicyId: 'pay-uk',
      returnPolicyId: 'ret-uk',
    });
  });

  it('keeps EBAY_US / default policies when no tenant settings are supplied (#164)', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock
      .mockResolvedValueOnce(jsonResponse({}))
      .mockResolvedValueOnce(jsonResponse({ offerId: 'offer-000' }))
      .mockResolvedValueOnce(jsonResponse({ itemId: 'item-000', viewItemURL: '' }));
    vi.stubGlobal('fetch', fetchMock);

    const client = new eBayClient({
      appId: 'dummy-app',
      certId: 'dummy-cert',
      devId: 'dummy-dev',
      ruName: 'dummy-ru-name',
      environment: 'sandbox',
    });
    client.setToken({
      accessToken: 'dummy-access-token',
      refreshToken: 'dummy-refresh-token',
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      tokenType: 'Application Access Token',
    });

    await client.addListing(item, { marketplaceId: null, fulfillmentPolicyId: null });

    const [, offerInit] = fetchMock.mock.calls[1];
    const offerBody = JSON.parse(offerInit?.body as string);
    expect(offerBody.marketplaceId).toBe('EBAY_US');
    expect(offerBody.listingPolicies.fulfillmentPolicyId).toBe('default');
  });
});

describe('eBayClient.getPaidOrders (GC-206 slice 1, #180)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('GETs the Fulfillment order endpoint by creation-date window (no PAID fulfillment filter)', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ orders: [{ orderId: 'o1' }], total: 1 }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const client = new eBayClient({
      appId: 'dummy-app',
      certId: 'dummy-cert',
      devId: 'dummy-dev',
      ruName: 'dummy-ru-name',
      environment: 'production',
    });
    client.setToken({
      accessToken: 'dummy-access-token',
      refreshToken: 'dummy-refresh-token',
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      tokenType: 'Bearer',
    });

    const result = await client.getPaidOrders({
      from: new Date('2026-09-12T00:00:00.000Z'),
      to: new Date('2026-12-12T00:00:00.000Z'),
      limit: 100,
      offset: 0,
    });

    expect(result).toEqual({ orders: [{ orderId: 'o1' }], total: 1 });
    const [url, init] = fetchMock.mock.calls[0];
    const parsed = new URL(url as string);
    expect(`${parsed.origin}${parsed.pathname}`).toBe(
      'https://api.ebay.com/sell/fulfillment/v1/order',
    );
    expect(parsed.searchParams.get('filter')).toBe(
      'creationdate:[2026-09-12T00:00:00.000Z..2026-12-12T00:00:00.000Z]',
    );
    expect(parsed.searchParams.get('filter')).not.toContain('orderfulfillmentstatus');
    expect(parsed.searchParams.get('creationdate')).toBeNull();
    expect(init?.method).toBe('GET');
  });

  it('throws on a non-success Fulfillment response', async () => {
    const fetchMock = vi.fn<typeof fetch>();
    fetchMock.mockResolvedValueOnce({
      ok: false,
      status: 401,
      json: async () => ({}),
      text: async () => 'unauthorized',
    } as Response);
    vi.stubGlobal('fetch', fetchMock);

    const client = new eBayClient({
      appId: 'dummy-app',
      certId: 'dummy-cert',
      devId: 'dummy-dev',
      ruName: 'dummy-ru-name',
      environment: 'sandbox',
    });
    client.setToken({
      accessToken: 'dummy-access-token',
      refreshToken: 'dummy-refresh-token',
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      tokenType: 'Bearer',
    });

    await expect(
      client.getPaidOrders({
        from: new Date('2026-09-12T00:00:00.000Z'),
        to: new Date('2026-12-12T00:00:00.000Z'),
        limit: 10,
        offset: 0,
      }),
    ).rejects.toThrow('401');
  });
});
