import crypto from 'node:crypto';
import { db } from '../db.js';

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { hash, salt };
}

function verifyPassword(password, expectedHash, salt) {
  try {
    const derived = crypto.scryptSync(String(password), salt, 64);
    const expected = Buffer.from(expectedHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function sanitizeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    name: row.name,
    email: row.email || '',
    role: row.role || 'member',
    active: Boolean(row.active),
    last_login_at: row.last_login_at || '',
    created_at: row.created_at || '',
  };
}

/** Ensure at least one Admin account exists so Bhumith can always sign in immediately */
export function ensureDefaultAdmin() {
  const count = db.prepare('SELECT COUNT(*) AS c FROM users').get()?.c || 0;
  if (count > 0) return;
  const initialPassword = (process.env.ADMIN_PASSWORD || 'kiksadmin').trim();
  const { hash, salt } = hashPassword(initialPassword);
  db.prepare(
    `INSERT INTO users (username, name, email, password_hash, salt, role, active)
     VALUES ('bhumith', 'D Bhumith', 'bhumith@kiksstudios.com', ?, ?, 'admin', 1)`
  ).run(hash, salt);
}

export function logUserActivity(user, action, details = '') {
  try {
    const userId = user?.id || null;
    const username = user?.username || 'system';
    db.prepare(
      `INSERT INTO user_activity (user_id, username, action, details)
       VALUES (?, ?, ?, ?)`
    ).run(userId, username, String(action || 'action'), String(details || '').slice(0, 500));
  } catch {
    // non-fatal audit write
  }
}

export function createUser({ username, name, email = '', password, role = 'member' }) {
  const cleanUser = String(username || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '');
  const cleanName = String(name || cleanUser).trim();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanPass = String(password || '');
  const cleanRole = role === 'admin' ? 'admin' : 'member';

  if (cleanUser.length < 3) {
    throw new Error('Username must be at least 3 characters (letters, numbers, ., _, -).');
  }
  if (cleanPass.length < 4) {
    throw new Error('Password must be at least 4 characters.');
  }

  const existing = db.prepare('SELECT id FROM users WHERE lower(username) = ?').get(cleanUser);
  if (existing) {
    throw new Error(`Username "${cleanUser}" is already taken.`);
  }

  const { hash, salt } = hashPassword(cleanPass);
  const res = db
    .prepare(
      `INSERT INTO users (username, name, email, password_hash, salt, role, active)
       VALUES (?, ?, ?, ?, ?, ?, 1)`
    )
    .run(cleanUser, cleanName, cleanEmail, hash, salt, cleanRole);

  return sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(res.lastInsertRowid));
}

export function createSessionForUser(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  db.prepare(`INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)`).run(
    token,
    userId,
    expiresAt
  );
  db.prepare(`UPDATE users SET last_login_at = datetime('now') WHERE id = ?`).run(userId);
  return { token, expiresAt };
}

export function authenticateUser({ login, password, requireAdminRole = false }) {
  const key = String(login || '').trim().toLowerCase();
  if (!key || !password) {
    throw new Error('Enter both username/email and password.');
  }
  const row = db
    .prepare('SELECT * FROM users WHERE lower(username) = ? OR lower(email) = ? LIMIT 1')
    .get(key, key);
  if (!row || !verifyPassword(password, row.password_hash, row.salt)) {
    throw new Error('Invalid username or password.');
  }
  if (!row.active) {
    throw new Error('This account has been disabled by an admin.');
  }
  if (requireAdminRole && row.role !== 'admin') {
    throw new Error('This account is not authorized as an Admin. Ask an existing Admin to click "Make Admin" for your account.');
  }
  const session = createSessionForUser(row.id);
  const user = sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(row.id));
  logUserActivity(user, 'LOGIN', `Signed in as ${user.username} (${user.role})`);
  return { user, token: session.token, expiresAt: session.expiresAt };
}

export function getSessionUser(token) {
  if (!token) return null;
  const row = db
    .prepare(
      `SELECT u.* FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ? AND s.expires_at > ? AND u.active = 1`
    )
    .get(String(token).trim(), new Date().toISOString());
  return sanitizeUser(row);
}

export function logoutSession(token) {
  if (!token) return;
  const user = getSessionUser(token);
  if (user) logUserActivity(user, 'LOGOUT', `Signed out`);
  db.prepare('DELETE FROM sessions WHERE token = ?').run(String(token).trim());
}

export function listUsersWithStats() {
  const rows = db
    .prepare(
      `SELECT u.*,
              (SELECT COUNT(*) FROM user_activity a WHERE a.user_id = u.id) AS total_actions,
              (SELECT COUNT(*) FROM user_activity a WHERE a.user_id = u.id AND date(a.created_at) = date('now')) AS actions_today,
              (SELECT COUNT(*) FROM user_activity a WHERE a.user_id = u.id AND a.action IN ('SEND_WHATSAPP', 'REPLY_WHATSAPP')) AS wa_actions,
              (SELECT COUNT(*) FROM user_activity a WHERE a.user_id = u.id AND a.action = 'SEND_EMAIL') AS email_actions
       FROM users u
       ORDER BY CASE WHEN u.role = 'admin' THEN 0 ELSE 1 END, u.id ASC`
    )
    .all();

  return rows.map((r) => ({
    ...sanitizeUser(r),
    total_actions: Number(r.total_actions || 0),
    actions_today: Number(r.actions_today || 0),
    wa_actions: Number(r.wa_actions || 0),
    email_actions: Number(r.email_actions || 0),
  }));
}

export function listUserActivities({ username = '', limit = 150 } = {}) {
  const max = Math.min(Math.max(Number(limit) || 150, 10), 500);
  if (username && username !== 'all') {
    return db
      .prepare('SELECT * FROM user_activity WHERE username = ? ORDER BY id DESC LIMIT ?')
      .all(username, max);
  }
  return db.prepare('SELECT * FROM user_activity ORDER BY id DESC LIMIT ?').all(max);
}

export function updateUserByAdmin(id, { role, active, password, name, email }, actingUserId = null) {
  const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id));
  if (!existing) throw new Error('User not found.');

  if (actingUserId && Number(existing.id) === Number(actingUserId)) {
    if (role && role !== 'admin') {
      throw new Error('You cannot remove your own Admin authorization.');
    }
    if (active === false) {
      throw new Error('You cannot disable your own active Admin account.');
    }
  }

  if (role && (role === 'admin' || role === 'member')) {
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, existing.id);
  }
  if (typeof active === 'boolean') {
    db.prepare('UPDATE users SET active = ? WHERE id = ?').run(active ? 1 : 0, existing.id);
    if (!active) {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(existing.id);
    }
  }
  if (typeof name === 'string' && name.trim()) {
    db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name.trim(), existing.id);
  }
  if (typeof email === 'string') {
    db.prepare('UPDATE users SET email = ? WHERE id = ?').run(email.trim().toLowerCase(), existing.id);
  }
  if (typeof password === 'string' && password.trim().length >= 4) {
    const { hash, salt } = hashPassword(password.trim());
    db.prepare('UPDATE users SET password_hash = ?, salt = ? WHERE id = ?').run(hash, salt, existing.id);
  }

  return sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(existing.id));
}

export function deleteUserByAdmin(id, actingUserId) {
  const numId = Number(id);
  if (numId === Number(actingUserId)) {
    throw new Error('You cannot delete your own active admin account.');
  }
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(numId);
  db.prepare('DELETE FROM users WHERE id = ?').run(numId);
}
