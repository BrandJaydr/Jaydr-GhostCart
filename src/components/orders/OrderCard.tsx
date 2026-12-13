import { Card, CardBody, CardFooter, CardHeader, Chip } from '@heroui/react';

import {
  cardLineItems,
  formatOrderTotal,
  getOrderCardStatus,
  type OrderCardOrder,
  type ShipByUrgency,
} from '@/lib/ebay/order-cards';

const URGENCY_CHIP_COLOR: Record<ShipByUrgency, 'danger' | 'warning' | 'primary' | 'default'> = {
  shipped: 'primary',
  overdue: 'danger',
  'due-soon': 'warning',
  'on-track': 'default',
  unknown: 'default',
};

const URGENCY_ACCENT: Record<ShipByUrgency, string> = {
  shipped: 'border-l-primary-500',
  overdue: 'border-l-red-500',
  'due-soon': 'border-l-amber-500',
  'on-track': 'border-l-neutral-300',
  unknown: 'border-l-neutral-300',
};

function formatDate(value: string | null): string {
  if (!value) {
    return '—';
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString();
}

export interface OrderCardProps {
  order: OrderCardOrder;
  /** Injectable for tests/story rendering; defaults to render time. */
  now?: Date;
}

/**
 * One graphical eBay paid-order card (GC-206 slice 1, #180).
 * Status at a glance: payment chip, fulfillment label, and a ship-by
 * urgency chip with a coloured left edge, plus a big readable total —
 * no raw records to open. Mobile-first: full width, stacks in a grid.
 */
export function OrderCard({ order, now = new Date() }: OrderCardProps) {
  const status = getOrderCardStatus(order, now);
  const items = cardLineItems(order);

  return (
    <Card
      as="article"
      aria-label={`eBay order ${order.orderId}: ${status.urgencyLabel}`}
      className={`w-full border-l-4 ${URGENCY_ACCENT[status.urgency]}`}
      shadow="sm"
    >
      <CardHeader className="flex-col items-start gap-2 px-4 pt-4">
        <p className="font-mono text-xs text-muted-foreground">Order {order.orderId}</p>
        <div className="flex flex-wrap items-center gap-2">
          <Chip color={status.isPaid ? 'success' : 'default'} variant="flat" size="sm">
            {status.paymentLabel}
          </Chip>
          <Chip color={URGENCY_CHIP_COLOR[status.urgency]} variant="flat" size="sm">
            {status.urgencyLabel}
          </Chip>
          {status.fulfillmentLabel !== status.urgencyLabel ? (
            <span className="text-xs text-muted-foreground">{status.fulfillmentLabel}</span>
          ) : null}
        </div>
      </CardHeader>

      <CardBody className="gap-1 px-4 py-2">
        {items.length > 0 ? (
          <ul className="list-none space-y-1 p-0">
            {items.map((label, index) => (
              <li key={`${label}-${index}`} className="text-sm font-medium">
                {label}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Item details unavailable</p>
        )}
      </CardBody>

      <CardFooter className="flex-col items-start gap-2 px-4 pb-4">
        <p className="text-xl font-semibold" aria-label="Order total">
          {formatOrderTotal(order.totalValue, order.currency)}
        </p>
        <dl className="grid w-full grid-cols-2 gap-2 text-xs">
          <div>
            <dt className="text-muted-foreground">Paid</dt>
            {/* Paid date only — never fall back to placedAt, which is the order-creation date, not the payment date. */}
            <dd className="text-sm">
              {order.paidAt ? <time dateTime={order.paidAt}>{formatDate(order.paidAt)}</time> : '—'}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground">Ship by</dt>
            <dd className="text-sm">
              {order.shipByAt ? (
                <time dateTime={order.shipByAt}>{formatDate(order.shipByAt)}</time>
              ) : (
                '—'
              )}
            </dd>
          </div>
        </dl>
      </CardFooter>
    </Card>
  );
}
