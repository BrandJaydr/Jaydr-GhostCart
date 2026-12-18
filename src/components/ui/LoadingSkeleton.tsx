/**
 * Loading placeholders shaped like the real pages (UI plan Phase B3).
 *
 * A route's `loading.tsx` uses these so the next page's layout appears at once
 * while the server fetches data, instead of the old page sitting on screen.
 * The review and draft pages reuse the same shapes while their data loads, so
 * the placeholder never changes shape halfway through.
 * The pulse is off for people who ask for reduced motion.
 */

export function Bone({ className = '', style }: { className?: string; style?: React.CSSProperties }) {
  return <span aria-hidden="true" style={style} className={`block rounded-lg bg-island-muted motion-safe:animate-pulse ${className}`} />;
}

/** Page heading: title plus one line of description, matching every list page. */
export function HeadingSkeleton({ action = false }: { action?: boolean }) {
  return (
    <section className="flex flex-col gap-3 px-1 pt-2 sm:flex-row sm:items-end sm:justify-between">
      <div className="space-y-2">
        <Bone className="h-7 w-48" />
        <Bone className="h-4 w-72 max-w-full" />
      </div>
      {action && <Bone className="h-10 w-36 rounded-full" />}
    </section>
  );
}

/** Wraps a skeleton so screen readers hear one "Loading…" instead of nothing. */
export function LoadingRegion({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-3" aria-busy="true" aria-live="polite">
      <span className="sr-only">{label}</span>
      {children}
    </div>
  );
}

/** Products list: toolbar island and a grid of product cards. */
export function ProductsSkeleton() {
  return (
    <LoadingRegion label="Loading products…">
      <HeadingSkeleton />
      <div className="island-bar flex flex-col gap-2 rounded-[1.25rem] p-2 lg:flex-row lg:items-center">
        <div className="flex gap-1">
          {[64, 112, 96, 80].map((w, i) => <Bone key={i} className="h-9 rounded-xl" style={{ width: w }} />)}
        </div>
        <div className="flex flex-1 gap-2 lg:justify-end">
          <Bone className="h-10 flex-1 rounded-xl lg:max-w-xs" />
          <Bone className="h-10 w-48 rounded-xl" />
        </div>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }, (_, i) => (
          <li key={i} className="widget h-full gap-4">
            <div className="flex items-start gap-4">
              <Bone className="h-[72px] w-[72px] shrink-0 rounded-xl" />
              <div className="flex-1 space-y-2">
                <Bone className="h-4 w-full" />
                <Bone className="h-4 w-2/3" />
                <Bone className="h-3 w-1/2" />
              </div>
            </div>
            <div className="mt-auto flex items-center justify-between">
              <Bone className="h-6 w-20" />
              <Bone className="h-6 w-24 rounded-full" />
            </div>
          </li>
        ))}
      </ul>
    </LoadingRegion>
  );
}

/** Listings list: one island with a row per draft. */
export function ListingsSkeleton() {
  return (
    <LoadingRegion label="Loading listings…">
      <HeadingSkeleton action />
      <div className="island overflow-hidden">
        <ul className="divide-y divide-border">
          {Array.from({ length: 5 }, (_, i) => (
            <li key={i} className="flex items-center gap-4 px-4 py-3.5 sm:px-5">
              <Bone className="h-[52px] w-[52px] shrink-0 rounded-xl" />
              <span className="flex-1 space-y-2">
                <Bone className="h-4 w-3/5" />
                <Bone className="h-3 w-2/5" />
              </span>
              <span className="hidden space-y-2 sm:block">
                <Bone className="ml-auto h-4 w-16" />
                <Bone className="h-3 w-20" />
              </span>
              <Bone className="h-6 w-20 rounded-full" />
            </li>
          ))}
        </ul>
      </div>
    </LoadingRegion>
  );
}

/** Product review: gallery on the left, details and data quality on the right. */
export function ReviewSkeleton() {
  return (
    <LoadingRegion label="Loading product…">
      <section className="space-y-2 px-1 pt-2">
        <Bone className="h-3 w-20" />
        <Bone className="h-7 w-2/3" />
        <Bone className="h-4 w-80 max-w-full" />
      </section>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="island p-3"><Bone className="aspect-square w-full rounded-2xl" /></div>
        <div className="space-y-3">
          <div className="widget space-y-3">
            <Bone className="h-4 w-20" />
            <Bone className="h-7 w-32" />
            <Bone className="h-4 w-full" />
            <Bone className="h-4 w-5/6" />
          </div>
          <div className="widget space-y-3">
            <Bone className="h-4 w-28" />
            {Array.from({ length: 4 }, (_, i) => <Bone key={i} className="h-1.5 w-full rounded-full" />)}
          </div>
        </div>
      </div>
    </LoadingRegion>
  );
}

/** Listing draft: content on the left, pricing and actions on the right. */
export function DraftSkeleton() {
  return (
    <LoadingRegion label="Loading listing…">
      <section className="space-y-2 px-1 pt-2">
        <Bone className="h-3 w-16" />
        <Bone className="h-7 w-40" />
        <Bone className="h-4 w-72 max-w-full" />
      </section>
      <div className="grid gap-3 lg:grid-cols-[minmax(0,7fr)_minmax(0,4fr)]">
        <div className="widget space-y-4">
          <Bone className="h-4 w-20" />
          <Bone className="h-11 w-full rounded-xl" />
          <Bone className="h-48 w-full rounded-xl" />
        </div>
        <div className="widget space-y-4">
          <Bone className="h-4 w-16" />
          <Bone className="h-12 w-full rounded-xl" />
          {Array.from({ length: 3 }, (_, i) => <Bone key={i} className="h-4 w-full" />)}
        </div>
      </div>
    </LoadingRegion>
  );
}
