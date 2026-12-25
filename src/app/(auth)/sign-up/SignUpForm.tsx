'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Loader2 } from 'lucide-react';

type Fields = 'name' | 'workspace' | 'email' | 'password' | 'inviteCode';

const FIELDS: Array<{ id: Fields; label: string; type: string; autoComplete: string; hint?: string }> = [
  { id: 'name', label: 'Your name', type: 'text', autoComplete: 'name' },
  { id: 'workspace', label: 'Workspace name', type: 'text', autoComplete: 'organization', hint: 'Your store or team name' },
  { id: 'email', label: 'Email', type: 'email', autoComplete: 'email' },
  { id: 'password', label: 'Password', type: 'password', autoComplete: 'new-password', hint: 'At least 8 characters' },
  { id: 'inviteCode', label: 'Invite code', type: 'text', autoComplete: 'off' },
];

export function SignUpForm() {
  const router = useRouter();
  const [values, setValues] = useState<Record<Fields, string>>({
    name: '',
    workspace: '',
    email: '',
    password: '',
    inviteCode: '',
  });
  const [errors, setErrors] = useState<Partial<Record<Fields, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErrors({});
    setFormError(null);
    try {
      const res = await fetch('/api/account/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        router.push(`/sign-in?registered=${encodeURIComponent(values.email.trim().toLowerCase())}`);
        return;
      }
      const details = (body.details ?? {}) as Partial<Record<Fields, string[]>>;
      setErrors(
        Object.fromEntries(Object.entries(details).map(([k, v]) => [k, Array.isArray(v) ? v[0] : String(v)])),
      );
      setFormError(body.error ?? 'Could not create the account.');
    } catch {
      setFormError('Network error. Check your connection and try again.');
    }
    setSubmitting(false);
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      {formError && (
        <p className="rounded-xl bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300" role="alert">
          {formError}
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {FIELDS.map((f) => (
          <div key={f.id} className={f.id === 'email' || f.id === 'password' || f.id === 'inviteCode' ? 'sm:col-span-2' : ''}>
            <label htmlFor={f.id} className="field-label">{f.label}</label>
            <input
              id={f.id}
              name={f.id}
              type={f.type}
              autoComplete={f.autoComplete}
              required
              minLength={f.id === 'password' ? 8 : undefined}
              className="field"
              aria-invalid={Boolean(errors[f.id])}
              aria-describedby={errors[f.id] ? `${f.id}-error` : f.hint ? `${f.id}-hint` : undefined}
              value={values[f.id]}
              onChange={(e) => setValues((v) => ({ ...v, [f.id]: e.target.value }))}
            />
            {errors[f.id] ? (
              <p id={`${f.id}-error`} className="field-error">{errors[f.id]}</p>
            ) : f.hint ? (
              <p id={`${f.id}-hint`} className="mt-1.5 text-xs text-muted-foreground">{f.hint}</p>
            ) : null}
          </div>
        ))}
      </div>
      <button type="submit" className="btn-primary h-11 w-full" disabled={submitting}>
        {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        {submitting ? 'Creating account…' : 'Create account'}
      </button>
      <p className="text-center text-sm text-muted-foreground">
        Already have an account?{' '}
        <Link href="/sign-in" className="font-medium text-accent hover:underline">Sign in</Link>
      </p>
    </form>
  );
}
