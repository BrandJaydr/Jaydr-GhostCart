'use client';

import { usePathname } from 'next/navigation';
import { ProductsSkeleton, ReviewSkeleton } from '@/components/ui/LoadingSkeleton';

/**
 * One loading boundary covers /products and /products/[id]/review, so it picks
 * the placeholder that matches the page being opened. (A loading file inside a
 * route group isn't used on navigation in Next 14.2, so this can't be split.)
 */
export default function ProductsLoading() {
  const pathname = usePathname() ?? '';
  return pathname.replace(/\/$/, '') === '/products' ? <ProductsSkeleton /> : <ReviewSkeleton />;
}
