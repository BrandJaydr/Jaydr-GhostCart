# GC-204 Canonical variation representation gap

**Status: resolved (2026-12-18).**

Originally, the CanonicalProduct contract had no typed variant/SKU collection. AliExpress SKU data
(option values, price, currency, stock, images) was kept only in `rawSourceMetadata`.

Resolution:

- `CanonicalVariant` (`sku`, `options`, `priceCents`, `currency`, `stock`, `imageUrl`) and
  `CanonicalProduct.variants` in `src/lib/types/canonical.ts`.
- Migration `0023_product_variants.sql` adds the `product_variants` table (tenant RLS,
  `UNIQUE(product_id, sku)`).
- `persistImport` replaces a product's variants on every import or re-import
  (`replaceVariants` in `src/lib/import/persist.ts`).
- The AliExpress adapter maps `ae_item_sku_info_dtos` to variants in API mode.
- `GET /api/products/[id]` returns `variants`, and the review page shows them in a
  Variations widget.

Follow-up: carrying variants into listing drafts and the eBay export is Phase 2 of
`Docs/EBAY_LISTING_FIELDS_PLAN.md`.
