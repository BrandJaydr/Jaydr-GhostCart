import type { Metadata } from 'next';
import { NoticeList } from './NoticeList';

export const metadata: Metadata = { title: 'Notifications' };

export default function NotificationsPage() {
  return (
    <div className="space-y-3">
      <section className="px-1 pt-2">
        <h1 className="text-2xl font-semibold tracking-tight">Notifications</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          New orders, eBay sync problems, supplier changes and messages from GhostCart, all in one place.
        </p>
      </section>
      <NoticeList />
    </div>
  );
}
