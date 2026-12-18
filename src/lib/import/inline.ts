import { getSupplierAdapter } from '../adapters/factory';
import { persistImport } from './persist';

/**
 * Run a product import inside the request instead of through BullMQ.
 *
 * Enabled with IMPORT_MODE=inline — for a free-tier deployment with no
 * Redis and no always-on worker process.
 * Same adapter + persistence code as the worker, so the stored result is
 * identical; only the scheduling differs.
 */
export function shouldImportInline(): boolean {
  return process.env.IMPORT_MODE === 'inline';
}

export class InlineImportError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function runInlineImport(input: {
  url: string;
  supplierId: string;
  tenantId: string;
  idempotencyKey: string;
}): Promise<{ productId: string; durationMs: number }> {
  const adapter = getSupplierAdapter(input.supplierId);
  if (!adapter) {
    throw new InlineImportError(`Unknown supplier: ${input.supplierId}`, 400);
  }

  const startedAt = Date.now();
  let product;
  try {
    product = await adapter.importProduct(input.url, input.tenantId);
  } catch (err) {
    throw new InlineImportError(
      `The supplier could not import this URL: ${(err as Error).message}`,
      422,
    );
  }
  const durationMs = Date.now() - startedAt;

  const productId = await persistImport(product, {
    tenantId: input.tenantId,
    idempotencyKey: input.idempotencyKey,
    durationMs,
  });
  return { productId, durationMs };
}
