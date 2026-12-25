import { beforeEach, describe, expect, it, vi } from 'vitest';

const sendMail = vi.fn();
const createTransport = vi.fn((_opts: unknown) => ({ sendMail: (...a: unknown[]) => sendMail(...a) }));
vi.mock('nodemailer', () => ({ default: { createTransport: (o: unknown) => createTransport(o) } }));

const { buildDigest, emailConfigured, sendEmail } = await import('@/lib/notifications/channels/email');

const BASE = 'https://app.ghostcart.example';

beforeEach(() => {
  sendMail.mockReset().mockResolvedValue({ messageId: 'x' });
  createTransport.mockClear();
  for (const k of ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'EMAIL_FROM']) delete process.env[k];
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('buildDigest', () => {
  const item = (n: number) => ({ title: `Notice ${n}`, link: `/selling?n=${n}` });

  it('says "1 thing" for one notice and "N things" for more', () => {
    expect(buildDigest([item(1)], BASE).subject).toBe('1 thing waiting in GhostCart');
    expect(buildDigest([item(1), item(2), item(3)], BASE).subject).toBe('3 things waiting in GhostCart');
  });

  it('lists the first ten and then "and K more"', () => {
    const d = buildDigest(Array.from({ length: 14 }, (_, i) => item(i + 1)), BASE);
    expect(d.subject).toBe('14 things waiting in GhostCart');
    expect(d.text).toContain('Notice 10');
    expect(d.text).not.toContain('Notice 11');
    expect(d.text).toContain('and 4 more');
    expect(d.html).toContain('and 4 more');
  });

  it('makes every link absolute and adds a settings footer', () => {
    const d = buildDigest([item(1)], `${BASE}/`);
    expect(d.text).toContain(`${BASE}/selling?n=1`);
    expect(d.html).toContain(`href="${BASE}/selling?n=1"`);
    expect(d.text).toContain(`${BASE}/settings`);
    expect(d.html).toContain(`href="${BASE}/settings"`);
  });

  it('points a missing or off-site link at the inbox', () => {
    const d = buildDigest(
      [
        { title: 'a', link: null },
        { title: 'b', link: 'https://evil.example/x' },
        { title: 'c', link: '//evil.example/x' },
      ],
      BASE,
    );
    expect(d.html).not.toContain('evil.example');
    expect(d.text).not.toContain('evil.example');
    // the three item lines are indented; the footer's own inbox link is not
    expect(d.text.match(new RegExp(`^ {2}${BASE}/notifications$`, 'gm'))).toHaveLength(3);
  });

  it('escapes titles in html and leaves text untouched', () => {
    const d = buildDigest([{ title: '<script>alert(1)</script> & "q"', link: null }], BASE);
    expect(d.html).not.toContain('<script>');
    expect(d.html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;q&quot;');
    expect(d.text).toContain('<script>alert(1)</script> & "q"');
  });

  it('cuts a long title at 120 characters', () => {
    const d = buildDigest([{ title: 'x'.repeat(300), link: null }], BASE);
    expect(d.text).toContain('x'.repeat(119) + '…');
    expect(d.text).not.toContain('x'.repeat(121));
  });
});

describe('emailConfigured', () => {
  it('needs both SMTP_HOST and EMAIL_FROM', () => {
    expect(emailConfigured()).toBe(false);
    process.env.SMTP_HOST = 'smtp.example.test';
    expect(emailConfigured()).toBe(false);
    process.env.EMAIL_FROM = 'GhostCart <no-reply@example.test>';
    expect(emailConfigured()).toBe(true);
  });
});

describe('sendEmail', () => {
  const msg = { subject: 's', text: 't', html: '<p>h</p>' };

  it('does nothing and reports false when SMTP is not set up', async () => {
    await expect(sendEmail('a@example.test', msg)).resolves.toBe(false);
    expect(createTransport).not.toHaveBeenCalled();
  });

  it('sends through the configured server, with auth only when a user is set', async () => {
    process.env.SMTP_HOST = 'smtp.example.test';
    process.env.EMAIL_FROM = 'GhostCart <no-reply@example.test>';
    await expect(sendEmail('a@example.test', msg)).resolves.toBe(true);
    expect(createTransport.mock.calls[0][0]).toMatchObject({ host: 'smtp.example.test', port: 587, secure: false });
    expect((createTransport.mock.calls[0][0] as { auth?: unknown }).auth).toBeUndefined();
    expect(sendMail).toHaveBeenCalledWith({ from: 'GhostCart <no-reply@example.test>', to: 'a@example.test', ...msg });

    process.env.SMTP_USER = 'u';
    process.env.SMTP_PASS = 'p';
    await sendEmail('a@example.test', msg);
    expect((createTransport.mock.calls[1][0] as { auth: unknown }).auth).toEqual({ user: 'u', pass: 'p' });
  });

  it('uses a secure connection on port 465', async () => {
    process.env.SMTP_HOST = 'smtp.example.test';
    process.env.EMAIL_FROM = 'x@example.test';
    process.env.SMTP_PORT = '465';
    await sendEmail('a@example.test', msg);
    expect(createTransport.mock.calls[0][0]).toMatchObject({ port: 465, secure: true });
  });

  it('reports false instead of throwing when the server refuses', async () => {
    process.env.SMTP_HOST = 'smtp.example.test';
    process.env.EMAIL_FROM = 'x@example.test';
    sendMail.mockRejectedValue(new Error('550 mailbox unavailable'));
    await expect(sendEmail('a@example.test', msg)).resolves.toBe(false);
  });
});
