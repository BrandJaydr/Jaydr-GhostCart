import type { ISupplierAdapter } from './supplier.interface';
import type { CanonicalProduct } from '@/lib/types/canonical';

/**
 * MockSupplierAdapter — Stage 1 Fixture Adapter
 *
 * Implements ISupplierAdapter using hardcoded fixture data.
 * Used in Stage 1 so screens can render without a real supplier integration.
 *
 * IMPORTANT BOUNDARIES (Forge rules):
 * ✅ Returns fixture data shaped to CanonicalProduct spec
 * ✅ Isolated here — mock logic must NOT appear in components or API routes
 * ✅ Swappable via adapter factory — no code changes required to replace with real adapter
 * ❌ Does NOT make network requests
 * ❌ Does NOT implement business logic
 *
 * @agent:atlas Replace with real adapter in Stage 2 — register via adapter factory
 * @agent:atlas Fixture data lives here to keep it out of components (Blueprint §Stage 1)
 */
export class MockSupplierAdapter implements ISupplierAdapter {
  readonly adapterId = 'mock';

  async validateConnection(): Promise<{ valid: boolean; reason?: string }> {
    // Mock always connects successfully
    return { valid: true };
  }

  async importProduct(url: string, tenantId: string): Promise<CanonicalProduct> {
    // Deterministic demo data: the same URL always yields the same sample
    // product, so testers can try the whole flow without supplier credentials.
    const sample = DEMO_CATALOG[hashString(url) % DEMO_CATALOG.length]!;
    const seed = hashString(url).toString(36);
    return {
      id: `product_fixture_${Date.now()}`,
      tenantId,
      title: sample.title,
      description: sample.description,
      identifiers: { sku: `DEMO-${seed.toUpperCase().slice(0, 6)}` },
      primaryImageUrl: `https://picsum.photos/seed/gc-${seed}/800/800`,
      additionalImageUrls: [
        `https://picsum.photos/seed/gc-${seed}-b/800/800`,
        `https://picsum.photos/seed/gc-${seed}-c/800/800`,
      ],
      supplierPriceCents: sample.priceCents,
      currency: 'USD',
      availability: sample.availability,
      sourceUrl: url,
      supplierId: this.adapterId,
      rawSourceMetadata: { fixture: true, demo: true, originalUrl: url },
      confidence: [
        { field: 'title', score: 0.95, warnings: [] },
        { field: 'description', score: 0.72, warnings: ['Description is short; consider expanding it'] },
        { field: 'price', score: 0.9, warnings: [] },
        { field: 'images', score: 0.8, warnings: [] },
      ],
      importedAt: new Date().toISOString(),
      lastRefreshedAt: null,
    };
  }

  async fetchProduct(productId: string, tenantId: string): Promise<CanonicalProduct> {
    // TODO: @agent:atlas Replace with real adapter call in Stage 2
    return this.importProduct(`fixture://products/${productId}`, tenantId);
  }
}

/** Small fixed catalog used by the demo supplier. */
const DEMO_CATALOG: Array<{
  title: string;
  description: string;
  priceCents: number;
  availability: CanonicalProduct['availability'];
}> = [
  {
    title: 'Wireless Noise-Cancelling Over-Ear Headphones',
    description: 'Bluetooth 5.3 headphones with active noise cancelling, 40-hour battery and a foldable travel case.',
    priceCents: 3450,
    availability: 'in_stock',
  },
  {
    title: 'Stainless Steel Insulated Water Bottle, 32 oz',
    description: 'Double-wall vacuum bottle that keeps drinks cold for 24 hours. Leak-proof lid, BPA free.',
    priceCents: 1199,
    availability: 'in_stock',
  },
  {
    title: 'LED Desk Lamp with Wireless Charger',
    description: 'Dimmable desk lamp with five color modes, USB-A port and a 10W Qi charging pad in the base.',
    priceCents: 2275,
    availability: 'limited',
  },
  {
    title: 'Ergonomic Memory Foam Seat Cushion',
    description: 'Contoured cushion for office chairs. Removable washable cover, non-slip base.',
    priceCents: 1890,
    availability: 'in_stock',
  },
  {
    title: 'Smart Plug Mini, 4-Pack',
    description: 'Wi-Fi smart plugs with schedules and voice assistant support. No hub required.',
    priceCents: 2640,
    availability: 'in_stock',
  },
  {
    title: 'Portable Espresso Maker',
    description: 'Hand-powered espresso maker for travel and camping. Works with ground coffee and capsules.',
    priceCents: 3120,
    availability: 'out_of_stock',
  },
];

function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Default mock adapter instance for Stage 1 use */
export const mockAdapter = new MockSupplierAdapter();

/**
 * Stage 1 fixture product for the `GET /api/products` list endpoint.
 *
 * @agent:atlas Replace with a real tenant-scoped DB query once
 * `@agent:archivist` completes the migration TODOs (RLS, seeded data).
 */
export const mockProduct: CanonicalProduct = {
  id: 'prod_fixture_1',
  tenantId: 'tenant_demo',
  title: '[FIXTURE] Sample Product Title',
  description: '[FIXTURE] Sample product description for Stage 1 testing.',
  identifiers: { sku: 'FIXTURE-SKU-001' },
  primaryImageUrl: null,
  additionalImageUrls: [],
  supplierPriceCents: 2999, // $29.99
  currency: 'USD',
  availability: 'in_stock',
  sourceUrl: 'fixture://products/prod_fixture_1',
  supplierId: 'mock',
  rawSourceMetadata: { fixture: true },
  confidence: [
    { field: 'title', score: 1.0, warnings: [] },
    { field: 'description', score: 0.7, warnings: ['Fixture data — not real content'] },
  ],
  importedAt: new Date().toISOString(),
  lastRefreshedAt: null,
};
