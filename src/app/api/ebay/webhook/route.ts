import type { NextRequest } from 'next/server';
import type { PoolClient } from 'pg';
import { apiSuccess, apiError } from '@/lib/api/response';
import { verifyWebhookSignature, storeWebhookEvent, markWebhookEventProcessed } from '@/lib/adapters/ebay/webhook-handler';
import { withTenant } from '@/lib/db/index';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /api/ebay/webhook?tenantId=<tenant-uuid>
 * Handle eBay webhook events
 *
 * Verifies the webhook signature, then scopes every database write to the
 * tenant encoded in the per-tenant webhook URL (stored in
 * marketplace_connections.webhook_url). Webhooks have no browser session, so
 * the tenant comes from the configured callback URL, never from a hardcoded
 * dev constant or an untrusted payload field.
 */
export async function POST(req: NextRequest) {
  // Get webhook signature from header
  const signature = req.headers.get('x-ebay-signature');
  if (!signature) {
    return apiError('Missing signature header', null, 401);
  }

  // Webhook callbacks have no session; the tenant is encoded in the callback URL.
  const tenantId = new URL(req.url).searchParams.get('tenantId');
  if (!tenantId || !UUID_PATTERN.test(tenantId)) {
    return apiError('Missing or invalid tenant context', null, 400);
  }

  // Get raw body for signature verification
  const body = await req.text();

  // Get webhook secret from environment
  const webhookSecret = process.env.EBAY_WEBHOOK_SECRET;
  if (!webhookSecret) {
    return apiError('Webhook secret not configured', null, 500);
  }

  // Verify signature before trusting any part of the request
  const verification = verifyWebhookSignature(body, signature, webhookSecret);
  if (!verification.valid) {
    console.error('[api/ebay/webhook] Signature verification failed:', verification.reason);
    return apiError('Invalid signature', { reason: verification.reason }, 401);
  }

  // Parse payload
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    return apiError('Invalid JSON payload', null, 400);
  }

  // Extract event details
  const payloadObj = (payload && typeof payload === 'object') ? (payload as Record<string, unknown>) : {};
  const eventType = (typeof payloadObj.eventType === 'string') ? payloadObj.eventType : 'unknown';
  const eventId = (typeof payloadObj.eventId === 'string') ? payloadObj.eventId : '';
  const timestamp = Date.now();

  try {
    return await withTenant(tenantId, async (client) => {
      // Store webhook event
      const { duplicate } = await storeWebhookEvent(
        tenantId,
        'ebay',
        {
          eventType,
          eventId,
          payload,
          timestamp,
          signature,
        },
        client,
      );

      if (duplicate) {
        // Duplicate event - acknowledge but don't process
        return apiSuccess({ message: 'Duplicate event acknowledged', eventId });
      }

      // Process the event based on type
      // This is a simplified implementation - in production, dispatch to appropriate handlers
      switch (eventType) {
        case 'ITEM_CREATED':
        case 'ITEM_UPDATED':
        case 'ITEM_SOLD':
          // Update listing status in database
          await processListingEvent(tenantId, eventId, payload, client);
          break;
        case 'ORDER_CREATED':
        case 'ORDER_UPDATED':
          // Process order event
          await processOrderEvent(tenantId, eventId, payload);
          break;
        default:
          // eslint-disable-next-line no-console
          console.log(`[api/ebay/webhook] Unknown event type: ${eventType}`);
      }

      // Mark event as processed, scoped to the same tenant
      await markWebhookEventProcessed(eventId, tenantId, client);

      return apiSuccess({ message: 'Webhook processed', eventId, eventType });
    });
  } catch (err) {
    console.error('[api/ebay/webhook] Processing error:', err);
    return apiError('Failed to process webhook', null, 500);
  }
}

/**
 * Process listing-related webhook events
 */
async function processListingEvent(
  tenantId: string,
  _eventId: string,
  payload: unknown,
  client: Pick<PoolClient, 'query'>,
): Promise<void> {
  // Extract listing ID from payload
  const payloadObj = (payload && typeof payload === 'object') ? (payload as Record<string, unknown>) : {};
  const listingId = (typeof payloadObj.listingId === 'string' ? payloadObj.listingId : undefined) ||
                    (typeof payloadObj.itemId === 'string' ? payloadObj.itemId : undefined);

  if (!listingId) {
    console.warn('[api/ebay/webhook] No listing ID in payload');
    return;
  }

  // Update listing status based on event type
  const eventType = payloadObj.eventType;
  let newState: string | null = null;

  switch (eventType) {
    case 'ITEM_CREATED':
      newState = 'published';
      break;
    case 'ITEM_UPDATED':
      newState = 'published';
      break;
    case 'ITEM_SOLD':
      newState = 'published';
      break;
  }

  if (newState) {
    await client.query(
      `UPDATE listings
       SET state = $1, marketplace_listing_id = $2, updated_at = now()
       WHERE marketplace_listing_id = $2 AND tenant_id = $3`,
      [newState, listingId, tenantId],
    );
  }
}

/**
 * Process order-related webhook events
 */
async function processOrderEvent(_tenantId: string, eventId: string, payload: unknown): Promise<void> {
  // Extract order ID from payload
  const payloadObj = (payload && typeof payload === 'object') ? (payload as Record<string, unknown>) : {};
  const orderId = payloadObj.orderId;

  if (!orderId) {
    console.warn('[api/ebay/webhook] No order ID in payload');
    return;
  }

  // Store order information
  // This would be expanded in production to handle order processing
  // eslint-disable-next-line no-console
  console.log(`[api/ebay/webhook] Order event: ${eventId}`, payload);
}
