import { CheckCircle2, CircleDashed, Clock, Send, XCircle, AlertTriangle, FileEdit } from 'lucide-react';

/**
 * Status shown as text + color + icon (never color alone), for products'
 * review state and listings' lifecycle state.
 */
const STATUS: Record<string, { label: string; className: string; icon: typeof Clock }> = {
  pending_review: { label: 'Needs review', className: 'bg-amber-500/10 text-amber-700 dark:text-amber-300', icon: Clock },
  approved: { label: 'Approved', className: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300', icon: CheckCircle2 },
  rejected: { label: 'Rejected', className: 'bg-red-500/10 text-red-700 dark:text-red-300', icon: XCircle },
  draft: { label: 'Draft', className: 'bg-slate-500/10 text-slate-700 dark:text-slate-300', icon: FileEdit },
  ready_for_review: { label: 'Ready', className: 'bg-sky-500/10 text-sky-700 dark:text-sky-300', icon: CheckCircle2 },
  queued: { label: 'Queued', className: 'bg-violet-500/10 text-violet-700 dark:text-violet-300', icon: CircleDashed },
  submitted: { label: 'Submitted', className: 'bg-violet-500/10 text-violet-700 dark:text-violet-300', icon: Send },
  published: { label: 'Published', className: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300', icon: CheckCircle2 },
  failed: { label: 'Failed', className: 'bg-red-500/10 text-red-700 dark:text-red-300', icon: AlertTriangle },
};

export function statusLabel(status: string): string {
  return STATUS[status]?.label ?? status.replace(/_/g, ' ');
}

export function StatusPill({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status.replace(/_/g, ' '), className: 'bg-slate-500/10 text-slate-600', icon: CircleDashed };
  const Icon = s.icon;
  return (
    <span className={`pill ${s.className}`}>
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      {s.label}
    </span>
  );
}
