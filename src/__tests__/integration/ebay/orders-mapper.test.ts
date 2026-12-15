import { describe, expect, it } from 'vitest';
import {
  buildPaidOrdersQuery,
  isPaidOrder,
  mapEBayOrderToRecord,
} from '@/lib/adapters/ebay/orders';

const paidOrder = {
  orderId: '12-34567-89012',
  creationDate: '2026-12-11T14:03:00.000Z',
  // Real Fulfillment API shape: fulfillment is a shipping state
  // (NOT_STARTED/IN_PROGRESS/FULFILLED); PAID is the payment status.
  orderFulfillmentStatus: 'NOT_STARTED',
  orderPaymentStatus: 'PAID',
  // Documented live shape: paid date lives in paymentSummary, not top-level.
  paymentSummary: {
    payments: [
      { paymentStatus: 'PENDING', paymentDate: '2026-12-11T14:02:00.000Z' },
      { paymentStatus: 'PAID', paymentDate: '2026-12-11T14:05:00.000Z' },
    ],
  },
  promisedDeliveryDate: '2026-12-16T23:59:59.000Z',
  totalCost: { value: '42.50', currency: 'USD' },
  lineItems: [
    {
      lineItemId: 'li-1',
      title: 'Ceramic Vase',
      sku: 'VASE-001',
      legacyItemId: '356123456789',
      quantity: 2,
      // Documented live shape: a single object, not an array.
      lineItemFulfillmentInstructions: {
        shipByDate: '2026-12-14T23:59:59.000Z',
      },
    },
  ],
};

describe('mapEBayOrderToRecord (GC-206 slice 1, #180)', () => {
  it('maps a paid order to the stored record shape', () => {
    const record = mapEBayOrderToRecord(paidOrder);

    expect(record).toEqual({
      ebayOrderId: '12-34567-89012',
      fulfillmentStatus: 'NOT_STARTED',
      paymentStatus: 'PAID',
      itemTitle: 'Ceramic Vase',
      itemSku: 'VASE-001',
      ebayListingId: '356123456789',
      lineItems: [
        { title: 'Ceramic Vase', sku: 'VASE-001', ebayListingId: '356123456789', quantity: 2 },
      ],
      quantity: 2,
      totalValue: '42.50',
      currency: 'USD',
      placedAt: '2026-12-11T14:03:00.000Z',
      // PAID paymentSummary entry (14:05), not the PENDING entry (14:02)
      // and not the creation date (14:03).
      paidAt: '2026-12-11T14:05:00.000Z',
      // Documented ship-by (lineItemFulfillmentInstructions), NOT the
      // promisedDeliveryDate delivery estimate (2026-12-16) above.
      shipByAt: '2026-12-14T23:59:59.000Z',
    });
  });

  it('leaves paidAt null when only a PENDING payment entry exists (never the creation date)', () => {
    const record = mapEBayOrderToRecord({
      orderId: '12-99999-00003',
      creationDate: '2026-12-11T14:03:00.000Z',
      orderPaymentStatus: 'PAID',
      paymentSummary: {
        payments: [{ paymentStatus: 'PENDING', paymentDate: '2026-12-11T14:02:00.000Z' }],
      },
      lineItems: [{ title: 'Mug', quantity: 1 }],
    });

    expect(record?.placedAt).toBe('2026-12-11T14:03:00.000Z');
    expect(record?.paidAt).toBeNull();
  });

  it('falls back to top-level paidTime when no paymentSummary exists', () => {
    const record = mapEBayOrderToRecord({
      orderId: '12-99999-00004',
      creationDate: '2026-12-11T14:03:00.000Z',
      paidTime: '2026-12-11T14:06:00.000Z',
      lineItems: [{ title: 'Mug', quantity: 1 }],
    });

    expect(record?.paidAt).toBe('2026-12-11T14:06:00.000Z');
  });

  it('does not treat a delivery estimate as ship-by when no shipByDate exists', () => {
    const record = mapEBayOrderToRecord({
      orderId: '12-99999-00001',
      promisedDeliveryDate: '2026-12-20T00:00:00.000Z',
      lineItems: [{ title: 'Mug', quantity: 1 }],
    });

    expect(record?.shipByAt).toBeNull();
  });

  it('finds shipByDate on a later line item when the first has none (array shape tolerated)', () => {
    const record = mapEBayOrderToRecord({
      orderId: '12-99999-00002',
      lineItems: [
        { title: 'Mug', quantity: 1 },
        {
          title: 'Plate',
          quantity: 1,
          lineItemFulfillmentInstructions: [
            { shipByDate: '2026-12-15T12:00:00.000Z' },
          ],
        },
      ],
    });

    expect(record?.shipByAt).toBe('2026-12-15T12:00:00.000Z');
    expect(record?.quantity).toBe(2);
  });

  it('falls back to pricingSummary.total when totalCost is absent', () => {
    const rest: Record<string, unknown> = { ...paidOrder };
    delete rest.totalCost;
    const record = mapEBayOrderToRecord({
      ...rest,
      pricingSummary: { total: { value: '10.00', currency: 'GBP' } },
    });

    expect(record?.totalValue).toBe('10.00');
    expect(record?.currency).toBe('GBP');
  });

  it('preserves per-line-item titles and quantities on multi-item orders', () => {
    const record = mapEBayOrderToRecord({
      ...paidOrder,
      lineItems: [
        { title: 'Mug', sku: 'MUG-1', quantity: 1 },
        { title: 'Plate', sku: 'PLATE-1', quantity: 3 },
      ],
    });

    // Compat fields stay first-item/summed, but the per-item breakdown
    // is preserved so the UI never shows "Mug, Qty 4".
    expect(record?.itemTitle).toBe('Mug');
    expect(record?.quantity).toBe(4);
    expect(record?.lineItems).toEqual([
      { title: 'Mug', sku: 'MUG-1', ebayListingId: null, quantity: 1 },
      { title: 'Plate', sku: 'PLATE-1', ebayListingId: null, quantity: 3 },
    ]);
  });

  it('returns null without an order id (no idempotency key)', () => {
    expect(mapEBayOrderToRecord({ orderPaymentStatus: 'PAID' })).toBeNull();
    expect(mapEBayOrderToRecord({ orderId: '' })).toBeNull();
  });

  it('tolerates missing optional fields', () => {
    const record = mapEBayOrderToRecord({ orderId: '01-2-3' });

    expect(record).toMatchObject({
      ebayOrderId: '01-2-3',
      itemTitle: null,
      quantity: 0,
      totalValue: null,
      shipByAt: null,
    });
  });
});

describe('buildPaidOrdersQuery (#180)', () => {
  it('filters by creation-date window only (PAID is not a fulfillment status)', () => {
    const query = new URLSearchParams(
      buildPaidOrdersQuery({
        from: new Date('2026-09-12T00:00:00.000Z'),
        to: new Date('2026-12-12T00:00:00.000Z'),
        limit: 100,
        offset: 200,
      }),
    );

    expect(query.get('filter')).toBe(
      'creationdate:[2026-09-12T00:00:00.000Z..2026-12-12T00:00:00.000Z]',
    );
    expect(query.get('filter')).not.toContain('orderfulfillmentstatus');
    expect(query.get('limit')).toBe('100');
    expect(query.get('offset')).toBe('200');
  });

  it('isPaidOrder keys on orderPaymentStatus, not fulfillment status', () => {
    expect(isPaidOrder({ orderPaymentStatus: 'PAID', orderFulfillmentStatus: 'NOT_STARTED' })).toBe(true);
    expect(isPaidOrder({ orderPaymentStatus: 'PAID', orderFulfillmentStatus: 'FULFILLED' })).toBe(true);
    expect(isPaidOrder({ orderPaymentStatus: 'PENDING', orderFulfillmentStatus: 'NOT_STARTED' })).toBe(false);
    expect(isPaidOrder({ orderFulfillmentStatus: 'PAID' })).toBe(false);
    expect(isPaidOrder({})).toBe(false);
  });
});
