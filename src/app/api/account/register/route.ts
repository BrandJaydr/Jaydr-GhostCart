import { timingSafeEqual } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { z } from 'zod';
import { apiError, apiSuccess } from '@/lib/api/response';
import { hashPassword, MIN_PASSWORD_LENGTH } from '@/lib/auth/password';
import { createNotice } from '@/lib/notifications/create';

/**
 * POST /api/account/register
 *
 * Invite-only sign-up for test users. Creates a new workspace (tenant) with
 * its owner account. Sign-up is disabled unless SIGNUP_INVITE_CODE is set,
 * and the submitted code must match it.
 */
const RegisterSchema = z.object({
  name: z.string().trim().min(1, 'Your name is required').max(80),
  workspace: z.string().trim().min(1, 'Workspace name is required').max(80),
  email: z.string().trim().email('Enter a valid email address').max(254),
  password: z
    .string()
    .min(MIN_PASSWORD_LENGTH, `Use at least ${MIN_PASSWORD_LENGTH} characters`)
    .max(200),
  inviteCode: z.string().trim().min(1, 'Invite code is required'),
});

function codesMatch(submitted: string, expected: string): boolean {
  const a = Buffer.from(submitted);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  const expectedCode = process.env.SIGNUP_INVITE_CODE?.trim();
  if (!expectedCode) {
    return apiError('Sign-up is closed. Ask the GhostCart team for an account.', null, 403);
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError('Invalid JSON request body', null, 400);
  }

  const parsed = RegisterSchema.safeParse(body);
  if (!parsed.success) {
    return apiError('Please fix the highlighted fields', parsed.error.flatten().fieldErrors, 400);
  }

  const { name, workspace, email, password, inviteCode } = parsed.data;
  if (!codesMatch(inviteCode, expectedCode)) {
    return apiError('That invite code is not valid', { inviteCode: ['Invalid invite code'] }, 403);
  }

  try {
    const { db } = await import('@/lib/db/index');
    const hashed = await hashPassword(password);
    const created = await db.query<{ user_id: string; tenant_id: string }>(
      'SELECT * FROM auth_register($1, $2, $3, $4)',
      [email, hashed, name, workspace],
    );
    const row = created.rows?.[0];
    if (row) {
      // The welcome message is a nicety: it must never fail the sign-up.
      try {
        await createNotice({
          tenantId: row.tenant_id,
          userId: row.user_id,
          type: 'system',
          source: 'ghostcart',
          title: 'Welcome to GhostCart',
          body: 'Import your first product to see it here.',
          link: '/import',
        });
      } catch (err) {
        console.error('[api/account/register] welcome notice failed:', (err as Error).message);
      }
    }
    return apiSuccess({ email: email.toLowerCase() }, undefined, 201);
  } catch (err) {
    if ((err as { code?: string }).code === '23505') {
      return apiError('An account with this email already exists', { email: ['Already registered'] }, 409);
    }
    console.error('[api/account/register] error:', (err as Error).message);
    return apiError('Could not create the account right now', null, 500);
  }
}
