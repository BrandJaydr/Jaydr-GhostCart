'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Plus } from 'lucide-react';
import { BrandMark } from './BrandMark';
import { ThemeToggle } from './ThemeToggle';
import { UserMenu, type ShellUser } from './UserMenu';
import { routeTitle } from './nav';
import { SearchTrigger } from './CommandPalette';
import { NotificationBell } from '@/components/notifications/NotificationBell';

/** Top bar: a translucent floating island above the page content. */
export function TopNav({ user }: { user: ShellUser }) {
  const pathname = usePathname() ?? '';
  const title = routeTitle(pathname);

  return (
    <header className="island-bar sticky top-3 z-30 flex h-16 items-center gap-1.5 rounded-[1.25rem] px-3 sm:gap-3 sm:px-4">
      {/* On the narrowest phones the title needs the room, and the dock already links to the dashboard. */}
      <Link href="/dashboard" className="max-[379px]:hidden lg:hidden" aria-label="GhostCart dashboard">
        <BrandMark size={32} />
      </Link>
      <p className="min-w-0 flex-1 truncate pl-1.5 text-base font-semibold tracking-tight max-[379px]:pl-0 sm:pl-0 md:flex-none md:max-w-[12rem] xl:max-w-xs">{title}</p>
      <div className="flex justify-end md:flex-1 md:justify-center">
        <SearchTrigger />
      </div>

      {pathname !== '/import' && (
        <Link href="/import" className="btn-primary hidden h-10 sm:inline-flex">
          <Plus className="h-4 w-4" aria-hidden="true" />
          Import product
        </Link>
      )}
      <NotificationBell />
      <ThemeToggle />
      <UserMenu user={user} />
    </header>
  );
}
