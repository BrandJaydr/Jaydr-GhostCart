import { NextResponse, type NextRequest } from 'next/server';
import { getToken } from 'next-auth/jwt';

/**
 * Authentication gate for every page and API route.
 *
 * - Public: sign-in/sign-up pages, NextAuth's own routes, account registration,
 *   the health check, the eBay webhook (which verifies its own signature) and
 *   the browser-alerts service worker (a static script the browser fetches itself) and
 *   the background jobs (called by a cron ping; they check their own bearer token).
 * - Platform-wide controls (feature flags, beta users, global repricing pause)
 *   are limited to the emails in ADMIN_EMAILS.
 * - Everything else needs a session that carries a tenant. Unauthenticated
 *   API calls get a JSON 401; pages redirect to /sign-in.
 */
const PUBLIC_PATHS = [
  '/sign-in',
  '/sign-up',
  '/api/auth',
  '/api/account/register',
  '/api/health',
  '/api/ebay/webhook',
  '/sw.js',
  '/api/notifications/deliver',
  '/api/cron/tick',
];

const ADMIN_PATHS = ['/api/admin', '/api/repricing/pause'];

function matches(pathname: string, prefixes: string[]): boolean {
  return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

function adminEmails(): string[] {
  return (process.env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (matches(pathname, PUBLIC_PATHS)) return NextResponse.next();

  const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
  const isApi = pathname.startsWith('/api/');

  if (!token?.tenantId) {
    if (isApi) {
      return NextResponse.json({ status: 'error', error: 'Unauthorized' }, { status: 401 });
    }
    const signIn = new URL('/sign-in', req.url);
    if (pathname !== '/') signIn.searchParams.set('callbackUrl', pathname + req.nextUrl.search);
    return NextResponse.redirect(signIn);
  }

  if (matches(pathname, ADMIN_PATHS)) {
    const email = typeof token.email === 'string' ? token.email.toLowerCase() : '';
    if (!email || !adminEmails().includes(email)) {
      return NextResponse.json({ status: 'error', error: 'Forbidden' }, { status: 403 });
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|icon.svg|.*\\.(?:png|jpg|jpeg|svg|webp|ico)$).*)'],
};
