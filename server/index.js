import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  db,
  getAllSettings,
  updateSettings,
  getSentTodayCount,
  getWaSentTodayCount,
  serializeLead,
} from './db.js';
import { discoverLeads, normalizeWebsite } from './services/discovery.js';
import { analyzeWebsite } from './services/scraper.js';
import { generatePitchWithGemini } from './services/gemini.js';
import { verifyMailer, sendLeadEmail } from './services/mailer.js';
import {
  normalizeWhatsAppNumber,
  buildWhatsAppWebUrl,
  sendWhatsAppDirect,
  getWhatsAppStatus,
  connectWhatsApp,
  disconnectWhatsApp,
  autoResumeWhatsAppIfLinked,
  onWhatsAppIncomingReply,
} from './services/whatsapp.js';
import {
  getAutopilotState,
  startAutopilot,
  stopAutopilot,
  autoBootAutopilot,
  setEmailAutopilotEnabled,
  runEmailAutopilotBatch,
  advanceLeadTypeManually,
  selectLeadTypeIndex,
} from './services/autopilot.js';
import {
  getFollowUpStats,
  runDueFollowUps,
  startFollowUpScheduler,
} from './services/followups.js';
import { verifyEmailDeliverable } from './services/verifier.js';
import { listLocalClaims, claimKeysLocally } from './services/teamSync.js';
import { handleIncomingLeadReply } from './services/replies.js';
import {
  buildDailyDigestText,
  sendDailyDigestNow,
  runCallReminders,
  startDigestAndReminderScheduler,
} from './services/digest.js';
import {
  generateTeardown,
  generateProposal,
  renderKiksDocumentHtml,
} from './services/documents.js';
import {
  ensureDefaultAdmin,
  createUser,
  authenticateUser,
  createSessionForUser,
  getSessionUser,
  logoutSession,
  logUserActivity,
  listUsersWithStats,
  listUserActivities,
  updateUserByAdmin,
  deleteUserByAdmin,
} from './services/auth.js';

ensureDefaultAdmin();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 4010);
const HOST = process.env.HOST || '0.0.0.0';
const ACCESS_PIN = (process.env.ACCESS_PIN || '').trim();

app.use(cors());
app.use(express.json({ limit: '2mb' }));

// Health check
app.get('/api/health', (_, res) => {
  res.json({ ok: true, service: 'kiks-outreach', pinRequired: Boolean(ACCESS_PIN) });
});

function extractBearerToken(req) {
  const auth = String(req.headers.authorization || '').trim();
  if (auth.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return String(req.headers['x-auth-token'] || '').trim();
}

// Auth status + Multi-User Login / Register / Logout
app.get('/api/auth/status', (req, res) => {
  const pinOk = !ACCESS_PIN || String(req.headers['x-access-pin'] || '').trim() === ACCESS_PIN;
  const user = getSessionUser(extractBearerToken(req));
  return res.json({
    pinRequired: Boolean(ACCESS_PIN),
    pinValid: pinOk,
    authenticated: Boolean(user),
    user,
  });
});

app.post('/api/auth/login', (req, res) => {
  try {
    const result = authenticateUser({
      login: req.body?.login || req.body?.username || '',
      password: req.body?.password || '',
      requireAdminRole: Boolean(req.body?.adminLogin),
    });
    res.json(result);
  } catch (err) {
    res.status(401).json({ error: err.message });
  }
});

app.post('/api/auth/register', (req, res) => {
  try {
    const user = createUser({
      username: req.body?.username,
      name: req.body?.name,
      email: req.body?.email,
      password: req.body?.password,
      role: 'member',
    });
    const session = createSessionForUser(user.id);
    logUserActivity(user, 'REGISTER', `Created account & signed in (${user.username})`);
    res.json({ user, token: session.token, expiresAt: session.expiresAt });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.post('/api/auth/logout', (req, res) => {
  logoutSession(extractBearerToken(req));
  res.json({ ok: true });
});

// Multi-user session guard + optional Cloud ACCESS_PIN guard for all protected /api routes
app.use('/api', (req, res, next) => {
  const openPaths = [
    '/health',
    '/auth/status',
    '/auth/login',
    '/auth/register',
    '/auth/logout',
    '/webhooks/calcom',
    '/team/claim',
    '/team/claimed',
  ];
  if (openPaths.includes(req.path)) return next();

  if (ACCESS_PIN) {
    const suppliedPin = String(req.headers['x-access-pin'] || '').trim();
    if (suppliedPin !== ACCESS_PIN) {
      return res.status(401).json({ error: 'Access PIN required. Enter your team PIN to connect.' });
    }
  }

  const user = getSessionUser(extractBearerToken(req));
  if (!user) {
    return res.status(401).json({ error: 'Please sign in to access Kiks Outreach.' });
  }
  req.user = user;
  return next();
});

// Admin-only routes: view all users & every user's activity audit log
function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required.' });
  }
  return next();
}

app.get('/api/admin/overview', requireAdmin, (req, res) => {
  const filterUser = String(req.query?.username || 'all').trim();
  const users = listUsersWithStats();
  const activities = listUserActivities({ username: filterUser, limit: 200 });
  const activeToday = users.filter((u) => u.actions_today > 0).length;
  const totalActionsToday = users.reduce((s, u) => s + (u.actions_today || 0), 0);
  res.json({
    users,
    activities,
    summary: {
      totalUsers: users.length,
      activeToday,
      totalActionsToday,
      totalActionsAll: db.prepare('SELECT COUNT(*) AS c FROM user_activity').get()?.c || 0,
    },
  });
});

app.post('/api/admin/users', requireAdmin, (req, res) => {
  try {
    const created = createUser({
      username: req.body?.username,
      name: req.body?.name,
      email: req.body?.email,
      password: req.body?.password,
      role: req.body?.role === 'admin' ? 'admin' : 'member',
    });
    logUserActivity(req.user, 'ADMIN_CREATE_USER', `Created ${created.role} account "${created.username}"`);
    res.json({ ok: true, user: created });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.patch('/api/admin/users/:id', requireAdmin, (req, res) => {
  try {
    const updated = updateUserByAdmin(req.params.id, req.body || {}, req.user.id);
    const actionName =
      req.body?.role === 'admin'
        ? 'ADMIN_AUTHORIZE'
        : req.body?.role === 'member'
          ? 'ADMIN_REVOKE'
          : 'ADMIN_UPDATE_USER';
    logUserActivity(
      req.user,
      actionName,
      `Updated user "${updated.username}" (role=${updated.role}, active=${updated.active})`
    );
    res.json({ ok: true, user: updated });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/admin/users/:id', requireAdmin, (req, res) => {
  try {
    deleteUserByAdmin(req.params.id, req.user.id);
    logUserActivity(req.user, 'ADMIN_DELETE_USER', `Deleted user ID #${req.params.id}`);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.delete('/api/admin/activity', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM user_activity').run();
  logUserActivity(req.user, 'ADMIN_CLEAR_ACTIVITY', 'Cleared user activity log');
  res.json({ ok: true });
});

// Settings (local-only tool returns values for editing)
app.get('/api/settings', (_, res) => {
  res.json(getAllSettings());
});

app.put('/api/settings', (req, res) => {
  const updated = updateSettings(req.body || {});
  logUserActivity(req.user, 'UPDATE_SETTINGS', 'Saved workspace settings');
  res.json(updated);
});

// Verify active email provider (Resend or SMTP)
app.post('/api/smtp/test', async (req, res) => {
  try {
    const current = getAllSettings();
    const merged = { ...current, ...(req.body || {}) };
    const result = await verifyMailer(merged);
    res.json(result);
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message });
  }
});

// List leads + pipeline stats
app.get('/api/leads', (_, res) => {
  const rows = db
    .prepare('SELECT * FROM leads ORDER BY updated_at DESC, id DESC')
    .all();
  const leads = rows.map(serializeLead);
  const settings = getAllSettings();
  const sentToday = getSentTodayCount();
  const waSentToday = getWaSentTodayCount();
  const provider = settings.email_provider || 'resend';
  const mailerReady =
    provider === 'resend' ? Boolean(settings.resend_api_key) : Boolean(settings.smtp_pass);
  const waStatus = getWhatsAppStatus();

  res.json({
    leads,
    stats: {
      total: leads.length,
      drafted: leads.filter((l) => l.status === 'drafted').length,
      sent: leads.filter((l) => l.status === 'sent').length,
      sentToday,
      dailyLimit: Number(settings.daily_send_limit || 25),
      waSentToday,
      dailyWaLimit: Number(settings.daily_wa_limit || 25),
      hasGeminiKey: Boolean(settings.gemini_api_key),
      emailProvider: provider,
      mailerReady,
      waConnected: waStatus.status === 'connected',
      hasWaCloud: Boolean(settings.wa_phone_number_id && settings.wa_access_token),
    },
  });
});

// WhatsApp Baileys QR linking & status routes
app.get('/api/whatsapp/status', (_, res) => {
  res.json(getWhatsAppStatus());
});

app.post('/api/whatsapp/connect', async (_, res) => {
  try {
    const status = await connectWhatsApp();
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/whatsapp/disconnect', async (_, res) => {
  try {
    const status = await disconnectWhatsApp();
    res.json(status);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Full Autopilot campaign routes
app.get('/api/autopilot/status', (_, res) => {
  res.json(getAutopilotState());
});

app.post('/api/autopilot/start', (req, res) => {
  try {
    const state = startAutopilot(req.body || {});
    logUserActivity(
      req.user,
      'START_AUTOPILOT',
      `Niche: ${state.config?.niche || 'default'} (${state.config?.city || ''})`
    );
    res.json(state);
  } catch (err) {
    res.status(409).json({ error: err.message });
  }
});

app.post('/api/autopilot/stop', (req, res) => {
  logUserActivity(req.user, 'STOP_AUTOPILOT', 'Paused Autopilot');
  res.json(stopAutopilot());
});

app.post('/api/autopilot/email/toggle', (req, res) => {
  const enabled = Boolean(req.body?.enabled);
  logUserActivity(req.user, 'TOGGLE_EMAIL_AUTOPILOT', enabled ? 'Enabled Email Autopilot' : 'Paused Email Autopilot');
  res.json(setEmailAutopilotEnabled(enabled));
});

app.post('/api/autopilot/email/run', (req, res) => {
  logUserActivity(req.user, 'RUN_EMAIL_BATCH', 'Triggered Email Autopilot batch');
  res.json(runEmailAutopilotBatch());
});

app.post('/api/autopilot/rotation/next', (req, res) => {
  const st = advanceLeadTypeManually();
  logUserActivity(req.user, 'SWITCH_LEAD_TYPE', `${st.rotation?.current?.niche} (${st.rotation?.current?.city})`);
  res.json(st);
});

app.post('/api/autopilot/rotation/select', (req, res) => {
  const st = selectLeadTypeIndex(req.body?.index);
  logUserActivity(req.user, 'SELECT_LEAD_TYPE', `${st.rotation?.current?.niche} (${st.rotation?.current?.city})`);
  res.json(st);
});

// 3-day automatic follow-ups status & manual trigger
app.get('/api/followups/status', (_, res) => {
  res.json(getFollowUpStats());
});

app.post('/api/followups/run', async (_, res) => {
  try {
    const result = await runDueFollowUps();
    res.json({ ...result, stats: getFollowUpStats() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Tier 4: Daily 9 PM Digest preview & immediate WhatsApp send
app.get('/api/digest/preview', (_, res) => {
  res.json({ text: buildDailyDigestText() });
});

app.post('/api/digest/send', async (_, res) => {
  try {
    const result = await sendDailyDigestNow();
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Tier 4: Pre-send Email MX & junk verification endpoint
app.post('/api/verify-email', async (req, res) => {
  const result = await verifyEmailDeliverable(req.body?.email || '');
  res.json(result);
});

// Tier 4: Shared Team Lead Lock endpoints (prevents teammates from double-messaging the same founder)
app.get('/api/team/claimed', (_, res) => {
  res.json({ claims: listLocalClaims() });
});

app.post('/api/team/claim', (req, res) => {
  const keys = Array.isArray(req.body?.keys) ? req.body.keys : [];
  const claimedBy = String(req.body?.claimedBy || 'Kiks Team').trim();
  res.json(claimKeysLocally(keys, claimedBy));
});

// Tier 3: Cal.com Booking Webhook -> auto-moves lead to call_booked + schedules 1-hour WhatsApp reminder
app.post('/api/webhooks/calcom', async (req, res) => {
  try {
    const payload = req.body?.payload || req.body || {};
    const attendee = (payload.attendees && payload.attendees[0]) || {};
    const email = String(attendee.email || payload.email || '').trim().toLowerCase();
    const name = String(attendee.name || payload.name || '').trim();
    const startTime = String(payload.startTime || payload.start_time || '').trim();
    const notes = String(payload.additionalNotes || payload.description || '').trim();
    const rawPhone =
      payload.responses?.phone?.value ||
      payload.responses?.whatsapp?.value ||
      attendee.phoneNumber ||
      '';
    const phone = normalizeWhatsAppNumber(rawPhone);

    let row = email
      ? db.prepare('SELECT * FROM leads WHERE lower(primary_email) = ? ORDER BY id DESC LIMIT 1').get(email)
      : null;
    if (!row && phone.length >= 10) {
      row = db.prepare('SELECT * FROM leads WHERE primary_phone = ? ORDER BY id DESC LIMIT 1').get(phone);
    }

    if (row) {
      db.prepare(
        `UPDATE leads
         SET pipeline_stage = 'call_booked',
             call_at = ?,
             call_notes = CASE WHEN ? != '' THEN ? ELSE call_notes END,
             call_reminder_sent_at = '',
             founder_name = CASE WHEN founder_name = '' AND ? != '' THEN ? ELSE founder_name END,
             updated_at = datetime('now')
         WHERE id = ?`
      ).run(startTime, notes, notes, name.split(/\s+/)[0] || '', name.split(/\s+/)[0] || '', row.id);
    } else if (email || phone) {
      const domain = email.includes('@') ? email.split('@')[1] : 'cal-booking';
      const site = `https://${domain}`;
      db.prepare(
        `INSERT OR IGNORE INTO leads
          (name, founder_name, website, domain, primary_email, primary_phone, pipeline_stage, call_at, call_notes, source_type, status)
         VALUES (?, ?, ?, ?, ?, ?, 'call_booked', ?, ?, 'calcom', 'sent')`
      ).run(name || domain, name.split(/\s+/)[0] || '', site, domain, email, phone, startTime, notes);
      row = db.prepare('SELECT * FROM leads WHERE website = ?').get(site);
    }

    // Immediately alert Bhumith on WhatsApp with pre-call brief
    const settings = getAllSettings();
    const alertPhone = normalizeWhatsAppNumber(settings.alert_whatsapp_phone || getWhatsAppStatus().mePhone || '');
    if (alertPhone) {
      const msg = [
        `[NEW CALL BOOKED] ${row?.name || name || email}`,
        startTime ? `When: ${startTime}` : '',
        email ? `Email: ${email}` : '',
        row?.usp_summary ? `USP: ${row.usp_summary}` : '',
        notes ? `Notes: ${notes}` : '',
      ]
        .filter(Boolean)
        .join('\n');
      sendWhatsAppDirect({ settings, phone: alertPhone, message: msg }).catch(() => {});
    }

    res.json({ ok: true, leadId: row?.id || null });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Tier 3: Manual trigger for 1-hour WhatsApp call reminders
app.post('/api/reminders/run', async (_, res) => {
  try {
    const result = await runCallReminders();
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Auto-discover leads by niche + city + high-intent sourceType ('web' | 'no_website' | 'us_launches')
app.post('/api/leads/discover', async (req, res) => {
  try {
    const { query = '', city = '', limit = 6, sourceType = 'web' } = req.body || {};
    if (!query.trim()) {
      return res.status(400).json({ error: 'Enter a niche or search query.' });
    }

    const settings = getAllSettings();
    const found = await discoverLeads({
      query: query.trim(),
      city: city.trim(),
      limit: Math.min(Math.max(Number(limit) || 6, 1), 15),
      serperApiKey: settings.serper_api_key,
      sourceType,
    });

    const insert = db.prepare(`
      INSERT OR IGNORE INTO leads (name, website, domain, niche, city, raw_excerpt, source_type, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'discovered')
    `);

    const saved = [];
    for (const item of found) {
      insert.run(item.name, item.website, item.domain, query.trim(), city.trim(), item.snippet, sourceType);
      const row = db.prepare('SELECT * FROM leads WHERE website = ?').get(item.website);
      if (row) saved.push(serializeLead(row));
    }

    // Automatically enrich newly discovered leads in parallel (extract emails, socials, audit signals & draft)
    await Promise.allSettled(
      saved.map(async (lead) => {
        if (lead.status !== 'discovered') return;
        try {
          const scraped = await analyzeWebsite(lead.website);
          const merged = {
            ...lead,
            ...scraped,
            name: scraped.name || lead.name,
            primary_email: lead.primary_email || scraped.primary_email,
            primary_phone: lead.primary_phone || scraped.primary_phone,
          };
          const pitch = await generatePitchWithGemini({
            lead: merged,
            studioProfile: settings.studio_profile,
            senderName: settings.sender_name,
            tone: 'short',
            apiKey: settings.gemini_api_key,
            model: settings.gemini_model,
          });
          db.prepare(`
            UPDATE leads
            SET name = ?, founder_name = ?, emails = ?, primary_email = ?, phones = ?, primary_phone = ?,
                socials = ?, audit_signals = ?, raw_excerpt = ?, stage = ?,
                fit_score = ?, fit_reason = ?, usp_summary = ?, pitch_angle = ?, tone = 'short',
                subject = ?, body = ?, followup_body = ?, whatsapp_message = ?, whatsapp_followup = ?,
                status = 'drafted', updated_at = datetime('now')
            WHERE id = ?
          `).run(
            merged.name,
            pitch.founder_name || scraped.founder_name || '',
            JSON.stringify(scraped.emails),
            merged.primary_email,
            JSON.stringify(scraped.phones || []),
            merged.primary_phone,
            JSON.stringify(scraped.socials),
            JSON.stringify(scraped.audit_signals),
            scraped.raw_excerpt,
            scraped.stage,
            pitch.fit_score || 0,
            pitch.fit_reason || '',
            pitch.usp_summary,
            pitch.pitch_angle,
            pitch.subject,
            pitch.body,
            pitch.followup_body,
            pitch.whatsapp_message,
            pitch.whatsapp_followup || '',
            lead.id
          );
        } catch {
          // Leave as discovered if site blocks scraping; user can retry individually
        }
      })
    );

    const refreshed = saved
      .map((l) => serializeLead(db.prepare('SELECT * FROM leads WHERE id = ?').get(l.id)))
      .filter(Boolean);

    logUserActivity(req.user, 'DISCOVER_LEADS', `Searched "${query.trim()}" (${city.trim() || 'any'}) [${sourceType}] -> ${refreshed.length} leads`);
    res.json({ count: refreshed.length, leads: refreshed });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Batch analyze all discovered or email-missing leads in one click
app.post('/api/leads/analyze-all', async (req, res) => {
  try {
    const settings = getAllSettings();
    const rows = db
      .prepare("SELECT * FROM leads WHERE status = 'discovered' OR primary_email = '' OR whatsapp_message = ''")
      .all();

    let analyzedCount = 0;
    let emailsFound = 0;
    let phonesFound = 0;

    await Promise.allSettled(
      rows.map(async (row) => {
        try {
          const lead = serializeLead(row);
          const scraped = await analyzeWebsite(lead.website);
          const primaryEmail = lead.primary_email || scraped.primary_email;
          const primaryPhone = lead.primary_phone || scraped.primary_phone;
          const merged = {
            ...lead,
            ...scraped,
            name: scraped.name || lead.name,
            primary_email: primaryEmail,
            primary_phone: primaryPhone,
          };
          const pitch = await generatePitchWithGemini({
            lead: merged,
            studioProfile: settings.studio_profile,
            senderName: settings.sender_name,
            tone: lead.tone || 'short',
            apiKey: settings.gemini_api_key,
            model: settings.gemini_model,
          });

          db.prepare(`
            UPDATE leads
            SET name = ?, founder_name = ?, emails = ?, primary_email = ?, phones = ?, primary_phone = ?,
                socials = ?, audit_signals = ?, raw_excerpt = ?, stage = ?,
                fit_score = ?, fit_reason = ?, usp_summary = ?, pitch_angle = ?, subject = ?, body = ?,
                followup_body = ?, whatsapp_message = ?, whatsapp_followup = ?,
                status = CASE WHEN status = 'sent' THEN 'sent' ELSE 'drafted' END,
                updated_at = datetime('now')
            WHERE id = ?
          `).run(
            merged.name,
            pitch.founder_name || scraped.founder_name || lead.founder_name || '',
            JSON.stringify(scraped.emails),
            primaryEmail,
            JSON.stringify(scraped.phones || []),
            primaryPhone,
            JSON.stringify(scraped.socials),
            JSON.stringify(scraped.audit_signals),
            scraped.raw_excerpt,
            scraped.stage,
            pitch.fit_score || 0,
            pitch.fit_reason || '',
            pitch.usp_summary,
            pitch.pitch_angle,
            pitch.subject,
            pitch.body,
            pitch.followup_body,
            pitch.whatsapp_message,
            pitch.whatsapp_followup || '',
            lead.id
          );
          analyzedCount++;
          if (primaryEmail) emailsFound++;
          if (primaryPhone) phonesFound++;
        } catch {
          // continue other leads
        }
      })
    );

    res.json({ ok: true, analyzedCount, emailsFound, phonesFound, totalAttempted: rows.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Import one or many URLs directly
app.post('/api/leads/import', (req, res) => {
  try {
    const { urls = [], niche = '', city = '' } = req.body || {};
    const list = Array.isArray(urls)
      ? urls
      : String(urls)
          .split(/[\n,]+/)
          .map((s) => s.trim())
          .filter(Boolean);

    if (list.length === 0) {
      return res.status(400).json({ error: 'Provide at least one website URL.' });
    }

    const insert = db.prepare(`
      INSERT OR IGNORE INTO leads (name, website, domain, niche, city, status)
      VALUES (?, ?, ?, ?, ?, 'discovered')
    `);

    const saved = [];
    for (const raw of list) {
      const norm = normalizeWebsite(raw);
      if (!norm) continue;
      const guessName = norm.domain.split('.')[0];
      const name = guessName.charAt(0).toUpperCase() + guessName.slice(1);
      insert.run(name, norm.website, norm.domain, niche.trim(), city.trim());
      const row = db.prepare('SELECT * FROM leads WHERE website = ?').get(norm.website);
      if (row) saved.push(serializeLead(row));
    }

    res.json({ count: saved.length, leads: saved });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Deep scrape website + extract USP + generate personalized pitch
app.post('/api/leads/:id/analyze', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Lead not found.' });

    const tone = req.body?.tone || existing.tone || 'short';
    const settings = getAllSettings();

    const scraped = await analyzeWebsite(existing.website);
    const mergedLead = {
      ...serializeLead(existing),
      ...scraped,
      name: scraped.name || existing.name,
      primary_email: existing.primary_email || scraped.primary_email,
      primary_phone: existing.primary_phone || scraped.primary_phone,
    };

    const pitch = await generatePitchWithGemini({
      lead: mergedLead,
      studioProfile: settings.studio_profile,
      senderName: settings.sender_name,
      tone,
      apiKey: settings.gemini_api_key,
      model: settings.gemini_model,
    });

    db.prepare(`
      UPDATE leads
      SET name = ?,
          founder_name = ?,
          emails = ?,
          primary_email = ?,
          phones = ?,
          primary_phone = ?,
          socials = ?,
          audit_signals = ?,
          raw_excerpt = ?,
          stage = ?,
          fit_score = ?,
          fit_reason = ?,
          usp_summary = ?,
          pitch_angle = ?,
          tone = ?,
          subject = ?,
          body = ?,
          followup_body = ?,
          whatsapp_message = ?,
          whatsapp_followup = ?,
          status = CASE WHEN status = 'sent' THEN 'sent' ELSE 'drafted' END,
          updated_at = datetime('now')
      WHERE id = ?
    `).run(
      mergedLead.name,
      pitch.founder_name || scraped.founder_name || existing.founder_name || '',
      JSON.stringify(scraped.emails),
      mergedLead.primary_email,
      JSON.stringify(scraped.phones || []),
      mergedLead.primary_phone,
      JSON.stringify(scraped.socials),
      JSON.stringify(scraped.audit_signals),
      scraped.raw_excerpt,
      scraped.stage,
      pitch.fit_score || 0,
      pitch.fit_reason || '',
      pitch.usp_summary,
      pitch.pitch_angle,
      tone,
      pitch.subject,
      pitch.body,
      pitch.followup_body,
      pitch.whatsapp_message,
      pitch.whatsapp_followup || '',
      id
    );

    const updated = serializeLead(db.prepare('SELECT * FROM leads WHERE id = ?').get(id));
    res.json({ lead: updated, usedAi: pitch.used_ai });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Regenerate pitch with a different tone without re-scraping
app.post('/api/leads/:id/regenerate', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
    if (!existing) return res.status(404).json({ error: 'Lead not found.' });

    const tone = req.body?.tone || 'short';
    const settings = getAllSettings();
    const lead = serializeLead(existing);

    const pitch = await generatePitchWithGemini({
      lead,
      studioProfile: settings.studio_profile,
      senderName: settings.sender_name,
      tone,
      apiKey: settings.gemini_api_key,
      model: settings.gemini_model,
    });

    db.prepare(`
      UPDATE leads
      SET founder_name = ?,
          fit_score = ?,
          fit_reason = ?,
          usp_summary = ?,
          pitch_angle = ?,
          tone = ?,
          subject = ?,
          body = ?,
          followup_body = ?,
          whatsapp_message = ?,
          whatsapp_followup = ?,
          status = CASE WHEN status = 'sent' THEN 'sent' ELSE 'drafted' END,
          updated_at = datetime('now')
      WHERE id = ?
    `).run(
      pitch.founder_name || existing.founder_name || '',
      pitch.fit_score || 0,
      pitch.fit_reason || '',
      pitch.usp_summary,
      pitch.pitch_angle,
      tone,
      pitch.subject,
      pitch.body,
      pitch.followup_body,
      pitch.whatsapp_message,
      pitch.whatsapp_followup || '',
      id
    );

    const updated = serializeLead(db.prepare('SELECT * FROM leads WHERE id = ?').get(id));
    res.json({ lead: updated, usedAi: pitch.used_ai });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Inline edit a lead/draft
app.patch('/api/leads/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'Lead not found.' });

  const allowed = [
    'name',
    'founder_name',
    'primary_email',
    'primary_phone',
    'subject',
    'body',
    'followup_body',
    'whatsapp_message',
    'whatsapp_followup',
    'niche',
    'city',
    'pipeline_stage',
    'deal_currency',
    'call_at',
    'call_notes',
    'suggested_reply',
    'reply_intent',
  ];
  const sets = [];
  const vals = [];
  for (const key of allowed) {
    if (key in (req.body || {}) && typeof req.body[key] === 'string') {
      sets.push(`${key} = ?`);
      vals.push(req.body[key]);
    }
  }
  if ('deal_value' in (req.body || {}) && Number.isFinite(Number(req.body.deal_value))) {
    sets.push('deal_value = ?');
    vals.push(Math.max(0, Math.round(Number(req.body.deal_value))));
  }
  if (sets.length > 0) {
    sets.push(`updated_at = datetime('now')`);
    vals.push(id);
    db.prepare(`UPDATE leads SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  }
  const updated = serializeLead(db.prepare('SELECT * FROM leads WHERE id = ?').get(id));
  res.json({ lead: updated });
});

// Tier 1: Send quick reply to a hot/warm lead directly from CRM inbox
app.post('/api/leads/:id/reply-whatsapp', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const row = db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
    if (!row) return res.status(404).json({ error: 'Lead not found.' });
    const phone = normalizeWhatsAppNumber(req.body?.phone || row.primary_phone || '');
    const message = String(req.body?.message || row.suggested_reply || '').trim();
    if (phone.length < 10) return res.status(400).json({ error: 'Lead has no valid WhatsApp phone.' });
    if (!message) return res.status(400).json({ error: 'Reply message cannot be empty.' });

    const settings = getAllSettings();
    const info = await sendWhatsAppDirect({ settings, phone, message });
    db.prepare(
      `INSERT INTO send_log (lead_id, channel, to_email, subject, status, message_id)
       VALUES (?, 'whatsapp-reply', ?, ?, 'sent', ?)`
    ).run(id, `+${phone}`, message.slice(0, 72), info.messageId);
    db.prepare(
      `UPDATE leads SET suggested_reply = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(message, id);
    logUserActivity(req.user, 'REPLY_WHATSAPP', `Replied on WhatsApp to +${phone} (${row.name})`);
    res.json({ ok: true, messageId: info.messageId });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Tier 1: Generate 1-Click Branded Brand & Website Teardown
app.post('/api/leads/:id/teardown', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const row = db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
    if (!row) return res.status(404).json({ error: 'Lead not found.' });
    const lead = serializeLead(row);
    const settings = getAllSettings();
    const doc = await generateTeardown({ lead, settings });
    db.prepare(
      `UPDATE leads SET teardown_json = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(JSON.stringify(doc), id);
    res.json({ ok: true, teardown: doc, url: `/teardown/${id}` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Tier 3: Generate 1-Click Kiks Studios Scope & Staged-Payment Proposal
app.post('/api/leads/:id/proposal', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const row = db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
    if (!row) return res.status(404).json({ error: 'Lead not found.' });
    const lead = serializeLead(row);
    const settings = getAllSettings();
    const callNotes = String(req.body?.call_notes ?? lead.call_notes ?? '').trim();
    const currency = req.body?.currency || lead.deal_currency || 'INR';
    const budgetHint = String(req.body?.budget_hint || (lead.deal_value ? `${currency === 'USD' ? '$' : '₹'}${lead.deal_value}` : '')).trim();
    const doc = await generateProposal({ lead, callNotes, budgetHint, currency, settings });
    db.prepare(
      `UPDATE leads
       SET proposal_json = ?,
           call_notes = ?,
           pipeline_stage = CASE WHEN pipeline_stage IN ('cold', 'replied', 'call_booked') THEN 'proposal_sent' ELSE pipeline_stage END,
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(JSON.stringify(doc), callNotes, id);
    res.json({ ok: true, proposal: doc, url: `/proposal/${id}` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Public printable HTML views for Teardowns & Proposals (Save as PDF in 1 click)
app.get('/teardown/:id', (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
  if (!row || !row.teardown_json) return res.status(404).send('Teardown not generated yet.');
  const lead = serializeLead(row);
  const doc = JSON.parse(row.teardown_json);
  res.type('html').send(renderKiksDocumentHtml({ type: 'teardown', lead, doc, settings: getAllSettings() }));
});

app.get('/proposal/:id', (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
  if (!row || !row.proposal_json) return res.status(404).send('Proposal not generated yet.');
  const lead = serializeLead(row);
  const doc = JSON.parse(row.proposal_json);
  res.type('html').send(renderKiksDocumentHtml({ type: 'proposal', lead, doc, settings: getAllSettings() }));
});

// Delete lead
app.delete('/api/leads/:id', (req, res) => {
  const id = Number(req.params.id);
  db.prepare('DELETE FROM leads WHERE id = ?').run(id);
  res.json({ ok: true });
});

// Send approved email via Gmail / Google Workspace SMTP with daily cap & duplicate guard
app.post('/api/leads/:id/send', async (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'Lead not found.' });

  const to = (req.body?.to || row.primary_email || '').trim();
  const subject = (req.body?.subject || row.subject || '').trim();
  const body = (req.body?.body || row.body || '').trim();

  if (!to || !to.includes('@')) {
    return res.status(400).json({ error: 'Enter a valid recipient email address before sending.' });
  }
  if (!subject || !body) {
    return res.status(400).json({ error: 'Subject and email body cannot be empty.' });
  }

  const mxCheck = await verifyEmailDeliverable(to);
  if (!mxCheck.ok) {
    return res.status(400).json({ error: `Email blocked by pre-send MX check: ${mxCheck.reason}` });
  }

  const settings = getAllSettings();
  const dailyLimit = Number(settings.daily_send_limit || 25);
  const sentToday = getSentTodayCount();
  if (sentToday >= dailyLimit) {
    return res.status(429).json({
      error: `Daily send limit reached (${sentToday}/${dailyLimit}). Raise the cap in Settings or send tomorrow to protect kiksstudios.com deliverability.`,
    });
  }

  // Duplicate guard (unless explicitly forced)
  if (!req.body?.force) {
    const already = db
      .prepare("SELECT id FROM send_log WHERE lower(to_email) = lower(?) AND status = 'sent'")
      .get(to);
    if (already) {
      return res.status(409).json({
        error: `Already sent an email to ${to}. Edit the address or resend only if intentional.`,
      });
    }
  }

  try {
    const info = await sendLeadEmail({ settings, to, subject, body });

    db.prepare(
      `INSERT INTO send_log (lead_id, to_email, subject, status, message_id)
       VALUES (?, ?, ?, 'sent', ?)`
    ).run(id, to, subject, info.messageId);

    db.prepare(
      `UPDATE leads
       SET primary_email = ?, subject = ?, body = ?, status = 'sent', sent_at = datetime('now'), updated_at = datetime('now')
       WHERE id = ?`
    ).run(to, subject, body, id);

    const updated = serializeLead(db.prepare('SELECT * FROM leads WHERE id = ?').get(id));
    logUserActivity(req.user, 'SEND_EMAIL', `Sent email to ${to} ("${subject.slice(0, 60)}")`);
    res.json({ ok: true, lead: updated, messageId: info.messageId });
  } catch (err) {
    db.prepare(
      `INSERT INTO send_log (lead_id, to_email, subject, status, error)
       VALUES (?, ?, ?, 'failed', ?)`
    ).run(id, to, subject, err.message);

    res.status(400).json({ error: err.message });
  }
});

// Send WhatsApp outreach directly (Baileys linked session or Meta Cloud API; optional web fallback)
app.post('/api/leads/:id/whatsapp', async (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'Lead not found.' });

  const rawPhone = (req.body?.phone || row.primary_phone || '').trim();
  const phone = normalizeWhatsAppNumber(rawPhone);
  const message = (req.body?.message || row.whatsapp_message || '').trim();
  const mode = req.body?.mode === 'web' ? 'web' : 'direct';

  if (phone.length < 10) {
    return res.status(400).json({ error: 'Enter a valid WhatsApp phone number (e.g. 9876543210 or +91 9876543210).' });
  }
  if (!message) {
    return res.status(400).json({ error: 'WhatsApp message cannot be empty.' });
  }

  const settings = getAllSettings();

  if (mode === 'direct') {
    const waLimit = Number(settings.daily_wa_limit || 25);
    const waToday = getWaSentTodayCount();
    if (waLimit > 0 && waToday >= waLimit) {
      return res.status(429).json({
        error: `Daily WhatsApp limit reached (${waToday}/${waLimit}). Adjust Daily WhatsApp Limit in Settings if needed.`,
      });
    }

    try {
      const info = await sendWhatsAppDirect({ settings, phone, message });
      db.prepare(
        `INSERT INTO send_log (lead_id, channel, to_email, subject, status, message_id)
         VALUES (?, 'whatsapp', ?, ?, 'sent', ?)`
      ).run(id, `+${phone}`, message.slice(0, 72), info.messageId);

      db.prepare(
        `UPDATE leads
         SET primary_phone = ?, whatsapp_message = ?, whatsapp_sent_at = datetime('now'),
             status = 'sent', updated_at = datetime('now')
         WHERE id = ?`
      ).run(phone, message, id);

      const updated = serializeLead(db.prepare('SELECT * FROM leads WHERE id = ?').get(id));
      logUserActivity(req.user, 'SEND_WHATSAPP', `Sent WhatsApp to +${phone} (${row.name})`);
      return res.json({ ok: true, mode: info.provider, lead: updated, messageId: info.messageId });
    } catch (err) {
      db.prepare(
        `INSERT INTO send_log (lead_id, channel, to_email, subject, status, error)
         VALUES (?, 'whatsapp', ?, ?, 'failed', ?)`
      ).run(id, `+${phone}`, message.slice(0, 72), err.message);
      return res.status(400).json({ error: err.message });
    }
  }

  const waUrl = buildWhatsAppWebUrl(phone, message);
  return res.json({ ok: true, mode: 'web', waUrl });
});

// Send history log + Clear All Logs & Clear Review Queue
app.get('/api/logs', (_, res) => {
  const logs = db
    .prepare('SELECT * FROM send_log ORDER BY id DESC LIMIT 100')
    .all();
  res.json({ logs });
});

app.delete('/api/logs', (req, res) => {
  db.prepare('DELETE FROM send_log').run();
  logUserActivity(req.user, 'CLEAR_LOGS', 'Cleared all sent logs');
  res.json({ ok: true });
});

app.delete('/api/leads', (req, res) => {
  db.prepare('DELETE FROM leads').run();
  db.prepare('DELETE FROM team_claims').run();
  logUserActivity(req.user, 'CLEAR_LEADS', 'Cleared all leads from review queue');
  res.json({ ok: true });
});

app.post('/api/leads/:id/mark-potential', (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'Lead not found.' });
  const replyNote = String(req.body?.reply_text || row.last_reply_text || 'Marked as potential client / replied').trim();
  const intent = String(req.body?.intent || row.reply_intent || 'hot').trim();
  db.prepare(
    `UPDATE leads
     SET replied_at = CASE WHEN replied_at = '' THEN datetime('now') ELSE replied_at END,
         last_reply_text = ?,
         reply_intent = ?,
         pipeline_stage = CASE WHEN pipeline_stage = 'cold' OR pipeline_stage = '' THEN 'replied' ELSE pipeline_stage END,
         updated_at = datetime('now')
     WHERE id = ?`
  ).run(replyNote, intent, id);
  logUserActivity(req.user, 'MARK_POTENTIAL_CLIENT', `Added ${row.name} (${row.domain}) to Potential Clients`);
  res.json({ ok: true, lead: serializeLead(db.prepare('SELECT * FROM leads WHERE id = ?').get(id)) });
});

// Serve built frontend if dist/ exists (never cache index.html so UI updates always appear immediately!)
const distDir = path.join(__dirname, '..', 'dist');
if (fs.existsSync(distDir)) {
  app.use(
    express.static(distDir, {
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.html')) {
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        }
      },
    })
  );
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

process.on('uncaughtException', (err) => {
  console.error('[Kiks Outreach] Caught unhandled exception (kept alive):', err?.message || err);
});

process.on('unhandledRejection', (reason) => {
  console.error('[Kiks Outreach] Caught unhandled rejection (kept alive):', reason);
});

app.listen(PORT, HOST, () => {
  console.log(`Kiks Outreach API listening on http://${HOST}:${PORT}`);
  onWhatsAppIncomingReply(handleIncomingLeadReply);
  autoResumeWhatsAppIfLinked();
  startFollowUpScheduler();
  startDigestAndReminderScheduler();
  autoBootAutopilot();
});
