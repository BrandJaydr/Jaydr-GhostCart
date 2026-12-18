'use client';

import { usePathname } from 'next/navigation';
import { DraftSkeleton, ListingsSkeleton } from '@/components/ui/LoadingSkeleton';

/** Covers /listings and /listings/[id]/draft; picks the placeholder for the page being opened. */
export default function ListingsLoading() {
  const pathname = usePathname() ?? '';
  return pathname.replace(/\/$/, '') === '/listings' ? <ListingsSkeleton /> : <DraftSkeleton />;
}
