import { CheckCircle2 } from 'lucide-react';
import { BrandMark } from '@/components/layout/BrandMark';
import { ThemeToggle } from '@/components/layout/ThemeToggle';

const POINTS = [
  'Paste an AliExpress link to pull in the photos and variations',
  'Fix the title, cost and stock before anything is listed',
  'Set your price, then export a CSV for eBay’s bulk upload',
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
          className="island hidden p-10 lg:flex lg:flex-col"
        >
          <div className="flex items-center gap-3">
            <BrandMark size={40} />
            <span className="text-lg font-bold tracking-tight">GhostCart</span>
          </div>
          <div className="mt-auto pt-16">
            <p className="text-3xl font-semibold leading-tight tracking-tight text-balance">
              Import supplier products, check them, and export eBay-ready listings.
            </p>
            <ul className="mt-8 space-y-3">
              {POINTS.map((p) => (
                <li key={p} className="flex items-start gap-3 text-sm text-muted-foreground">
                  <CheckCircle2 className="mt-px h-4 w-4 shrink-0 text-accent" />
                  {p}
                </li>
              ))}
            </ul>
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
