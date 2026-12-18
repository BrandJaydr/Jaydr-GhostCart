import type { Metadata } from 'next';
import { ListingDraftEditor } from './ListingDraftEditor';

export const metadata: Metadata = {
  title: 'Listing draft',
};

/**
 * Listing Draft Screen — screen 4 of the vertical slice.
 * Edit the draft (title, description, price, images), mark it ready, export CSV.
 */
export default function ListingDraftPage({ params }: { params: { id: string } }) {
  return <ListingDraftEditor listingId={params.id} />;
}
