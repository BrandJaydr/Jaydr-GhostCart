import {
  Bell,
  Clock,
  DollarSign,
  FileText,
  LayoutDashboard,
  Package,
  Settings,
  Store,
  UploadCloud,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
  /** Shown but not clickable until the screen exists. */
  soon?: boolean;
}

export const PRIMARY_NAV: NavItem[] = [
  { label: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
  { label: 'Import', href: '/import', icon: UploadCloud },
  { label: 'Products', href: '/products', icon: Package },
  { label: 'Listings', href: '/listings', icon: FileText },
  { label: 'Selling', href: '/selling', icon: Store },
];

export const LATER_NAV: NavItem[] = [
  { label: 'Jobs', href: '/jobs', icon: Clock, soon: true },
  { label: 'Repricing', href: '/repricing', icon: DollarSign, soon: true },
];

/** Workspace setup. Settings holds the listing defaults (eBay fields plan, Phase 1). */
export const WORKSPACE_NAV: NavItem[] = [
  { label: 'Notifications', href: '/notifications', icon: Bell },
  { label: 'Settings', href: '/settings', icon: Settings },
];

export function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Title for the top bar, derived from the current route. */
export function routeTitle(pathname: string): string {
  if (pathname.startsWith('/products/') && pathname.endsWith('/review')) return 'Review product';
  if (pathname.startsWith('/listings/') && pathname.endsWith('/draft')) return 'Listing draft';
  const match = [...PRIMARY_NAV, ...WORKSPACE_NAV].find((item) => isActive(pathname, item.href));
  return match?.label ?? 'GhostCart';
}
