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

describe('refreshAccessToken', () => {
  it('puts a time limit on the request', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ access_token: 'new', expires_in: 7200, token_type: 'User' })),
    );
    const client = new EBayClient({ appId: 'a', certId: 'c', devId: 'd', ruName: 'r', environment: 'sandbox' });
    expect((await client.refreshAccessToken('old')).accessToken).toBe('new');
    expect(spy.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
    spy.mockRestore();
  });
});
