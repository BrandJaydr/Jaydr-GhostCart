import type { Metadata } from 'next';
import { getServerSession } from 'next-auth/next';
import { redirect } from 'next/navigation';
import SignInForm from '@/components/SignInForm';
import { authOptions } from '@/lib/auth/config';
import { AuthFrame } from '../AuthFrame';

export const metadata: Metadata = {
  title: 'Sign in',
};

export default async function SignInPage({
  searchParams,
}: {
  searchParams: { callbackUrl?: string; registered?: string };
}) {
  const session = await getServerSession(authOptions);
  if (session?.user?.tenantId) redirect('/dashboard');

  // Only same-site paths are allowed as a post-login destination.
  const callbackUrl =
    searchParams.callbackUrl?.startsWith('/') && !searchParams.callbackUrl.startsWith('//')
      ? searchParams.callbackUrl
      : '/dashboard';

  return (
    <AuthFrame title="Welcome back" subtitle="Sign in to your GhostCart workspace.">
      <SignInForm
        callbackUrl={callbackUrl}
        registeredEmail={searchParams.registered}
        signUpOpen={Boolean(process.env.SIGNUP_INVITE_CODE)}
      />
    </AuthFrame>
  );
}
