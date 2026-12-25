import type { Metadata } from 'next';
import Link from 'next/link';
import { AuthFrame } from '../AuthFrame';
import { SignUpForm } from './SignUpForm';

export const metadata: Metadata = {
  title: 'Create account',
};

export const dynamic = 'force-dynamic';

export default function SignUpPage() {
  const open = Boolean(process.env.SIGNUP_INVITE_CODE);
  return (
    <AuthFrame
      title="Create your workspace"
      subtitle={open ? 'You’ll need the invite code you were given.' : 'Sign-up is invite-only right now.'}
    >
      {open ? (
        <SignUpForm />
      ) : (
        <p className="text-sm text-muted-foreground">
          Ask the GhostCart team for an account, then{' '}
          <Link href="/sign-in" className="font-medium text-accent hover:underline">sign in</Link>.
        </p>
      )}
    </AuthFrame>
  );
}
