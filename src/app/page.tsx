import { redirect } from 'next/navigation';

/** Root page — the dashboard is home. Middleware sends signed-out visitors to /sign-in. */
export default function RootPage() {
  redirect('/dashboard');
}
