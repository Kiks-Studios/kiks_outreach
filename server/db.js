import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, '..');
fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_PATH = path.join(DATA_DIR, 'kiks_outreach.db');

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
    phones TEXT DEFAULT '[]',
    primary_phone TEXT DEFAULT '',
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
    whatsapp_message TEXT DEFAULT '',
    whatsapp_sent_at TEXT DEFAULT '',
    sent_at TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now')),
    updated_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS send_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    lead_id INTEGER,
    channel TEXT DEFAULT 'email',
    to_email TEXT NOT NULL,
    subject TEXT NOT NULL,
    status TEXT NOT NULL,
    message_id TEXT DEFAULT '',
    error TEXT DEFAULT '',
    sent_at TEXT DEFAULT (datetime('now'))
  );
`);

// Safe migrations for existing SQLite databases
function ensureColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

ensureColumn('leads', 'phones', "TEXT DEFAULT '[]'");
ensureColumn('leads', 'primary_phone', "TEXT DEFAULT ''");
ensureColumn('leads', 'whatsapp_message', "TEXT DEFAULT ''");
ensureColumn('leads', 'whatsapp_followup', "TEXT DEFAULT ''");
ensureColumn('leads', 'whatsapp_sent_at', "TEXT DEFAULT ''");
ensureColumn('leads', 'email_followup_sent_at', "TEXT DEFAULT ''");
ensureColumn('leads', 'wa_followup_sent_at', "TEXT DEFAULT ''");
ensureColumn('leads', 'replied_at', "TEXT DEFAULT ''");
ensureColumn('leads', 'fit_score', 'INTEGER DEFAULT 0');
ensureColumn('leads', 'fit_reason', "TEXT DEFAULT ''");
ensureColumn('leads', 'founder_name', "TEXT DEFAULT ''");
ensureColumn('leads', 'source_type', "TEXT DEFAULT 'web'");
ensureColumn('leads', 'last_reply_text', "TEXT DEFAULT ''");
ensureColumn('leads', 'reply_intent', "TEXT DEFAULT ''");
ensureColumn('leads', 'suggested_reply', "TEXT DEFAULT ''");
ensureColumn('leads', 'pipeline_stage', "TEXT DEFAULT 'cold'");
ensureColumn('leads', 'deal_value', 'INTEGER DEFAULT 0');
ensureColumn('leads', 'deal_currency', "TEXT DEFAULT 'INR'");
ensureColumn('leads', 'call_at', "TEXT DEFAULT ''");
ensureColumn('leads', 'call_notes', "TEXT DEFAULT ''");
ensureColumn('leads', 'call_reminder_sent_at', "TEXT DEFAULT ''");
ensureColumn('leads', 'teardown_json', "TEXT DEFAULT ''");
ensureColumn('leads', 'proposal_json', "TEXT DEFAULT ''");
ensureColumn('send_log', 'channel', "TEXT DEFAULT 'email'");

db.exec(`
  CREATE TABLE IF NOT EXISTS team_claims (
    claim_key TEXT PRIMARY KEY,
    claimed_by TEXT NOT NULL,
    claimed_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    email TEXT DEFAULT '',
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member',
    active INTEGER NOT NULL DEFAULT 1,
    last_login_at TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at TEXT DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS user_activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    username TEXT NOT NULL,
    action TEXT NOT NULL,
    details TEXT DEFAULT '',
    created_at TEXT DEFAULT (datetime('now'))
  );
`);

const DEFAULT_STUDIO_PROFILE = `Kiks Studios (www.kiksstudios.com) — founder-led media, design, development & AI studio ("One studio for everything you put out").
Positioning: "We shoot it, brand it, build it, then automate what happens after." Same small team handles the shoot, the brand, the build, and the feed so nothing gets lost between vendors. Clients can book just one piece (e.g. a brand sprint, a website, or monthly reels) or the full stack.
Core Services (PRIMARY FOCUS):
1. Media & Production (www.kiksstudios.com/media): On-site/location video & photo shoots, brand & recap films, reels & short-form cuts, full post-production (edit, color, sound, motion graphics) delivered graded and ready to post.
2. Social Media Retainers: Monthly shoot day, 8–12 reels/month cut, captioned & scheduled, community engagement, plus a monthly performance read ("a feed that keeps moving, not one video that dies").
3. Branding & Design: 2-week brand sprints — logos & marks, typography & color systems, brand guidelines, packaging, pitch decks, social kits & print.
4. Websites & Apps: Marketing sites, landing pages, storefronts, web apps & product UI — designed in Figma and built in Next.js, React, or Framer by the exact same team, shipped live and fast with full source/repo handover.
5. SEO & GEO (Built-in): Search foundations (schema, sitemaps, metadata, page speed) + GEO (structured pages, FAQs, llms.txt) so the brand shows up on Google and gets quoted accurately inside ChatGPT & Perplexity.
6. Events, End to End: Event identity, stage/signage/collateral, event website, on-site photo & video crew, recap film & reels.
Supporting Add-on (mention lightly only if relevant, NEVER make this the main pitch):
- AI & Workflow Automation (www.kiksstudios.com/ai): Workflow automation (n8n/Python), custom LLM tools, internal dashboards, voice agents, and WhatsApp automation.
Proof points & how we work: Direct founder execution (the person you talk to builds the work), 2-week brand sprints, staged payments (see the work before the next payment), client owns 100% of files, assets & source code.`;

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
  daily_wa_limit: process.env.DAILY_WA_LIMIT || '25',
  followup_days: process.env.FOLLOWUP_DAYS || '3',
  auto_followup_enabled: process.env.AUTO_FOLLOWUP_ENABLED || 'true',
  autopilot_enabled: process.env.AUTOPILOT_ENABLED || 'true',
  autopilot_config: '',
  cal_booking_url: process.env.CAL_BOOKING_URL || 'https://cal.com/shivansh-life/15min',
  alert_whatsapp_phone: process.env.ALERT_WHATSAPP_PHONE || '',
  auto_reply_hot_leads: process.env.AUTO_REPLY_HOT_LEADS || 'false',
  daily_digest_enabled: process.env.DAILY_DIGEST_ENABLED || 'true',
  daily_digest_time: process.env.DAILY_DIGEST_TIME || '21:00',
  last_digest_date: '',
  team_sync_url: process.env.TEAM_SYNC_URL || '',
  team_sync_pin: process.env.TEAM_SYNC_PIN || '',
  wa_phone_number_id: process.env.WA_PHONE_NUMBER_ID || '',
  wa_access_token: process.env.WA_ACCESS_TOKEN || '',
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

// Enforce 25/day WhatsApp safety cap if still on old unlimited (0) or 15 default
db.prepare(
  `UPDATE settings SET value = '25' WHERE key = 'daily_wa_limit' AND value IN ('0', '15', '')`
).run();

// Upgrade older short studio_profile to the full kiksstudios.com-verified services profile
db.prepare(
  `UPDATE settings SET value = ?
   WHERE key = 'studio_profile' AND value LIKE '%KiksStudios LLP (www.kiksstudios.com)%'`
).run(DEFAULT_STUDIO_PROFILE);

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
       WHERE status = 'sent' AND (channel IS NULL OR channel = 'email') AND date(sent_at) = date('now')`
    )
    .get();
  return Number(row?.count || 0);
}

export function getWaSentTodayCount() {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS count FROM send_log
       WHERE status = 'sent' AND channel = 'whatsapp' AND date(sent_at) = date('now')`
    )
    .get();
  return Number(row?.count || 0);
}

export function serializeLead(row) {
  if (!row) return null;
  return {
    ...row,
    emails: safeJson(row.emails, []),
    phones: safeJson(row.phones, []),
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
