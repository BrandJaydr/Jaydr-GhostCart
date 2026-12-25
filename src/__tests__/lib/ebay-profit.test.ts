import { describe, expect, it } from 'vitest';
import { orderProfit, totalSales, type SaleOrder } from '@/lib/ebay/profit';

const order = (o: Partial<SaleOrder> = {}): SaleOrder => ({
  cancelled: false, itemsCents: 2499, shippingCents: 500, feeCents: 397, refundCents: 0,
  lines: [{ quantity: 1, unitCostCents: 1000 }], ...o,
});

describe('orderProfit', () => {
  it('is items + shipping − fees − supplier cost', () => {
    expect(orderProfit(order())).toMatchObject({ outcome: 'counted', revenueCents: 2999, costCents: 1000, profitCents: 1602 });
  });

  it('multiplies unit cost by quantity, across lines', () => {
    const p = orderProfit(order({ lines: [{ quantity: 2, unitCostCents: 300 }, { quantity: 1, unitCostCents: 150 }] }));
    expect(p.costCents).toBe(750);
    expect(p.profitCents).toBe(2999 - 397 - 750);
  });

  it('never treats a missing cost as zero: profit is unknown', () => {
    const p = orderProfit(order({ lines: [{ quantity: 1, unitCostCents: 1000 }, { quantity: 1, unitCostCents: null }] }));
    expect(p.costCents).toBeNull();
    expect(p.profitCents).toBeNull();
    expect(p.revenueCents).toBe(2999);
  });

  it('treats an order with no lines as unknown rather than free', () => {
    expect(orderProfit(order({ lines: [] })).profitCents).toBeNull();
  });

  it('subtracts a partial refund', () => {
    expect(orderProfit(order({ refundCents: 500 })).profitCents).toBe(2999 - 397 - 500 - 1000);
  });

  it('reports a fully refunded order as refunded, with no profit claimed', () => {
    const p = orderProfit(order({ refundCents: 2999 }));
    expect(p.outcome).toBe('refunded');
    expect(p.profitCents).toBeNull();
  });

  it('zeroes a cancelled order', () => {
    expect(orderProfit(order({ cancelled: true }))).toMatchObject({ outcome: 'cancelled', revenueCents: 0, feeCents: 0 });
  });

  it('does not count eBay-collected tax as income (it is not an input at all)', () => {
    expect(Object.keys(order())).not.toContain('taxCents');
  });
});

describe('totalSales', () => {
  const usd = (o: Partial<SaleOrder> = {}) => ({ ...order(o), currency: 'USD' });

  it('adds up revenue, fees and known profit, and counts unknowns apart', () => {
    const t = totalSales([usd(), usd(), usd({ lines: [{ quantity: 1, unitCostCents: null }] })]);
    expect(t).toMatchObject({ orders: 3, revenueCents: 2999 * 3, feeCents: 397 * 3, profitCents: 1602 * 2, unknownCostOrders: 1 });
  });

  it('leaves cancelled and fully refunded orders out of the sums but counts them', () => {
    const t = totalSales([usd(), usd({ cancelled: true }), usd({ refundCents: 2999 })]);
    expect(t).toMatchObject({ orders: 1, cancelledOrders: 1, refundedOrders: 1, profitCents: 1602 });
  });

  it('reports revenue net of partial refunds', () => {
    expect(totalSales([usd({ refundCents: 500 })]).revenueCents).toBe(2499);
  });

  it('keeps one currency in the sums and says how many orders it left out', () => {
    const t = totalSales([usd(), usd(), { ...order(), currency: 'GBP' }]);
    expect(t).toMatchObject({ currency: 'USD', orders: 2, otherCurrencyOrders: 1 });
  });

  it('is all zeros for no orders', () => {
    expect(totalSales([])).toMatchObject({ orders: 0, revenueCents: 0, profitCents: 0 });
  });
});
