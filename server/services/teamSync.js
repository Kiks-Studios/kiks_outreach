import { db, getAllSettings } from '../db.js';

function normalizeClaimKeys({ domain = '', email = '', phone = '' }) {
  const keys = [];
  const d = String(domain || '').trim().toLowerCase().replace(/^www\./, '');
  const e = String(email || '').trim().toLowerCase();
  const p = String(phone || '').replace(/\D+/g, '');
  if (d) keys.push(`domain:${d}`);
  if (e) keys.push(`email:${e}`);
  if (p.length >= 10) keys.push(`phone:${p}`);
  return keys;
}

/** Local claim registry exposed to teammates via /api/team/claim & /api/team/claimed */
export function listLocalClaims() {
  return db
    .prepare('SELECT claim_key, claimed_by, claimed_at FROM team_claims ORDER BY claimed_at DESC LIMIT 2000')
    .all();
}

export function claimKeysLocally(keys = [], claimedBy = 'Kiks Team') {
  const check = db.prepare('SELECT claimed_by, claimed_at FROM team_claims WHERE claim_key = ?');
  const insert = db.prepare(
    'INSERT OR IGNORE INTO team_claims (claim_key, claimed_by) VALUES (?, ?)'
  );

  for (const key of keys) {
    const existing = check.get(key);
    if (existing && existing.claimed_by.toLowerCase() !== claimedBy.toLowerCase()) {
      return {
        allowed: false,
        conflictKey: key,
        claimedBy: existing.claimed_by,
        claimedAt: existing.claimed_at,
      };
    }
  }

  for (const key of keys) {
    insert.run(key, claimedBy);
  }
  return { allowed: true };
}

/**
 * Checks local DB + optional shared Team Sync Hub (team_sync_url) before contacting a lead
 * so two Kiks Studios teammates never message the exact same founder twice.
 */
export async function checkAndClaimForTeam({ domain = '', email = '', phone = '' }) {
  const settings = getAllSettings();
  const me = (settings.sender_name || settings.from_email || 'Kiks Member').trim();
  const keys = normalizeClaimKeys({ domain, email, phone });
  if (keys.length === 0) return { allowed: true };

  // 1. Check & record in local claims table
  const localRes = claimKeysLocally(keys, me);
  if (!localRes.allowed) return localRes;

  // 2. If team_sync_url is configured, coordinate across teammates
  const hubUrl = (settings.team_sync_url || '').trim().replace(/\/+$/, '');
  if (!hubUrl) return { allowed: true };

  try {
    const pin = (settings.team_sync_pin || '').trim();
    const res = await fetch(`${hubUrl}/api/team/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(pin ? { 'X-Access-Pin': pin } : {}),
      },
      body: JSON.stringify({ keys, claimedBy: me }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return { allowed: true }; // fail-open if hub offline
    const data = await res.json();
    if (data && data.allowed === false) {
      return {
        allowed: false,
        conflictKey: data.conflictKey,
        claimedBy: data.claimedBy,
      };
    }
    return { allowed: true };
  } catch {
    return { allowed: true };
  }
}
