import { MobileDock, Sidebar } from './Sidebar';
import { CommandPalette } from './CommandPalette';
import { TopNav } from './TopNav';
import type { ShellUser } from './UserMenu';

/**
 * Island layout: the sidebar and top bar float as separate rounded surfaces
 * over the canvas; on small screens the sidebar becomes a bottom dock.
 */
export function AppShell({ user, children }: { user: ShellUser; children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen gap-3 p-3">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-xl focus:bg-island focus:px-4 focus:py-2"
      >
        Skip to content
      </a>
      {/* The island spans the full page height (same length on every page and
          theme); its contents stay pinned to the viewport while scrolling. */}
      <aside className="island hidden min-h-[calc(100dvh-1.5rem)] w-64 shrink-0 lg:block">
        <Sidebar workspaceName={user.workspaceName} />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <TopNav user={user} />
        <main id="main" className="flex-1 pb-28 lg:pb-6">
          {children}
        </main>
      </div>

      <MobileDock />
      <CommandPalette />
    </div>
  );
}
