import { describe, expect, it } from 'vitest';

import {
  cardLineItems,
  countNeedsAttention,
  formatOrderTotal,
  getOrderCardStatus,
  sortOrdersForCards,
  sumOrderTotals,
  type OrderCardOrder,
} from '@/lib/ebay/order-cards';

const NOW = new Date('2026-12-13T12:00:00.000Z');

function order(overrides: Partial<OrderCardOrder> = {}): OrderCardOrder {
  return {
    orderId: 'ORDER-1',
    fulfillmentStatus: 'NOT_STARTED',
    paymentStatus: 'PAID',
    itemTitle: 'Widget',
    itemSku: 'SKU-1',
    lineItems: [{ title: 'Widget', sku: 'SKU-1', quantity: 2 }],
    quantity: 2,
    totalValue: '25.00',
    currency: 'USD',
    placedAt: '2026-12-11T10:00:00.000Z',
    paidAt: '2026-12-11T11:00:00.000Z',
    shipByAt: '2026-12-20T12:00:00.000Z',
    ...overrides,
  };
}

describe('getOrderCardStatus', () => {
  it('labels a paid, on-track order at a glance', () => {
    const status = getOrderCardStatus(order(), NOW);
    expect(status.isPaid).toBe(true);
    expect(status.paymentLabel).toBe('Paid');
    expect(status.fulfillmentLabel).toBe('To ship');
    expect(status.urgency).toBe('on-track');
    expect(status.urgencyLabel).toBe('Ships in 7 days');
  });

  it('flags overdue ship-by for unshipped orders', () => {
    const status = getOrderCardStatus(order({ shipByAt: '2026-12-11T12:00:00.000Z' }), NOW);
    expect(status.urgency).toBe('overdue');
    expect(status.urgencyLabel).toBe('Overdue by 2 days');
    expect(status.shipByDays).toBe(-2);
  });

  it('reads a ship-by 1 hour in the past as overdue, never "Ship today" (ERR-083)', () => {
    const status = getOrderCardStatus(order({ shipByAt: '2026-12-13T11:00:00.000Z' }), NOW);
    expect(status.urgency).toBe('overdue');
    expect(status.urgencyLabel).toBe('Overdue by 1 day');
    expect(status.shipByDays).toBe(-1);
  });

  it('flags ship-by within two days as due soon, and today as ship today', () => {
    expect(getOrderCardStatus(order({ shipByAt: '2026-12-15T12:00:00.000Z' }), NOW).urgency).toBe(
      'due-soon',
    );
    const today = getOrderCardStatus(order({ shipByAt: '2026-12-13T12:00:00.000Z' }), NOW);
    expect(today.urgency).toBe('due-soon');
    expect(today.urgencyLabel).toBe('Ship today');
  });

  it('shipped wins over an overdue ship-by date (FULFILLED is never overdue)', () => {
    const status = getOrderCardStatus(
      order({ fulfillmentStatus: 'FULFILLED', shipByAt: '2026-12-01T12:00:00.000Z' }),
      NOW,
    );
    expect(status.isShipped).toBe(true);
    expect(status.urgency).toBe('shipped');
    expect(status.urgencyLabel).toBe('Shipped');
    expect(status.fulfillmentLabel).toBe('Shipped');
  });

  it('a fulfillment-only PAID value is never read as payment (PAID is a payment state)', () => {
    const status = getOrderCardStatus(
      order({ paymentStatus: null, fulfillmentStatus: 'PAID' }),
      NOW,
    );
    expect(status.isPaid).toBe(false);
    expect(status.paymentLabel).toBe('Payment unknown');
  });

  it('missing or invalid ship-by degrades to unknown, never a guessed urgency', () => {
    expect(getOrderCardStatus(order({ shipByAt: null }), NOW).urgency).toBe('unknown');
    expect(getOrderCardStatus(order({ shipByAt: 'not-a-date' }), NOW).urgency).toBe('unknown');
    expect(getOrderCardStatus(order({ shipByAt: null }), NOW).urgencyLabel).toBe('No ship-by date');
  });

  it('reads IN_PROGRESS as preparing to ship', () => {
    expect(getOrderCardStatus(order({ fulfillmentStatus: 'IN_PROGRESS' }), NOW).fulfillmentLabel).toBe(
      'Preparing to ship',
    );
  });
});

describe('formatOrderTotal / sumOrderTotals', () => {
  it('formats a readable total with its currency', () => {
    expect(formatOrderTotal('1234.5', 'USD')).toBe('$1,234.50');
    expect(formatOrderTotal(null, 'USD')).toBe('—');
    expect(formatOrderTotal('12.99', null)).toBe('12.99');
  });

  it('sums per currency and never adds different currencies together', () => {
    const summary = sumOrderTotals([
      order({ orderId: 'A', totalValue: '10.00', currency: 'USD' }),
      order({ orderId: 'B', totalValue: '5.50', currency: 'USD' }),
      order({ orderId: 'C', totalValue: '7.00', currency: 'EUR' }),
      order({ orderId: 'D', totalValue: null, currency: 'USD' }),
      order({ orderId: 'E', totalValue: 'oops', currency: 'USD' }),
    ]);
    expect(summary.counted).toBe(3);
    expect(summary.missingCurrencyCount).toBe(0);
    expect(summary.byCurrency).toEqual(['€7.00', '$15.50']);
  });

  it('does not aggregate orders with no currency code', () => {
    const summary = sumOrderTotals([
      order({ orderId: 'A', totalValue: '10.00', currency: 'USD' }),
      order({ orderId: 'B', totalValue: '99.00', currency: null }),
      order({ orderId: 'C', totalValue: '1.00', currency: '  ' }),
      order({ orderId: 'D', totalValue: '2.00', currency: '' }),
    ]);
    expect(summary.counted).toBe(1);
    expect(summary.missingCurrencyCount).toBe(3);
    expect(summary.byCurrency).toEqual(['$10.00']);
  });
});

describe('countNeedsAttention / sortOrdersForCards', () => {
  it('counts only unshipped overdue or due-soon orders', () => {
    const orders = [
      order({ orderId: 'OVERDUE', shipByAt: '2026-12-12T12:00:00.000Z' }),
      order({ orderId: 'SOON', shipByAt: '2026-12-14T12:00:00.000Z' }),
      order({ orderId: 'OK', shipByAt: '2026-12-25T12:00:00.000Z' }),
      order({
        orderId: 'SHIPPED-LATE',
        fulfillmentStatus: 'FULFILLED',
        shipByAt: '2026-12-01T12:00:00.000Z',
      }),
      order({ orderId: 'NODATE', shipByAt: null }),
    ];
    expect(countNeedsAttention(orders, NOW)).toBe(2);
  });

  it('sorts soonest ship-by first, no-date next, shipped last', () => {
    const orders = [
      order({ orderId: 'SHIPPED', fulfillmentStatus: 'FULFILLED', shipByAt: '2026-12-01T12:00:00.000Z' }),
      order({ orderId: 'LATER', shipByAt: '2026-12-20T12:00:00.000Z' }),
      order({ orderId: 'NODATE', shipByAt: null }),
      order({ orderId: 'OVERDUE', shipByAt: '2026-12-12T12:00:00.000Z' }),
      order({ orderId: 'SOON', shipByAt: '2026-12-14T12:00:00.000Z' }),
    ];
    expect(sortOrdersForCards(orders, NOW).map((o) => o.orderId)).toEqual([
      'OVERDUE',
      'SOON',
      'LATER',
      'NODATE',
      'SHIPPED',
    ]);
  });

  it('sorts same-day deadlines by actual time, not rounded days (ERR-083)', () => {
    const orders = [
      order({ orderId: 'LATER-SAME-DAY', shipByAt: '2026-12-14T11:00:00.000Z' }),
      order({ orderId: 'EARLIER-SAME-DAY', shipByAt: '2026-12-13T13:00:00.000Z' }),
      order({ orderId: 'PAST-1H', shipByAt: '2026-12-13T11:00:00.000Z' }),
    ];
    expect(sortOrdersForCards(orders, NOW).map((o) => o.orderId)).toEqual([
      'PAST-1H',
      'EARLIER-SAME-DAY',
      'LATER-SAME-DAY',
    ]);
    expect(countNeedsAttention(orders, NOW)).toBe(3);
  });
});

describe('cardLineItems', () => {
  it('shows every line item with its quantity (multi-item orders)', () => {
    expect(
      cardLineItems(
        order({
          lineItems: [
            { title: 'Alpha', sku: null, quantity: 1 },
            { title: null, sku: 'SKU-9', quantity: 3 },
          ],
        }),
      ),
    ).toEqual(['Alpha ×1', 'SKU-9 ×3']);
  });

  it('falls back to the first-item compat fields when no line items stored', () => {
    expect(cardLineItems(order({ lineItems: [] }))).toEqual(['Widget ×2']);
  });
});
