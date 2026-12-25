import type { Metadata } from 'next';
import { ListingDefaultsForm } from './ListingDefaultsForm';
import { NotificationSettings } from './NotificationSettings';

export const metadata: Metadata = { title: 'Settings' };

export default function SettingsPage() {
  return (
    <div className="space-y-3">
      <section className="px-1 pt-2">
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Choose how GhostCart reaches you, and set the listing defaults that fill in every new draft.
          Drafts you already have keep their values.
        </p>
      </section>
      <NotificationSettings />
      <ListingDefaultsForm />
    </div>
  );
}
