import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { OrderCard } from '@/components/orders/OrderCard';
import type { OrderCardOrder } from '@/lib/ebay/order-cards';

const NOW = new Date('2026-12-13T12:00:00.000Z');

const BASE: OrderCardOrder = {
  orderId: 'ORDER-9',
  fulfillmentStatus: 'NOT_STARTED',
  paymentStatus: 'PAID',
  itemTitle: 'Widget',
  itemSku: 'SKU-1',
  lineItems: [
    { title: 'Widget', sku: 'SKU-1', quantity: 2 },
    { title: 'Gadget', sku: 'SKU-2', quantity: 1 },
  ],
  quantity: 3,
  totalValue: '25.00',
  currency: 'USD',
  placedAt: '2026-12-11T10:00:00.000Z',
  paidAt: '2026-12-11T11:00:00.000Z',
  shipByAt: '2026-12-12T12:00:00.000Z',
};

describe('OrderCard', () => {
  it('shows paid, overdue, every line item, and a big readable total at a glance', () => {
    render(<OrderCard order={BASE} now={NOW} />);

    expect(screen.getByText(/ORDER-9/)).toBeInTheDocument();
    // Payment chip plus the "Paid" footer label both read "Paid".
    expect(screen.getAllByText('Paid').length).toBeGreaterThan(0);
    expect(screen.getByText('Overdue by 1 day')).toBeInTheDocument();
    expect(screen.getByText('Widget ×2')).toBeInTheDocument();
    expect(screen.getByText('Gadget ×1')).toBeInTheDocument();
    expect(screen.getByLabelText('Order total')).toHaveTextContent('$25.00');
  });

  it('never shows the placed date in the Paid slot when paidAt is missing', () => {
    render(<OrderCard order={{ ...BASE, paidAt: null }} now={NOW} />);

    // The paid date cell renders the dash placeholder, not the placed date
    // (2026-12-11 localised) — the ship-by slot is 2026-12-12, so 12/11 must
    // not appear anywhere on the card.
    expect(screen.queryByText('12/11/2026')).not.toBeInTheDocument();
  });

  it('announces shipped instead of overdue for a fulfilled order', () => {
    render(<OrderCard order={{ ...BASE, fulfillmentStatus: 'FULFILLED' }} now={NOW} />);

    expect(screen.getByText('Shipped')).toBeInTheDocument();
    expect(screen.queryByText(/Overdue/)).not.toBeInTheDocument();
  });
});
