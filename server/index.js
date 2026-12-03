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
} from './services/whatsapp.js';
import {
  getAutopilotState,
  startAutopilot,
  stopAutopilot,
  autoBootAutopilot,
  setEmailAutopilotEnabled,
  runEmailAutopilotBatch,
  advanceLeadTypeManually,
} from './services/autopilot.js';
import {
  getFollowUpStats,
  runDueFollowUps,
  startFollowUpScheduler,
} from './services/followups.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT || 4010);

app.use(cors());
app.use(express.json({ limit: '2mb' }));

// Health check
app.get('/api/health', (_, res) => {
  res.json({ ok: true, service: 'kiks-outreach' });
});

// Settings (mask secrets only when explicitly requested; local-only tool returns values for editing)
app.get('/api/settings', (_, res) => {
  res.json(getAllSettings());
});

app.put('/api/settings', (req, res) => {
  const updated = updateSettings(req.body || {});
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
      dailyWaLimit: Number(settings.daily_wa_limit || 0),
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
    res.json(state);
  } catch (err) {
    res.status(409).json({ error: err.message });
  }
});

app.post('/api/autopilot/stop', (_, res) => {
  res.json(stopAutopilot());
});

app.post('/api/autopilot/email/toggle', (req, res) => {
  const enabled = Boolean(req.body?.enabled);
  res.json(setEmailAutopilotEnabled(enabled));
});

app.post('/api/autopilot/email/run', (_, res) => {
  res.json(runEmailAutopilotBatch());
});

app.post('/api/autopilot/rotation/next', (_, res) => {
  res.json(advanceLeadTypeManually());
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

// Auto-discover leads by niche + city
app.post('/api/leads/discover', async (req, res) => {
  try {
    const { query = '', city = '', limit = 6 } = req.body || {};
    if (!query.trim()) {
      return res.status(400).json({ error: 'Enter a niche or search query.' });
    }

    const settings = getAllSettings();
    const found = await discoverLeads({
      query: query.trim(),
      city: city.trim(),
      limit: Math.min(Math.max(Number(limit) || 6, 1), 15),
      serperApiKey: settings.serper_api_key,
    });

    const insert = db.prepare(`
      INSERT OR IGNORE INTO leads (name, website, domain, niche, city, raw_excerpt, status)
      VALUES (?, ?, ?, ?, ?, ?, 'discovered')
    `);

    const saved = [];
    for (const item of found) {
      insert.run(item.name, item.website, item.domain, query.trim(), city.trim(), item.snippet);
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
    'primary_email',
    'primary_phone',
    'subject',
    'body',
    'followup_body',
    'whatsapp_message',
    'whatsapp_followup',
    'niche',
    'city',
  ];
  const sets = [];
  const vals = [];
  for (const key of allowed) {
    if (key in (req.body || {}) && typeof req.body[key] === 'string') {
      sets.push(`${key} = ?`);
      vals.push(req.body[key]);
    }
  }
  if (sets.length > 0) {
    sets.push(`updated_at = datetime('now')`);
    vals.push(id);
    db.prepare(`UPDATE leads SET ${sets.join(', ')} WHERE id = ?`).run(...vals);
  }
  const updated = serializeLead(db.prepare('SELECT * FROM leads WHERE id = ?').get(id));
  res.json({ lead: updated });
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
    const waLimit = Number(settings.daily_wa_limit || 0); // 0 = unlimited
    const waToday = getWaSentTodayCount();
    if (waLimit > 0 && waToday >= waLimit) {
      return res.status(429).json({
        error: `Daily WhatsApp limit reached (${waToday}/${waLimit}). Set cap to 0 in Settings for unlimited.`,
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

// Send history log
app.get('/api/logs', (_, res) => {
  const logs = db
    .prepare('SELECT * FROM send_log ORDER BY id DESC LIMIT 100')
    .all();
  res.json({ logs });
});

// Serve built frontend if dist/ exists
const distDir = path.join(__dirname, '..', 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

process.on('uncaughtException', (err) => {
  console.error('[Kiks Outreach] Caught unhandled exception (kept alive):', err?.message || err);
});

process.on('unhandledRejection', (reason) => {
  console.error('[Kiks Outreach] Caught unhandled rejection (kept alive):', reason);
});

app.listen(PORT, '127.0.0.1', () => {
  console.log(`Kiks Outreach API listening on http://127.0.0.1:${PORT}`);
  autoResumeWhatsAppIfLinked();
  startFollowUpScheduler();
  autoBootAutopilot();
});
