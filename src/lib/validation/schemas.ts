import { z } from 'zod';
import { normalizeProductUrl } from '@/lib/input/forgiving';

// ─── Query Pagination & Filtering ─────────────────────────────────────────────

export const ProductListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
  category: z.string().optional(),
  supplierId: z.string().optional(),
});

export const ListingListQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
  state: z
    .enum(['draft', 'ready_for_review', 'queued', 'submitted', 'published', 'failed'])
    .optional(),
});

// ─── Mutation Request Bodies ──────────────────────────────────────────────────

export const ProductImportSchema = z.object({
  // Accept the same forgiving input as the UI: share text, or a link without https://.
  url: z.preprocess(
    (v) => (typeof v === 'string' ? normalizeProductUrl(v) ?? v : v),
    z
      .string()
      .url({ message: 'Must be a valid HTTP or HTTPS supplier URL' })
      .refine((u) => /^https?:\/\//i.test(u), { message: 'Must be a valid HTTP or HTTPS supplier URL' }),
  ),
  supplierId: z.string().min(1, { message: 'Supplier ID is required' }),
  idempotencyKey: z.string().min(1, { message: 'Idempotency key is required' }),
});

export const ListingCreateSchema = z.object({
  productId: z.string().min(1, { message: 'Product ID is required' }),
  marketplace: z.string().min(1, { message: 'Marketplace identifier is required' }),
  idempotencyKey: z.string().optional(),
});

/** Approve a reviewed product (review-before-use gate → 'approved'). Body may be empty. */
export const ProductApproveSchema = z.object({
  idempotencyKey: z.string().optional(),
});

/** Trigger a background refresh of an imported product from its supplier feed. */
export const ProductRefreshSchema = z.object({
  idempotencyKey: z.string().optional(),
});

const optText = (max: number) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : typeof v === 'string' ? v.trim() : v), z.string().max(max).nullable()).optional();
const optInt = (min: number, max: number) => z.number().int().min(min).max(max).nullable().optional();

/** eBay fields a workspace can default (Settings → Listing defaults). */
export const ListingDefaultsSchema = z.object({
  categoryId: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : typeof v === 'string' ? v.trim() : v),
    z.string().regex(/^\d{1,10}$/, { message: 'Category is an eBay category number, like 20349' }).nullable()).optional(),
  conditionId: optInt(1000, 7000),
  quantity: optInt(0, 100000),
  bestOfferEnabled: z.boolean().optional(),
  shippingPolicy: optText(200),
  returnPolicy: optText(200),
  paymentPolicy: optText(200),
  handlingDays: optInt(0, 30),
  locationPostcode: optText(20),
  locationCountry: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : typeof v === 'string' ? v.trim().toUpperCase() : v),
    z.string().regex(/^[A-Z]{2}$/, { message: 'Use a 2-letter country code, like US' }).nullable()).optional(),
});

export const ItemSpecificSchema = z.object({
  name: z.string().trim().min(1).max(65),
  values: z.array(z.string().trim().max(65)).max(30),
});

export const ListingUpdateSchema = ListingDefaultsSchema.extend({
  sku: optText(50),
  conditionNote: optText(1000),
  format: z.enum(['FixedPrice', 'Auction']).optional(),
  duration: z.enum(['GTC', 'Days_3', 'Days_5', 'Days_7', 'Days_10', 'Days_30']).optional(),
  bestOfferMinCents: z.number().int().min(0).nullable().optional(),
  itemSpecifics: z.array(ItemSpecificSchema).max(45).optional(),
  title: z.string().min(1, { message: 'Title is required' }).optional(),
  description: z.string().min(1, { message: 'Description is required' }).optional(),
  listPriceCents: z.number().int().min(0, { message: 'Price must be non-negative' }).optional(),
  currency: z.string().length(3, { message: 'Currency must be ISO 4217 3-letter code' }).optional(),
  attributes: z.record(z.unknown()).optional(),
  shipping: z.record(z.unknown()).optional(),
  imageUrls: z.array(z.string().url()).optional(),
  /** Merchant-controlled states only; queue/submission states are set by the system. */
  state: z.enum(['draft', 'ready_for_review']).optional(),
});

export type ProductListQuery = z.infer<typeof ProductListQuerySchema>;
export type ListingListQuery = z.infer<typeof ListingListQuerySchema>;
export type ProductImportInput = z.infer<typeof ProductImportSchema>;
export type ListingCreateInput = z.infer<typeof ListingCreateSchema>;
export type ListingUpdateInput = z.infer<typeof ListingUpdateSchema>;
