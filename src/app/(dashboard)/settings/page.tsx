import type { Metadata } from 'next';
import { ListingDefaultsForm } from './ListingDefaultsForm';

export const metadata: Metadata = { title: 'Settings' };

export default function SettingsPage() {
  return (
    <div className="space-y-3">
      <section className="px-1 pt-2">
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Listing defaults fill in every new listing draft, so you don’t type the same values each time.
          Drafts you already have keep their values.
        </p>
      </section>
      <ListingDefaultsForm />
    </div>
  );
}
