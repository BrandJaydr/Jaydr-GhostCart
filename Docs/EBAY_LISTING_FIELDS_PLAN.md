# eBay listing fields: gap analysis and build plan

Status: **Phase 1 built (2026-12-19)**; Phases 2–4 are still proposals. On `master` since 2026-12-25. Phase 1 code:
`src/lib/listings/fields.ts` (fields, prefill, checklist, eBay CSV), `src/lib/listings/row.ts`,
migration `0024_listing_fields.sql`, `/api/settings/listing-defaults`, `/settings`, and the
`EbayFields.tsx` widgets on the draft page. The checklist is `checkEbayReadiness` (the older
`validateEBayListing` in the mapper still guards the worker's API submit path).

## 1. The problem

*Sections 1 and 2 describe the app before Phase 1. The export now writes eBay's own columns.*

A listing draft today has five editable inputs: **title, description, images, price and
currency**. The CSV export writes seven columns:

```
*Title, Description, *StartPrice, Currency, PicURL, Marketplace, State
```

`Marketplace` and `State` are GhostCart columns, not eBay ones. eBay's bulk upload
(Seller Hub Reports / File Exchange template) and its Inventory API expect much more.
Several of those fields are **required**, so an exported file cannot be uploaded
without editing it by hand in a spreadsheet. The `listing_drafts` table already has
`attributes` and `shipping` JSONB columns, but no screen fills them and nothing reads them.

## 2. Field-by-field gap

Legend: ✅ have it · 🟡 have the data, not exposed · ❌ missing

| eBay field (template column) | Required? | GhostCart today | Source of a default |
|---|---|---|---|
| Action (`Add`) | yes | ❌ | constant |
| Custom label / SKU (`CustomLabel`) | recommended | 🟡 `product_variants.sku` | variant SKU or product id |
| Category (`*Category`) | yes | ❌ (mapper hard-codes "Other") | Taxonomy API suggestion from title |
| Title (`*Title`, ≤ 80 chars) | yes | ✅ | product title (truncated) |
| Subtitle | no (paid) | ❌ | none |
| Condition (`*ConditionID`) | yes | ❌ (mapper defaults to New/1000) | tenant default, "New" |
| Condition description | no | ❌ | none |
| Description | yes | ✅ | product description |
| Pictures (`PicURL`, pipe-separated) | yes, ≥ 1 | ✅ | product images. Note: `validateEBayListing` caps at 12; eBay now allows more, so check the current limit |
| Format (`FixedPrice`) | yes | ❌ (mapper constant) | constant |
| Duration (`GTC`) | yes | ❌ (mapper constant) | constant |
| Start / Buy It Now price | yes | ✅ `list_price_cents` | cost × markup rule |
| Quantity | yes | ❌ (mapper sends 1) | supplier stock, capped by a tenant max |
| Best Offer enabled / auto-accept / min | no | ❌ | tenant default |
| Brand (`C:Brand`) | usually required by category | 🟡 `identifiers` / raw metadata | supplier data or "Unbranded" |
| MPN / UPC / EAN / ISBN | category-dependent | 🟡 `products.identifiers` JSONB | supplier data or "Does not apply" |
| Other item specifics (`C:Color`, `C:Material`, `C:Type`…) | category-dependent | 🟡 variant `options`, raw metadata | variant option names, AI suggestion |
| Variations (`Relationship`, `RelationshipDetails`) | for multi-SKU | 🟡 `product_variants` (new in 0023) | one row per variant |
| Shipping policy (`ShippingProfileName`) | yes (or inline shipping) | ❌ | tenant default; Account API list |
| Return policy (`ReturnProfileName`) | yes | ❌ | tenant default; Account API list |
| Payment policy (`PaymentProfileName`) | yes for some sites | ❌ | tenant default; Account API list |
| Handling time (`DispatchTimeMax`) | yes | ❌ | tenant default (dropshipping usually 3–10 days) |
| Item location (`Location`, `PostalCode`, `Country`) | yes | ❌ | tenant default |
| Store category | no | ❌ | none |
| Package weight / dimensions | needed for calculated shipping | ❌ | supplier data when the API returns it |

Summary: **11 required-or-usually-required fields are missing**, and about 5 more are in the
database but not exposed in the editor or the export.

## 3. Design decisions

1. **Columns for what every listing needs; JSONB for what each category needs.**
   Add real columns for fields that are validated and exported for every listing (SKU,
   category, condition, quantity, policies, handling time, location). Keep item specifics
   in `attributes.itemSpecifics` as `{ name: string, values: string[] }[]`, because the set
   of names depends on the category.
2. **Tenant defaults remove most of the typing.** Policies, location, handling time,
   condition and best offer are almost always the same for a seller. Store them once per
   tenant and pre-fill every new draft.
3. **Variations are per-draft copies.** A draft gets its own variant rows (include or
   exclude, price, quantity), so editing a listing never changes the imported supplier data.
4. **CSV first, API second.** The CSV path works without any eBay keys, which suits the
   zero-cost pilot. The API path (category suggestions, required aspects, policies, publish)
   comes later and fills the same fields.
5. **Validation before export.** A draft shows a "Ready for eBay" checklist. Export refuses
   (or flags) rows that are missing required fields, instead of producing a file eBay rejects.

## 4. Build plan

### Phase 1: core fields, tenant defaults, real export (no eBay API needed)

- Migration `0024_listing_fields.sql`:
  - `listing_drafts` gains `sku`, `category_id`, `condition_id`, `condition_note`,
    `quantity`, `format` (default `FixedPrice`), `duration` (default `GTC`),
    `best_offer_enabled`, `best_offer_min_cents`, `shipping_policy`, `return_policy`,
    `payment_policy`, `handling_days`, `location_postcode`, `location_country`.
  - New `tenant_listing_defaults` table (one row per tenant, RLS) with the same
    defaultable fields.
- `POST /api/listings` pre-fills from tenant defaults, the product's identifiers, and
  variant option names (as item-specific names).
- Draft editor: new widgets **Category & condition**, **Item specifics** (an editable
  name/value table with Brand/MPN/UPC rows pre-filled), **Inventory** (SKU, quantity)
  and **Shipping & returns** (policies, handling days, location).
- A Settings → **Listing defaults** page (Settings is currently "Soon" in the sidebar).
- `listingsToCsv` writes eBay's template header (`*Action(SiteID=US|Country=US|Currency=USD|Version=1193)`,
  `CustomLabel`, `*Category`, `*Title`, `*ConditionID`, `*Description`, `PicURL`, `*Format`,
  `*Duration`, `*StartPrice`, `*Quantity`, `BestOfferEnabled`, `C:<name>` columns,
  `ShippingProfileName`, `ReturnProfileName`, `PaymentProfileName`, `*DispatchTimeMax`,
  `*Location`, `PostalCode`). The `C:` columns are the union across exported drafts.
  The current 7-column export stays available as a "simple CSV" option.
- `validateEBayListing` checks the new required fields, and the draft page shows its result
  as a checklist.
- Tests: mapper, CSV header and row shape, validation, the defaults pre-fill.

### Phase 2: variations

- `listing_draft_variants` (draft id, product variant id, included, sku, price, quantity,
  option values), created from `product_variants` when the draft is created.
- Editor: a variations table with include/exclude, a price for each row (or one markup for
  all) and quantity. Item-specific names used as variation names (e.g. Color, Size) are
  locked so they match.
- CSV: a parent row plus one `Relationship=Variation` row per included variant, with
  `RelationshipDetails` like `Color=Black;Size=M` and a variation picture URL.
- Validation: eBay limits on the number of variations and variation names, and unique
  option combinations.

### Phase 3: eBay APIs (needs the eBay developer keys already in `.env.example`)

- Taxonomy API: suggest a category from the title (`getCategorySuggestions`) and load
  **required and recommended aspects** for it (`getItemAspectsForCategory`). The item
  specifics table then marks the required rows and offers allowed values.
- Account API: load the seller's real shipping, return and payment policies into
  dropdowns instead of free text.
- Inventory API publish path (`createOrReplaceInventoryItem`, an inventory item group for
  variations, `createOffer`, `publishOffer`), replacing the Trading `AddItem` stub in
  `ebay-client.ts`.

### Phase 4: quality-of-life

- AI-suggested item specifics and category from the title and description (the AI cache
  is already tenant-scoped).
- Listing templates (saved field sets per product type).
- Bulk edit across selected drafts (category, policies, markup).

## 5. Dependencies and open questions

- **Supplier data quality.** Link-only AliExpress imports have no cost, stock or variants
  (AliExpress bot protection blocks that data on the public page). With the AliExpress
  Dropshipping API keys set, imports carry all of it. Quantity and variation export are
  only useful with the API configured.
- **Which eBay site?** The plan assumes eBay US (site 0, USD). Other sites change condition
  IDs, required aspects and the template's `SiteID`.
- **Policies vs. inline shipping.** The plan assumes business policies (eBay's default for
  most sellers). Inline shipping fields can be added later if a tester needs them.
