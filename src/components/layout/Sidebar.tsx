'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { BrandMark } from './BrandMark';
import { LATER_NAV, PRIMARY_NAV, WORKSPACE_NAV, isActive, type NavItem } from './nav';

function NavLink({ item, pathname }: { item: NavItem; pathname: string }) {
  const Icon = item.icon;
  if (item.soon) {
    return (
      <span
        className="flex min-h-[40px] cursor-not-allowed items-center gap-3 rounded-xl px-3 text-sm text-muted-foreground/60"
        aria-disabled="true"
        title={`${item.label} is coming soon`}
      >
        <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
        <span className="flex-1">{item.label}</span>
        <span className="pill bg-island-muted text-[10px] text-muted-foreground">Soon</span>
      </span>
    );
  }
  const active = isActive(pathname, item.href);
  return (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      className={`flex min-h-[40px] items-center gap-3 rounded-xl px-3 text-sm transition-colors ${
        active
          ? 'bg-[var(--accent-soft)] font-semibold text-accent'
          : 'text-muted-foreground hover:bg-island-muted hover:text-foreground'
      }`}
    >
      <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
      {item.label}
    </Link>
  );
}

/** Desktop navigation: a floating island on the left edge. */
export function Sidebar({ workspaceName }: { workspaceName: string }) {
  const pathname = usePathname() ?? '';
  return (
    <nav aria-label="Main" className="sticky top-3 flex h-[calc(100vh-1.5rem)] flex-col p-3 supports-[height:100dvh]:h-[calc(100dvh-1.5rem)]">
      <Link href="/dashboard" className="mb-4 flex items-center gap-3 rounded-xl px-2 py-2">
        <BrandMark />
        <span className="min-w-0">
          <span className="block text-[15px] font-bold leading-tight tracking-tight">GhostCart</span>
          <span className="block truncate text-xs text-muted-foreground">{workspaceName}</span>
        </span>
      </Link>

      <p className="px-3 pb-1 text-xs font-medium text-muted-foreground">
        Workflow
      </p>
      <div className="flex flex-col gap-0.5">
        {PRIMARY_NAV.map((item) => (
          <NavLink key={item.href} item={item} pathname={pathname} />
        ))}
      </div>

      <p className="mt-6 px-3 pb-1 text-xs font-medium text-muted-foreground">
        Workspace
      </p>
      <div className="flex flex-col gap-0.5">
        {WORKSPACE_NAV.map((item) => (
          <NavLink key={item.href} item={item} pathname={pathname} />
        ))}
      </div>

      <p className="mt-6 px-3 pb-1 text-xs font-medium text-muted-foreground">
        Coming next
      </p>
      <div className="flex flex-col gap-0.5">
        {LATER_NAV.map((item) => (
          <NavLink key={item.href} item={item} pathname={pathname} />
        ))}
      </div>

      <div className="mt-auto rounded-2xl bg-island-muted p-4">
        <p className="text-xs font-semibold">Pilot build</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          Import a product, review it, and turn it into a listing draft.
        </p>
      </div>
    </nav>
  );
}

/** Mobile navigation: a floating dock island pinned to the bottom of the screen. */
export function MobileDock() {
  const pathname = usePathname() ?? '';
  return (
    <nav
      aria-label="Main"
      className="island-bar fixed inset-x-3 bottom-3 z-40 flex items-center justify-around rounded-[1.5rem] px-2 py-1.5 lg:hidden"
      style={{ paddingBottom: 'max(0.375rem, env(safe-area-inset-bottom))' }}
    >
      {PRIMARY_NAV.map((item) => {
        const Icon = item.icon;
        const active = isActive(pathname, item.href);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? 'page' : undefined}
            className={`flex min-h-[48px] min-w-[64px] flex-col items-center justify-center gap-0.5 rounded-2xl text-[11px] font-medium ${
              active ? 'bg-[var(--accent-soft)] text-accent' : 'text-muted-foreground'
            }`}
          >
            <Icon className="h-5 w-5" aria-hidden="true" />
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
