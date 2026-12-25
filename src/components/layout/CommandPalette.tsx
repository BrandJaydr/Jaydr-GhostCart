'use client';

import { useRouter } from 'next/navigation';
import { signOut } from 'next-auth/react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CornerDownLeft,
  Download,
  FileText,
  Loader2,
  LogOut,
  Monitor,
  Moon,
  Package,
  Plus,
  Search,
  Settings,
  Sun,
  type LucideIcon,
} from 'lucide-react';
import { PRIMARY_NAV, WORKSPACE_NAV } from './nav';
import { setThemeChoice } from './ThemeToggle';
import { ProductThumb } from '@/components/ui/ProductThumb';
import { formatMoney } from '@/lib/format';

/**
 * Global search / command palette (Docs/Frontend UI Component Tree.md:
 * "[⌕ Search] — Open global search overlay"). Opens from the top-bar search
 * field, ⌘K / Ctrl+K, or "/" when not typing in a field.
 */

interface PaletteItem {
  id: string;
  group: 'Products' | 'Listings' | 'Go to' | 'Actions';
  label: string;
  hint?: string;
  icon?: LucideIcon;
  imageUrl?: string | null;
  keywords?: string;
  run: () => void;
}

interface SearchResults {
  products: { id: string; title: string; imageUrl: string | null; reviewStatus: string; priceCents: number; currency: string }[];
  listings: { id: string; title: string; state: string; marketplace: string; priceCents: number | null; currency: string }[];
}

const OPEN_EVENT = 'gc-open-palette';

/** Open the palette from anywhere (e.g. the top-bar search field). */
export function openCommandPalette(): void {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
}

export function CommandPalette() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResults>({ products: [], listings: [] });
  const [loading, setLoading] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const restoreFocus = useRef<HTMLElement | null>(null);
  const listboxId = useId();

  const close = useCallback(() => {
    setOpen(false);
    setQuery('');
    setResults({ products: [], listings: [] });
    restoreFocus.current?.focus?.();
  }, []);

  // Global shortcuts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((o) => !o);
      } else if (e.key === '/' && !open && !isTypingTarget(e.target)) {
        e.preventDefault();
        setOpen(true);
      } else if (e.key === 'Escape' && open && e.target !== inputRef.current) {
        // Esc pressed before the search box has focus (it focuses one frame after opening).
        e.preventDefault();
        close();
      }
    };
    const onOpen = () => setOpen(true);
    window.addEventListener('keydown', onKey);
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener(OPEN_EVENT, onOpen);
    };
  }, [open, close]);

  useEffect(() => {
    if (open) {
      restoreFocus.current = document.activeElement as HTMLElement | null;
      requestAnimationFrame(() => inputRef.current?.focus());
    }
  }, [open]);

  // Debounced server search for products and listings.
  useEffect(() => {
    const q = query.trim();
    if (!open || q.length < 2) {
      setResults({ products: [], listings: [] });
      setLoading(false);
      return;
    }
    setLoading(true);
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(q)}`, { signal: controller.signal });
        const body = await res.json();
        if (res.ok) setResults(body.data as SearchResults);
      } catch {
        /* aborted or offline: keep previous results */
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 150);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [query, open]);

  const go = useCallback((href: string) => {
    setOpen(false);
    setQuery('');
    router.push(href);
  }, [router]);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const matches = (item: PaletteItem) =>
      !q || `${item.label} ${item.keywords ?? ''}`.toLowerCase().includes(q);

    const products: PaletteItem[] = results.products.map((p) => ({
      id: `product-${p.id}`,
      group: 'Products',
      label: p.title,
      hint: p.reviewStatus === 'pending_review' ? 'Needs review' : p.reviewStatus === 'approved' ? 'Approved' : 'Rejected',
      imageUrl: p.imageUrl,
      run: () => go(`/products/${p.id}/review`),
    }));
    const listings: PaletteItem[] = results.listings.map((l) => ({
      id: `listing-${l.id}`,
      group: 'Listings',
      label: l.title || 'Untitled listing',
      hint: l.priceCents !== null ? formatMoney(l.priceCents, l.currency) : l.state.replace(/_/g, ' '),
      icon: FileText,
      run: () => go(`/listings/${l.id}/draft`),
    }));
    const pages: PaletteItem[] = [...PRIMARY_NAV, ...WORKSPACE_NAV].map((n) => ({
      id: `nav-${n.href}`,
      group: 'Go to',
      label: n.label,
      icon: n.icon,
      run: () => go(n.href),
    }));
    const actions: PaletteItem[] = [
      { id: 'act-import', group: 'Actions', label: 'Import a product', keywords: 'new add aliexpress link url', icon: Plus, run: () => go('/import') },
      { id: 'act-review', group: 'Actions', label: 'Review pending products', keywords: 'approve queue', icon: Package, run: () => go('/products?status=pending_review') },
      {
        id: 'act-export', group: 'Actions', label: 'Export all listings (eBay CSV)', keywords: 'download ebay bulk', icon: Download,
        run: () => { setOpen(false); window.location.href = '/api/ebay/export/csv'; },
      },
      { id: 'act-defaults', group: 'Actions', label: 'Edit listing defaults', keywords: 'settings shipping return policy category condition location', icon: Settings, run: () => go('/settings') },
      { id: 'act-light', group: 'Actions', label: 'Use light theme', keywords: 'appearance mode', icon: Sun, run: () => { setThemeChoice('light'); close(); } },
      { id: 'act-dark', group: 'Actions', label: 'Use dark theme', keywords: 'appearance mode night', icon: Moon, run: () => { setThemeChoice('dark'); close(); } },
      { id: 'act-system', group: 'Actions', label: 'Use system theme', keywords: 'appearance mode auto', icon: Monitor, run: () => { setThemeChoice('system'); close(); } },
      { id: 'act-signout', group: 'Actions', label: 'Sign out', keywords: 'log out logout', icon: LogOut, run: () => void signOut({ callbackUrl: '/sign-in' }) },
    ];
    return [...products, ...listings, ...pages.filter(matches), ...actions.filter(matches)];
  }, [results, query, go, close]);

  useEffect(() => setActive(0), [query, results]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  if (!open) return null;

  const onInputKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => (items.length ? (i + 1) % items.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (items.length ? (i - 1 + items.length) % items.length : 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      items[active]?.run();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  };

  const groups = (['Products', 'Listings', 'Go to', 'Actions'] as const)
    .map((g) => ({ name: g, entries: items.map((item, index) => ({ item, index })).filter((x) => x.item.group === g) }))
    .filter((g) => g.entries.length > 0);
  const activeId = items[active] ? `${listboxId}-${items[active].id}` : undefined;
  const q = query.trim();

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center px-3 pt-[12vh]" role="presentation">
      <div className="absolute inset-0 bg-slate-950/40 backdrop-blur-sm" onClick={close} aria-hidden="true" />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search and commands"
        className="island relative flex max-h-[70vh] w-full max-w-xl flex-col overflow-hidden"
      >
        <div className="flex items-center gap-3 border-b border-[var(--island-border)] px-4">
          {loading ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" /> : <Search className="h-4 w-4 shrink-0 text-muted-foreground" />}
          <input
            ref={inputRef}
            role="combobox"
            aria-expanded="true"
            aria-controls={listboxId}
            aria-activedescendant={activeId}
            aria-autocomplete="list"
            placeholder="Search products and listings, or type a command…"
            className="h-14 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground focus-visible:ring-0 focus-visible:ring-offset-0"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onInputKey}
          />
          <kbd className="hidden rounded-md border border-[var(--island-border)] px-1.5 py-0.5 text-[11px] text-muted-foreground sm:inline">Esc</kbd>
        </div>

        <ul ref={listRef} id={listboxId} role="listbox" aria-label="Results" className="overflow-y-auto p-2">
          {groups.length === 0 && (
            <li className="px-3 py-8 text-center text-sm text-muted-foreground" role="presentation">
              {q.length >= 2 && !loading ? `Nothing matches “${q}”.` : 'Type to search.'}
            </li>
          )}
          {groups.map((g) => (
            <li key={g.name} role="presentation">
              <p className="px-3 pb-1 pt-2 text-xs font-medium text-muted-foreground">{g.name}</p>
              <ul role="group" aria-label={g.name}>
                {g.entries.map(({ item, index }) => {
                  const Icon = item.icon ?? ArrowRight;
                  const selected = index === active;
                  return (
                    <li
                      key={item.id}
                      id={`${listboxId}-${item.id}`}
                      data-index={index}
                      role="option"
                      aria-selected={selected}
                      onMouseMove={() => setActive(index)}
                      onClick={() => item.run()}
                      className={`flex cursor-pointer items-center gap-3 rounded-xl px-3 py-2 text-sm ${selected ? 'bg-[var(--accent-soft)] text-foreground' : 'text-foreground/90'}`}
                    >
                      {item.group === 'Products' ? (
                        <ProductThumb src={item.imageUrl} alt="" size={28} />
                      ) : (
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-island-muted">
                          <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                        </span>
                      )}
                      <span className="min-w-0 flex-1 truncate">{item.label}</span>
                      {item.hint && <span className="shrink-0 text-xs text-muted-foreground">{item.hint}</span>}
                      {selected && <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />}
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>

        <div className="hidden items-center gap-4 border-t border-[var(--island-border)] px-4 py-2 text-[11px] text-muted-foreground sm:flex">
          <span><kbd className="font-sans">↑</kbd> <kbd className="font-sans">↓</kbd> to move</span>
          <span><kbd className="font-sans">Enter</kbd> to open</span>
          <span><kbd className="font-sans">⌘K</kbd> / <kbd className="font-sans">Ctrl K</kbd> to toggle</span>
        </div>
      </div>
    </div>
  );
}

/** Search field in the top bar that opens the palette (a button styled as an input). */
export function SearchTrigger() {
  const [mac, setMac] = useState(false);
  useEffect(() => {
    setMac(/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent));
  }, []);
  return (
    <>
      <button
        type="button"
        onClick={openCommandPalette}
        className="hidden h-10 w-full max-w-sm items-center gap-2 rounded-xl border border-[var(--island-border)] bg-island-muted/60 px-3 text-sm text-muted-foreground transition-colors hover:bg-island-muted md:flex"
        aria-label="Search (opens command palette)"
        aria-keyshortcuts="Control+K Meta+K"
      >
        <Search className="h-4 w-4" aria-hidden="true" />
        <span className="flex-1 text-left">Search or jump to…</span>
        <kbd className="rounded-md border border-[var(--island-border)] px-1.5 py-0.5 font-sans text-[11px]">{mac ? '⌘K' : 'Ctrl K'}</kbd>
      </button>
      <button
        type="button"
        onClick={openCommandPalette}
        className="btn-ghost h-11 w-11 px-0 md:hidden"
        aria-label="Search"
      >
        <Search className="h-[18px] w-[18px]" aria-hidden="true" />
      </button>
    </>
  );
}
