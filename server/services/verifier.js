import dns from 'node:dns/promises';

const PLACEHOLDER_EMAILS = new Set([
  'your@email.com',
  'you@example.com',
  'email@example.com',
  'name@email.com',
  'user@example.com',
  'test@test.com',
  'info@example.com',
  'hello@example.com',
  'admin@example.com',
  'someone@example.com',
]);

const BAD_LOCAL_PARTS = new Set([
  'noreply',
  'no-reply',
  'donotreply',
  'do-not-reply',
  'mailer-daemon',
  'postmaster',
  'webmaster',
  'abuse',
  'your',
  'youremail',
  'example',
  'placeholder',
  'test',
  'demo',
  'sample',
  'sentry',
  'privacy',
  'dmca',
  'legal',
]);

const BAD_DOMAINS = new Set([
  'email.com',
  'example.com',
  'example.org',
  'example.net',
  'domain.com',
  'yourdomain.com',
  'mysite.com',
  'company.com',
  'test.com',
  'mailinator.com',
  'guerrillamail.com',
  'tempmail.com',
  '10minutemail.com',
  'yopmail.com',
  'wixpress.com',
  'sentry.io',
]);

const mxCache = new Map(); // domain -> { ok, records, checkedAt }
const MX_TTL_MS = 30 * 60 * 1000;

/**
 * Pre-send email deliverability guard:
 * Rejects placeholders, noreply/junk addresses, malformed addresses, and domains without valid MX records
 * so none of the 25 daily email slots are wasted on bounces.
 */
export async function verifyEmailDeliverable(rawEmail) {
  const email = String(rawEmail || '').trim().toLowerCase();
  if (!email || !/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email)) {
    return { ok: false, reason: 'Invalid email format' };
  }
  if (PLACEHOLDER_EMAILS.has(email)) {
    return { ok: false, reason: `Placeholder email skipped (${email})` };
  }

  const [local, domain] = email.split('@');
  if (!local || !domain || local.length < 2) {
    return { ok: false, reason: 'Invalid email local part' };
  }
  if (BAD_LOCAL_PARTS.has(local) || /^(no[-_.]?reply|do[-_.]?not[-_.]?reply)/i.test(local)) {
    return { ok: false, reason: `Non-replyable / junk email skipped (${email})` };
  }
  if (BAD_DOMAINS.has(domain) || /\.(png|jpg|jpeg|webp|svg|gif|css|js)$/i.test(domain)) {
    return { ok: false, reason: `Blocked / non-business domain (${domain})` };
  }

  const cached = mxCache.get(domain);
  if (cached && Date.now() - cached.checkedAt < MX_TTL_MS) {
    return cached.ok
      ? { ok: true, mx: cached.mx }
      : { ok: false, reason: `Domain ${domain} has no active mail (MX) server` };
  }

  try {
    const records = await dns.resolveMx(domain);
    const valid = Array.isArray(records) && records.some((r) => r?.exchange && r.exchange !== '.');
    const topMx = valid ? records.sort((a, b) => a.priority - b.priority)[0].exchange : '';
    mxCache.set(domain, { ok: valid, mx: topMx, checkedAt: Date.now() });
    if (!valid) {
      return { ok: false, reason: `Domain ${domain} has no active mail (MX) server` };
    }
    return { ok: true, mx: topMx };
  } catch (err) {
    // Only reject on definitive DNS non-existence (ENOTFOUND / ENODATA); allow through on transient timeout
    if (err?.code === 'ENOTFOUND' || err?.code === 'ENODATA' || err?.code === 'NOTFOUND') {
      mxCache.set(domain, { ok: false, mx: '', checkedAt: Date.now() });
      return { ok: false, reason: `Domain ${domain} cannot receive email (${err.code})` };
    }
    return { ok: true, mx: 'dns-timeout-fallback' };
  }
}
