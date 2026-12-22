import { beforeEach, describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-22T12:00:00.000Z');
const TENANT = '00000000-0000-0000-0000-000000000001';
const min = (m: number) => new Date(NOW.getTime() - m * 60_000);

interface Row {
  id: string; user_id: string; type: string; title: string; link: string | null;
  updated_at: Date; read_at: Date | null; dismissed_at: Date | null; emailed_at: Date | null;
  group_key?: string | null;
}
interface User { id: string; email: string; last_seen_at: Date | null; channels: unknown; email_enabled: boolean; last_digest_at: Date | null }

let users: User[] = [];
let rows: Row[] = [];
let queries: string[] = [];
/** The workspace as the nudge sees it. */
let tenant = { createdAt: min(0), hasEbay: false, nudge: false };
const createNotice = vi.fn();
const poolQuery = vi.fn();

const waiting = (r: Row, userId: string, types: string[]) =>
  r.user_id === userId && !r.read_at && !r.dismissed_at && !r.emailed_at && types.includes(r.type);

/** Just enough SQL to honour the claim statements the way Postgres would. */
vi.mock('@/lib/notifications/create', () => ({
  createNotice: async (...a: unknown[]) => {
    createNotice(...a);
    tenant.nudge = true;
    return [];
  },
}));

vi.mock('@/lib/db/index', () => ({
  db: { query: (...a: unknown[]) => poolQuery(...a) },
  withTenant: async (_t: string, fn: (c: unknown) => unknown) =>
    fn({
      query: async (sql: string, params: unknown[] = []) => {
        queries.push(sql);
        if (sql.includes('JOIN notification_prefs')) {
          const list = users.filter((u) => u.email_enabled).map((u) => ({ ...u }));
          return { rows: list, rowCount: list.length };
        }
        if (sql.includes('min(updated_at)')) {
          const [userId, types] = params as [string, string[]];
          const times = rows.filter((r) => waiting(r, userId, types)).map((r) => r.updated_at.getTime());
          return { rows: [{ oldest: times.length ? new Date(Math.min(...times)) : null }], rowCount: 1 };
        }
        if (sql.includes("interval '60 minutes'")) {
          const [userId, now] = params as [string, Date];
          const u = users.find((x) => x.id === userId)!;
          if (u.last_digest_at && u.last_digest_at.getTime() >= now.getTime() - 3_600_000) return { rows: [], rowCount: 0 };
          u.last_digest_at = now;
          return { rows: [{ '?column?': 1 }], rowCount: 1 };
        }
        if (sql.includes('UPDATE notification_prefs SET last_digest_at')) {
          const [userId, value] = params as [string, Date | null];
          users.find((x) => x.id === userId)!.last_digest_at = value;
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('UPDATE notifications SET emailed_at = $2')) {
          const [userId, now, types] = params as [string, Date, string[]];
          const hit = rows.filter((r) => waiting(r, userId, types) && r.updated_at.getTime() < now.getTime() - 600_000).slice(0, 50);
          for (const r of hit) r.emailed_at = now;
          return { rows: hit.map((r) => ({ id: r.id, title: r.title, link: r.link })), rowCount: hit.length };
        }
        if (sql.includes('pg_advisory_xact_lock')) return { rows: [], rowCount: 1 };
        if (sql.includes('DELETE FROM notifications')) {
          const [now] = params as [Date];
          const keep = rows.filter(
            (r) => !(r.read_at && r.read_at.getTime() < now.getTime() - 90 * 86_400_000 && r.group_key !== 'nudge-connect-ebay'),
          );
          const deleted = rows.length - keep.length;
          rows = keep;
          return { rows: [], rowCount: deleted };
        }
        if (sql.includes('FROM tenants t')) {
          const [, now] = params as [string, Date];
          const due = tenant.createdAt.getTime() < now.getTime() - 86_400_000 && !tenant.hasEbay && !tenant.nudge;
          return { rows: due ? [{ '?column?': 1 }] : [], rowCount: due ? 1 : 0 };
        }
        if (sql.includes('emailed_at = NULL')) {
          const [ids] = params as [string[]];
          for (const r of rows) if (ids.includes(r.id)) r.emailed_at = null;
          return { rows: [], rowCount: ids.length };
        }
        return { rows: [], rowCount: 0 };
      },
    }),
}));

const { runDelivery, runAllDeliveries } = await import('@/lib/notifications/deliver');

const user = (over: Partial<User> = {}): User => ({
  id: 'u1', email: 'sam@example.test', last_seen_at: null, channels: null, email_enabled: true, last_digest_at: null, ...over,
});
const row = (id: string, ageMin: number, over: Partial<Row> = {}): Row => ({
  id, user_id: 'u1', type: 'order', title: `Title ${id}`, link: '/selling', updated_at: min(ageMin),
  read_at: null, dismissed_at: null, emailed_at: null, ...over,
});

const sendEmail = vi.fn();
const deps = () => ({ sendEmail: (...a: unknown[]) => sendEmail(...a) as Promise<boolean> });

beforeEach(() => {
  users = [user()];
  rows = [];
  queries = [];
  tenant = { createdAt: NOW, hasEbay: false, nudge: false };
  createNotice.mockClear();
  poolQuery.mockReset();
  sendEmail.mockReset().mockResolvedValue(true);
  process.env.SMTP_HOST = 'smtp.example.test';
  process.env.EMAIL_FROM = 'x@example.test';
  process.env.NEXTAUTH_URL = 'https://app.ghostcart.example';
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('runDelivery: email digest', () => {
  it('sends an idle user one email listing every old unread notice', async () => {
    rows = [row('a', 30), row('b', 20)];
    const r = await runDelivery(TENANT, NOW, deps());
    expect(r).toEqual({ emails: 1, whatsapp: 0, nudges: 0, purged: 0 });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const [to, msg] = sendEmail.mock.calls[0];
    expect(to).toBe('sam@example.test');
    expect(msg.subject).toBe('2 things waiting in GhostCart');
    expect(msg.text).toContain('Title a');
    expect(msg.text).toContain('Title b');
    expect(msg.text).toContain('https://app.ghostcart.example/selling');
    expect(rows.every((x) => x.emailed_at)).toBe(true);
    expect(users[0].last_digest_at).toEqual(NOW);
  });

  it('leaves a user alone who was active a minute ago', async () => {
    users = [user({ last_seen_at: min(1) })];
    rows = [row('a', 30)];
    expect((await runDelivery(TENANT, NOW, deps())).emails).toBe(0);
    expect(sendEmail).not.toHaveBeenCalled();
    expect(rows[0].emailed_at).toBeNull();
  });

  it('emails a user who has been away more than ten minutes', async () => {
    users = [user({ last_seen_at: min(11) })];
    rows = [row('a', 30)];
    expect((await runDelivery(TENANT, NOW, deps())).emails).toBe(1);
  });

  it('sends at most one email an hour per user', async () => {
    users = [user({ last_digest_at: min(30) })];
    rows = [row('a', 30)];
    expect((await runDelivery(TENANT, NOW, deps())).emails).toBe(0);
    users[0].last_digest_at = min(61);
    expect((await runDelivery(TENANT, NOW, deps())).emails).toBe(1);
  });

  it('leaves a notice younger than ten minutes for next time, without using up the hour', async () => {
    rows = [row('young', 5)];
    expect((await runDelivery(TENANT, NOW, deps())).emails).toBe(0);
    expect(users[0].last_digest_at).toBeNull();

    rows = [row('old', 30), row('young', 5)];
    await runDelivery(TENANT, NOW, deps());
    expect(sendEmail.mock.calls[0][1].text).toContain('Title old');
    expect(sendEmail.mock.calls[0][1].text).not.toContain('Title young');
    expect(rows.find((x) => x.id === 'young')!.emailed_at).toBeNull();
  });

  it('skips read, dismissed and already-emailed notices', async () => {
    rows = [row('read', 30, { read_at: min(5) }), row('gone', 30, { dismissed_at: min(5) }), row('sent', 30, { emailed_at: min(40) })];
    expect((await runDelivery(TENANT, NOW, deps())).emails).toBe(0);
  });

  it('sends nothing when the user has email switched off', async () => {
    users = [user({ email_enabled: false })];
    rows = [row('a', 30)];
    expect((await runDelivery(TENANT, NOW, deps())).emails).toBe(0);
  });

  it('only includes types the user wants by email', async () => {
    users = [user({ channels: { order: { email: false } } })];
    rows = [row('order', 30, { type: 'order' }), row('price', 30, { type: 'price' }), row('system', 30, { type: 'system' })];
    await runDelivery(TENANT, NOW, deps());
    const text = sendEmail.mock.calls[0][1].text as string;
    expect(text).toContain('Title price');
    expect(text).not.toContain('Title order');
    expect(text).not.toContain('Title system'); // system is in-app only by default
  });

  it('sends one email in total when two runs overlap', async () => {
    rows = [row('a', 30)];
    const [r1, r2] = await Promise.all([runDelivery(TENANT, NOW, deps()), runDelivery(TENANT, NOW, deps())]);
    expect(r1.emails + r2.emails).toBe(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it('puts everything back when sending fails, so the next run retries', async () => {
    rows = [row('a', 30)];
    sendEmail.mockResolvedValueOnce(false);
    expect((await runDelivery(TENANT, NOW, deps())).emails).toBe(0);
    expect(rows[0].emailed_at).toBeNull();
    expect(users[0].last_digest_at).toBeNull();

    expect((await runDelivery(TENANT, NOW, deps())).emails).toBe(1);
    expect(rows[0].emailed_at).toEqual(NOW);
  });

  it('treats a thrown send the same as a failed one', async () => {
    users = [user({ last_digest_at: min(120) })];
    rows = [row('a', 30)];
    sendEmail.mockRejectedValueOnce(new Error('socket hang up'));
    await expect(runDelivery(TENANT, NOW, deps())).resolves.toMatchObject({ emails: 0 });
    expect(rows[0].emailed_at).toBeNull();
    expect(users[0].last_digest_at).toEqual(min(120));
  });

  it('does nothing and does not throw when email is not set up', async () => {
    delete process.env.SMTP_HOST;
    rows = [row('a', 30)];
    await expect(runDelivery(TENANT, NOW)).resolves.toEqual({ emails: 0, whatsapp: 0, nudges: 0, purged: 0 });
    expect(queries.filter((q) => q.includes('JOIN notification_prefs'))).toHaveLength(0);
    expect(rows[0].emailed_at).toBeNull();
  });
});

describe('runDelivery: retention', () => {
  it('deletes read notices older than 90 days, keeps newer ones and any unread one', async () => {
    const daysAgo = (d: number) => min(d * 1440);
    rows = [
      row('old-read', 1, { read_at: daysAgo(91) }),
      row('recent-read', 1, { read_at: daysAgo(89) }),
      row('ancient-unread', 200 * 1440, { read_at: null, emailed_at: daysAgo(199) }),
    ];
    const r = await runDelivery(TENANT, NOW, deps());
    expect(r.purged).toBe(1);
    expect(rows.map((x) => x.id).sort()).toEqual(['ancient-unread', 'recent-read']);
  });

  it('keeps the Connect-eBay nudge even after it was read long ago, so it is never posted twice', async () => {
    rows = [row('nudge', 1, { read_at: min(100 * 1440), group_key: 'nudge-connect-ebay' })];
    expect((await runDelivery(TENANT, NOW, deps())).purged).toBe(0);
    expect(rows).toHaveLength(1);
  });

  it('still purges when email is not set up', async () => {
    delete process.env.SMTP_HOST;
    rows = [row('old-read', 1, { read_at: min(91 * 1440) })];
    expect((await runDelivery(TENANT, NOW)).purged).toBe(1);
  });
});

describe('runDelivery: Connect-eBay nudge', () => {
  it('posts the nudge once for a workspace older than a day with no eBay connection', async () => {
    tenant = { createdAt: min(2 * 1440), hasEbay: false, nudge: false };
    const first = await runDelivery(TENANT, NOW, deps());
    expect(first.nudges).toBe(1);
    expect(createNotice).toHaveBeenCalledTimes(1);
    expect(createNotice).toHaveBeenCalledWith(
      expect.objectContaining({
        tenantId: TENANT,
        type: 'system',
        source: 'ghostcart',
        title: 'Connect your eBay account',
        link: '/selling',
        groupKey: 'nudge-connect-ebay',
      }),
    );
    expect((await runDelivery(TENANT, NOW, deps())).nudges).toBe(0);
    expect(createNotice).toHaveBeenCalledTimes(1);
  });

  it('waits for a workspace younger than a day', async () => {
    tenant = { createdAt: min(12 * 60), hasEbay: false, nudge: false };
    expect((await runDelivery(TENANT, NOW, deps())).nudges).toBe(0);
    expect(createNotice).not.toHaveBeenCalled();
  });

  it('does not nudge a workspace that already connected eBay', async () => {
    tenant = { createdAt: min(5 * 1440), hasEbay: true, nudge: false };
    expect((await runDelivery(TENANT, NOW, deps())).nudges).toBe(0);
  });

  it('serialises concurrent checks so two overlapping runs post one nudge', async () => {
    tenant = { createdAt: min(2 * 1440), hasEbay: false, nudge: false };
    await Promise.all([runDelivery(TENANT, NOW, deps()), runDelivery(TENANT, NOW, deps())]);
    expect(queries.some((q) => q.includes('pg_advisory_xact_lock'))).toBe(true);
  });
});

describe('runAllDeliveries', () => {
  const run = vi.fn();
  beforeEach(() => run.mockReset());

  it('runs every workspace the database says is due and sums the results', async () => {
    poolQuery.mockResolvedValue({ rows: [{ tenant_id: 't1' }, { tenant_id: 't2' }] });
    run.mockResolvedValueOnce({ emails: 1, whatsapp: 0, nudges: 1, purged: 2 });
    run.mockResolvedValueOnce({ emails: 2, whatsapp: 1, nudges: 0, purged: 0 });
    const r = await runAllDeliveries(NOW, { run });
    expect(poolQuery.mock.calls[0][0]).toContain('notification_tenants_due()');
    expect(r).toEqual({ tenants: 2, emails: 3, whatsapp: 1, nudges: 1, purged: 2 });
    expect(run).toHaveBeenNthCalledWith(1, 't1', NOW);
    expect(run).toHaveBeenNthCalledWith(2, 't2', NOW);
  });

  it('keeps going when one workspace throws', async () => {
    poolQuery.mockResolvedValue({ rows: [{ tenant_id: 't1' }, { tenant_id: 't2' }] });
    run.mockRejectedValueOnce(new Error('boom'));
    run.mockResolvedValueOnce({ emails: 2, whatsapp: 0, nudges: 0, purged: 1 });
    const r = await runAllDeliveries(NOW, { run });
    expect(run).toHaveBeenCalledTimes(2);
    expect(r).toEqual({ tenants: 2, emails: 2, whatsapp: 0, nudges: 0, purged: 1 });
  });

  it('returns zeros when nothing is due', async () => {
    poolQuery.mockResolvedValue({ rows: [] });
    expect(await runAllDeliveries(NOW, { run })).toEqual({ tenants: 0, emails: 0, whatsapp: 0, nudges: 0, purged: 0 });
  });

  it('returns zeros, without throwing, when the due list cannot be read', async () => {
    poolQuery.mockRejectedValue(new Error('db down'));
    expect(await runAllDeliveries(NOW, { run })).toEqual({ tenants: 0, emails: 0, whatsapp: 0, nudges: 0, purged: 0 });
  });
});
