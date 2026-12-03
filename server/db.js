import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DB_PATH = path.join(__dirname, '..', 'kiks_outreach.db');

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS leads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    website TEXT NOT NULL UNIQUE,
    domain TEXT NOT NULL,
    niche TEXT DEFAULT '',
    city TEXT DEFAULT '',
    emails TEXT DEFAULT '[]',
    primary_email TEXT DEFAULT '',
    socials TEXT DEFAULT '{}',
    audit_signals TEXT DEFAULT '[]',
    raw_excerpt TEXT DEFAULT '',
    usp_summary TEXT DEFAULT '',
    pitch_angle TEXT DEFAULT '',
    stage TEXT DEFAULT '',
    status TEXT DEFAULT 'discovered',
    tone TEXT DEFAULT 'short',
    subject TEXT DEFAULT '',
    body TEXT DEFAULT '',
    followup_body TEXT DEFAULT '',
    sent_at TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS send_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id INTEGER,
    to_email TEXT NOT NULL,
    subject TEXT NOT NULL,
    status TEXT NOT NULL,
    message_id TEXT DEFAULT '',
    error TEXT DEFAULT '',
    sent_at TEXT DEFAULT (datetime('now'))
  );
`);

const DEFAULT_STUDIO_PROFILE = `KiksStudios LLP (www.kiksstudios.com) — Bengaluru-based creative & tech studio co-founded by D Bhumith & Shivansh Pandey.
Positioning: "One team, camera to code." We shoot it, brand it, build it, then automate what happens after — same small team on all of it so nothing gets lost between vendors.
Core Services:
- Media & Production: Lookbook shoots, campaign films, monthly reels (shot, edited, posted).
- Branding & Web: 2-week brand sprints, packaging, custom editorial websites & storefronts (Next.js, React, Framer).
- AI Automation: Custom WhatsApp & voice agents, lead/waitlist bots, workflow automation (Python, n8n, LLMs).
- SEO & GEO: Visibility across Google, ChatGPT, and Perplexity.
Proof points: Direct founder execution, staged payments, client owns all files & source code.`;

const DEFAULT_SETTINGS = {
  gemini_api_key: process.env.GEMINI_API_KEY || '',
  gemini_model: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  serper_api_key: process.env.SERPER_API_KEY || '',
  email_provider: process.env.EMAIL_PROVIDER || 'resend',
  resend_api_key: process.env.RESEND_API_KEY || '',
  from_email: process.env.FROM_EMAIL || 'bhumith@kiksstudios.com',
  smtp_host: process.env.SMTP_HOST || 'smtp.gmail.com',
  smtp_port: process.env.SMTP_PORT || '465',
  smtp_user: process.env.SMTP_USER || 'bhumith@kiksstudios.com',
  smtp_pass: process.env.SMTP_PASS || '',
  reply_to_email: process.env.REPLY_TO_EMAIL || 'bhumith@kiksstudios.com',
  sender_name: process.env.SENDER_NAME || 'D Bhumith',
  daily_send_limit: process.env.DAILY_SEND_LIMIT || '25',
  studio_profile: DEFAULT_STUDIO_PROFILE,
};

const insertSetting = db.prepare(
  'INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)'
);
for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
  insertSetting.run(k, String(v));
}

// Auto-migrate deprecated Gemini 2.x model selections to gemini-3.5-flash-lite
db.prepare(
  `UPDATE settings SET value = 'gemini-3.5-flash-lite'
   WHERE key = 'gemini_model' AND value IN ('gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-2.5-pro')`
).run();

export function getAllSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const obj = { ...DEFAULT_SETTINGS };
  for (const r of rows) obj[r.key] = r.value;
  return obj;
}

export function updateSettings(patch) {
  const upsert = db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  );
  for (const [k, v] of Object.entries(patch)) {
    if (k in DEFAULT_SETTINGS && typeof v === 'string') {
      upsert.run(k, v);
    }
  }
  return getAllSettings();
}

export function getSentTodayCount() {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS count FROM send_log
       WHERE status = 'sent' AND date(sent_at) = date('now')`
    )
    .get();
  return Number(row?.count || 0);
}

export function serializeLead(row) {
  if (!row) return null;
  return {
    ...row,
    emails: safeJson(row.emails, []),
    socials: safeJson(row.socials, {}),
    audit_signals: safeJson(row.audit_signals, []),
  };
}

function safeJson(str, fallback) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}
