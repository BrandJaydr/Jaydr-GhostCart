import { getServerSession } from 'next-auth/next';
import { redirect } from 'next/navigation';
import { authOptions } from '@/lib/auth/config';
import { AppShell } from '@/components/layout/AppShell';
import { ToastProvider } from '@/components/layout/ToastProvider';
import { NotificationsProvider } from '@/components/notifications/NotificationsProvider';

export default async function DashboardLayout({ children }: { readonly children: React.ReactNode }) {
  const session = await getServerSession(authOptions);

  if (!session?.user?.tenantId) {
    redirect('/sign-in');
  }

  const email = session.user.email ?? '';
  const user = {
    name: session.user.name ?? email.split('@')[0] ?? 'Account',
    email,
    workspaceName: session.user.workspaceName ?? 'My workspace',
  };

  return (
    <ToastProvider>
      <NotificationsProvider>
        <AppShell user={user}>{children}</AppShell>
      </NotificationsProvider>
    </ToastProvider>
  );
}
