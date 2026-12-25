# eBay account sync: plan

Status (2026-12-25): steps 1 to 3 of §7, plus buyer-message headers for the notification center, are on `master` (pull request 186). Step 5 is built and waiting in pull request 187. Steps 4 and 6 are not started.

**What is and isn't verified.** Checked against eBay's real sandbox on 2026-12-20 (an OAuth user token for a test seller; three test listings created through `AddFixedPriceItem` and `AddItem`):

- Confirmed: the request shape, the `X-EBAY-API-IAF-TOKEN` header, and that a bad token gives HTTP 200 with `Ack=Failure` and error code **931** (treated as "reconnect"). An empty account returns no list element at all; the parser handles it.
- Found and fixed: eBay sends no `EndTime` for active listings, only `TimeLeft` (for example `P6DT23H59M13S`), and a rolling one for good-til-cancelled listings. The end time is now derived from `TimeLeft` plus the response `Timestamp`, and left empty for GTC. Watchers, bids, offers and sold are omitted when zero. Recorded responses are now fixtures (`real-sandbox-*.xml`).
- Not yet confirmed against real eBay: the other error codes (932, 21916984, 21917053, 218050); the Sold and Unsold lists with data; watcher counts above zero (needs a second sandbox buyer account); the app's own OAuth connect and token refresh; the full Sync now click-through. Sandbox view links point at `www.ebay.com`, because that is what eBay returns.

## 1. What the app does with eBay today

*Written before the sync was built, and kept to explain why it was needed. GhostCart now reads the account (§7). The "publish one draft" row below never worked end to end; see ERR-095.*

GhostCart only **writes** to eBay. It never reads what a seller already has there.

| Exists | Where |
|---|---|
| Connect an eBay account (OAuth), tokens encrypted at rest | `src/app/api/ebay/authorize/route.ts`, `marketplace_connections` (0006, 0016) |
| Publish one draft through the Inventory API (`inventory_item` → `offer` → `publish`) | `ebay-client.ts` `addListing`, worker submit job |
| Check one item GhostCart created (`inventory_item` GET) | `ebay-client.ts` `getListingStatus` |
| Bulk-upload CSV export (eBay template since 2026-12-19) | `/api/ebay/export/csv` |
| Webhook receiver and a polling scaffold, with nothing feeding them | `webhook-handler.ts`, `polling-service.ts`, `polling_state` |

So today GhostCart can't show:
- what the account is selling now,
- how many people watch an item,
- views, sales or unsold items,
- anything listed outside GhostCart.

## 2. What the seller should see

A **Selling on eBay** page, plus numbers on each GhostCart listing. For every listing on the account:

| Field | Meaning |
|---|---|
| Status | Active, sold, ended unsold, scheduled |
| Title, photo, link | The live eBay page (`ViewItemURL`) |
| Price | Current price; for auctions, current bid and bid count |
| Quantity | Available and sold |
| **Watchers** | How many buyers saved it (`WatchCount`) |
| **Views / impressions / click-through / conversion** | From eBay's traffic report |
| Best Offers | Offer count, when offers are on |
| Time left / end date | For fixed-length listings |
| Sales | Order, buyer country, sale price, paid/shipped status |
| Linked GhostCart draft | So profit uses the real sale price and the supplier cost |

Useful signals once the data is in. These are simple rules, not AI:
- **Watched but not selling:** many watchers and no sales in N days. Suggests a price drop or a Best Offer.
- **Seen but not clicked:** many impressions but low click-through. The title or main photo isn't working.
- **Clicked but not bought:** good click-through but low conversion. Check the price, shipping cost or description.
- **Selling fast:** prompts a check of supplier stock (we already refresh AliExpress stock).

## 3. Which eBay APIs supply this

eBay spreads this data over several APIs. Each one, with its catch:

| Data | API and call | Notes |
|---|---|---|
| Active, sold, unsold, scheduled listings **with watch counts** | Trading API `GetMyeBaySelling` (`ActiveList`, `SoldList`, `UnsoldList`, `ScheduledList`; each paginated) | The one call that covers every listing, however it was created (eBay's site, the CSV, other tools). Returns `WatchCount`, `QuantityAvailable`, `SellingStatus` (current price, quantity sold, bids), `ListingDetails` (start/end, URL). It's an XML API. It accepts the same OAuth user token through the `X-EBAY-API-IAF-TOKEN` header, so no second login. |
| Full detail for one listing | Trading API `GetItem` | Item specifics, all photos, best-offer details. Call it only when needed, because it's one call per item. |
| Views, impressions, click-through, conversion | Sell **Analytics** API `getTrafficReport` (dimension `LISTING`) | Needs a **new OAuth scope**, `sell.analytics.readonly`, which GhostCart doesn't request yet. Every connected seller must reconnect once. eBay caps the date range and has a short reporting delay, so these are "as of yesterday", not live. |
| Orders and sales | Sell **Fulfillment** API `getOrders` | GhostCart already asks for `sell.fulfillment.readonly`. Filter by `lastmodifieddate` for incremental syncs. |
| Listings GhostCart published | Sell **Inventory** API `getOffers` / `getInventoryItems` | Only covers items created through the Inventory API. Listings made on eBay's site or by CSV aren't included, so this can't be the main source. |
| Change notifications (item sold, ended, out of stock) | Platform Notifications or the Commerce Notification API | Later. Polling is simpler to run on the free tier and is enough for a pilot. |

Rate limits are per app and per call. The Trading API has a daily call budget, and Analytics has its own limits. The sync must page politely, back off on `429`/limit errors, and never call per item when a list call will do. Check the developer account's **Application Growth Check** limits before opening to many sellers.

## 4. Data model

Migration `0025_ebay_account_sync.sql` (all tables tenant-scoped, with RLS like every other table):

- **`ebay_listings`**: one row per eBay item on the connected account.
  - `tenant_id`
  - `item_id` (eBay's id, unique per tenant)
  - `sku`, `title`
  - `status` (active / sold / unsold / scheduled / ended)
  - `listing_type`, `view_url`, `image_url`
  - `price_cents`, `currency`
  - `quantity_available`, `quantity_sold`
  - `watch_count`, `bid_count`, `best_offer_count`
  - `start_time`, `end_time`
  - `listing_draft_id` (nullable link to our draft, matched by `marketplace_listing_id`, then by SKU)
  - `raw` (JSONB, the last payload, for debugging)
  - `synced_at`
- **`ebay_listing_traffic`**: daily rows per item, from the traffic report.
  - `item_id`, `day`
  - `impressions`, `views`, `click_through_rate`, `conversion_rate`, `transactions`
  - Daily rows let us draw trends instead of a single number.
- **`ebay_orders`**: from `getOrders`.
  - `order_id`, `item_id`, `quantity`, `total_cents`
  - `buyer_country`, `payment_status`, `fulfillment_status`
  - `created_at`, `modified_at`
- `polling_state` (already exists) records the last successful sync per `resource_type` (`listings`, `traffic`, `orders`), so each run only asks for what changed.

## 5. How the sync runs

1. **Sync now** button on the new page. It runs inline (the same pattern as inline imports), so it works on the zero-cost deploy without the worker. It syncs active listings first, since they matter most, then sold and unsold for the last 60 days.
2. **Scheduled sync** in the worker or from a cron ping (steps below as built, except traffic):
   - active listings every hour,
   - orders every 15 minutes,
   - traffic once a day,
   - all driven by `polling_state.next_poll_at`.
3. **Upsert, don't append**: each run updates `ebay_listings` in place and records `synced_at`. A listing missing from the active list is moved to sold or unsold by the next sold/unsold pass, not deleted.
4. **Token handling** uses the existing refresh flow. A revoked token marks the connection as needing reconnection and shows a banner, instead of failing silently.
5. **Missing analytics scope**: listings and watchers still work. The traffic columns show "Reconnect eBay to see views" with a button, instead of zeros.

## 6. Screens

- **Selling on eBay** (new nav item):
  - Tabs: Active / Sold / Unsold.
  - A table with photo, title, price, quantity, watchers, views and click-through, plus end date or sale date.
  - Sortable, so "most watched, no sales" is one click.
  - "Last synced 12 minutes ago · Sync now".
- **Listing draft**: once published, a strip shows watchers, views and sold count, with a link to the live item.
- **Dashboard**:
  - "Top watched" and "Needs attention" cards (the rules in §2), which fit the "Pick up where you left off" idea in Phase E.
  - Sales and profit from real orders instead of estimates.

## 7. Build order

1. **Built.** Migration 0025 (`ebay_listings`, plus `last_sync_at`, `last_sync_error` and `needs_reconnect` on `marketplace_connections`), the Trading API client for `GetMyeBaySelling` (XML request/response, paging), and the upsert. The traffic and orders tables are left for steps 3 and 4, each in its own migration. `EBAY_TRADING_URL` overrides the Trading endpoint and exists only for local tests against a stand-in server.
2. **Built.** Sync now (`POST /api/ebay/sync`), plus the Selling on eBay page at `/selling` (listings and watchers, status tabs, sort by watchers, ending soon or price, link to the matching GhostCart draft).
3. **Built.** Fulfillment `getOrders` (migration 0026: `ebay_orders`, `ebay_order_lines`), a Sales & profit tab on the Selling page and a dashboard widget. Sync now reads listings, then orders. Incremental: the first run reads 90 days, later runs read what changed since the last run (with an hour of overlap), tracked in `polling_state`. `EBAY_REST_URL` overrides the REST host for tests only.
   - Profit = items + shipping the buyer paid − eBay fees − refunds − supplier cost. eBay-collected tax is never income.
   - Supplier cost is captured per order line the first time it can be worked out and then kept, so a later supplier price change doesn't rewrite past profit. It comes from the GhostCart product behind the listing, found by eBay item id or SKU; for a product with variations only a SKU that matches a variation counts. A cost in another currency is not converted. Anything that can't be priced shows "Cost unknown" and is left out of the profit total; it is never treated as zero.
   - Not subtracted, because GhostCart doesn't know them: postage paid to a carrier, ad fees and returns that eBay doesn't report as refunds. A fully refunded order is shown as Refunded and left out of profit; cancelled orders are shown as Cancelled.
   - Privacy: only the buyer's country is stored. Buyer name, username and address are dropped when the order is read, and the raw order is not saved.
   - **Not yet checked against real eBay.** The sandbox has no orders (it needs a second, buyer, account), and this session's network only injects the Trading API header, so the Fulfillment call has not been made for real. The JSON shape comes from eBay's documentation. Two assumptions to confirm on the first real order: that `lineItemCost` is the line total (price × quantity), and that `totalMarketplaceFee` is present on the order. The sync warns when an order's lines don't add up to its item subtotal.
   - **Built alongside (notification center):** Sync now also reads buyer-message *headers* with Trading API `GetMyMessages` (`DetailLevel ReturnHeaders`, inbox folder 0) so the inbox can say "New eBay buyer message". Only the message id, item id, time and read flag are read or stored: the parser discards the sender and subject, and eBay's own notices (sender "eBay") are skipped. Ids go into `ebay_messages_seen` so each message is announced once; the first run (7-day look-back) records the existing inbox and announces nothing; later runs start an hour before the last poll. A failure reading messages is a warning and never undoes listings or orders.
   - **Not checked against real eBay.** The XML request and response in `src/__tests__/fixtures/ebay/get-my-messages.xml` are **hand-written from eBay's `GetMyMessages` documentation, not recorded**, because no fresh sandbox user token was available to call it. Confirm on the first real call: the `Messages/Message` element names, that `Read` and `ReceiveDate` are present on headers, that `StartTime` filters as assumed, how many headers one call returns (the request has no pagination, so a very busy inbox could be cut short), and that eBay's own notices really arrive with sender `eBay`. The notice links to `https://mesg.ebay.com/mesgweb/ViewMessages/0` (`EBAY_INBOX_URL` in `sources/ebay.ts`), which has not been confirmed against the live site either, and which is the production host even for a sandbox account.
4. Add `sell.analytics.readonly` to the connect flow, a reconnect banner, the traffic sync and the traffic columns.
5. **Built.** Scheduled syncs (orders and messages every 15 minutes, listings hourly) and the "Needs attention" rules, run by the worker or by any pinger calling `POST /api/cron/tick`. Design: `Docs/superpowers/specs/2026-12-22-ebay-scheduled-sync-design.md`.
6. Later: notifications instead of polling, and price or Best Offer actions straight from the table (needs the write scopes we already have).

## 8. What's needed from you

- **eBay developer keys.** The App ID, Cert ID, Dev ID and RuName for **sandbox** first, then production. `.env.example` already names them. Without them everything can be built and unit-tested against recorded responses, but not checked against a real account.
- **A sandbox seller account with a few test listings**, so active, sold and unsold all have data.
- **The Analytics scope must be allowed for the app** in the eBay developer portal (it's a standard Sell API scope).
- **Your choice on the site.** The plan assumes eBay US, like the listing fields plan.
