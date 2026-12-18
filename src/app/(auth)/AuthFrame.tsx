import { CheckCircle2 } from 'lucide-react';
import { BrandMark } from '@/components/layout/BrandMark';
import { ThemeToggle } from '@/components/layout/ThemeToggle';

const POINTS = [
  'Import products from approved suppliers',
  'Review normalized data and pricing before use',
  'Generate editable listing drafts and export them',
];

/** Shared frame for sign-in / sign-up: brand island beside the form island. */
export function AuthFrame({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center p-3 sm:p-6">
      <div className="absolute right-4 top-4">
        <ThemeToggle />
      </div>
      <div className="grid w-full max-w-5xl gap-3 lg:grid-cols-[1.05fr_1fr]">
        <section
          aria-hidden="true"
          className="island relative hidden overflow-hidden p-10 lg:flex lg:flex-col"
        >
          <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-sky-500/20 blur-3xl" />
          <div className="pointer-events-none absolute -bottom-24 -left-16 h-72 w-72 rounded-full bg-violet-500/20 blur-3xl" />
          <div className="relative flex items-center gap-3">
            <BrandMark size={40} />
            <span className="text-lg font-bold tracking-tight">GhostCart</span>
          </div>
          <div className="relative mt-auto">
            <p className="text-3xl font-semibold leading-tight tracking-tight text-balance">
              From supplier catalog to marketplace listing, in one calm workspace.
            </p>
            <ul className="mt-8 space-y-3">
              {POINTS.map((p) => (
                <li key={p} className="flex items-center gap-3 text-sm text-muted-foreground">
                  <CheckCircle2 className="h-5 w-5 text-accent" />
                  {p}
                </li>
              ))}
            </ul>
            {/* Mini widget preview, echoing the dashboard's islands. */}
            <div className="mt-10 grid grid-cols-3 gap-3">
              {[
                ['Imported', '128'],
                ['Approved', '96'],
                ['Drafts', '41'],
              ].map(([label, value]) => (
                <div key={label} className="rounded-2xl border border-border bg-island-muted p-4">
                  <p className="text-xs text-muted-foreground">{label}</p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <main className="island flex flex-col justify-center p-6 sm:p-10">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <BrandMark size={36} />
            <span className="text-lg font-bold tracking-tight">GhostCart</span>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">{subtitle}</p>
          <div className="mt-8">{children}</div>
        </main>
      </div>
    </div>
  );
}
