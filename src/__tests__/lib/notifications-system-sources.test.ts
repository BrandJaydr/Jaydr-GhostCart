import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const createNotice = vi.fn();
vi.mock('@/lib/notifications/create', () => ({ createNotice: (...a: unknown[]) => createNotice(...a) }));
const dbQuery = vi.fn();
vi.mock('@/lib/db/index', () => ({ db: { query: (...a: unknown[]) => dbQuery(...a) } }));
vi.mock('@/lib/auth/password', () => ({ hashPassword: async () => 'hashed', MIN_PASSWORD_LENGTH: 8 }));

const register = await import('@/app/api/account/register/route');
const { notify } = await import('@/lib/alerts/index');

const TENANT = '00000000-0000-0000-0000-0000000000aa';
const USER = '11111111-1111-1111-1111-1111111111aa';

const signup = () =>
  new NextRequest('http://localhost/api/account/register', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Sam Seller',
      workspace: 'Sam Goods',
      email: 'sam@example.com',
      password: 'a-long-enough-password',
      inviteCode: 'let-me-in',
    }),
  });

beforeEach(() => {
  process.env.SIGNUP_INVITE_CODE = 'let-me-in';
  createNotice.mockReset().mockResolvedValue([]);
  dbQuery.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('welcome notice', () => {
  it('is posted for the new user after registration', async () => {
    dbQuery.mockResolvedValue({ rows: [{ user_id: USER, tenant_id: TENANT }], rowCount: 1 });
    const res = await register.POST(signup());
    expect(res.status).toBe(201);
    expect(createNotice).toHaveBeenCalledTimes(1);
    expect(createNotice).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: TENANT,
        userId: USER,
        type: 'system',
        source: 'ghostcart',
        title: 'Welcome to GhostCart',
        body: 'Import your first product to see it here.',
        link: '/import',
      }),
    );
  });

  it('does not stop registration when the notice cannot be posted', async () => {
    dbQuery.mockResolvedValue({ rows: [{ user_id: USER, tenant_id: TENANT }], rowCount: 1 });
    createNotice.mockRejectedValue(new Error('inbox down'));
    expect((await register.POST(signup())).status).toBe(201);
  });
});

describe('alert mirroring', () => {
  const alert = { tenantId: TENANT, alertType: 'job.failed', message: 'Import job failed for good' };
  beforeEach(() => dbQuery.mockResolvedValue({ rows: [{ id: 'alert-1' }], rowCount: 1 }));

  it('mirrors a critical alert as an important system notice', async () => {
    await notify({ ...alert, severity: 'critical' }, { providers: [] });
    expect(createNotice).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: TENANT,
        type: 'system',
        severity: 'important',
        source: 'ghostcart',
        title: 'Import job failed for good',
        link: '/notifications',
        groupKey: 'alert:job.failed',
      }),
    );
  });

  it('keeps info alerts at info and warnings important', async () => {
    await notify({ ...alert, severity: 'info' }, { providers: [] });
    expect(createNotice.mock.calls.at(-1)![0].severity).toBe('info');
    await notify({ ...alert, severity: 'warning' }, { providers: [] });
    expect(createNotice.mock.calls.at(-1)![0].severity).toBe('important');
  });

  it('does not mirror an alert that belongs to no workspace', async () => {
    await notify({ alertType: 'x', severity: 'critical', message: 'platform-wide' }, { providers: [] });
    expect(createNotice).not.toHaveBeenCalled();
  });

  it('returns the alert id even when the notice cannot be posted', async () => {
    createNotice.mockRejectedValue(new Error('inbox down'));
    await expect(notify({ ...alert, severity: 'critical' }, { providers: [] })).resolves.toBe('alert-1');
  });
});
