import {
  db,
  getAllSettings,
  updateSettings,
  getSentTodayCount,
  getWaSentTodayCount,
  serializeLead,
} from '../db.js';
import { discoverLeads } from './discovery.js';
import { analyzeWebsite } from './scraper.js';
import { generatePitchWithGemini } from './gemini.js';
import { sendLeadEmail } from './mailer.js';
import { sendWhatsAppDirect, getWhatsAppStatus, onWhatsAppConnected } from './whatsapp.js';
import { getFollowUpStats, runDueFollowUps } from './followups.js';
import { verifyEmailDeliverable } from './verifier.js';
import { checkAndClaimForTeam } from './teamSync.js';

const ROTATE_EVERY_WA = 100;

const LEAD_TYPE_ROTATION = [
  { niche: 'D2C clothing brands', city: 'Bengaluru' },
  { niche: 'independent clothing & streetwear brands', city: 'New York, USA' },
  { niche: 'homegrown skincare brands', city: 'Bengaluru' },
  { niche: 'indie skincare & beauty brands', city: 'Los Angeles, USA' },
  { niche: 'boutique cafes & coffee roasters', city: 'Bengaluru' },
  { niche: 'specialty coffee roasters & beverage brands', city: 'Austin, USA' },
  { niche: 'independent jewelry labels', city: 'Bengaluru' },
  { niche: 'early stage SaaS & AI startups', city: 'San Francisco, USA' },
  { niche: 'interior design & architecture studios', city: 'Bengaluru' },
  { niche: 'modern home decor & ceramics brands', city: 'Brooklyn, USA' },
  { niche: 'boutique fitness & pilates studios', city: 'Bengaluru' },
  { niche: 'emerging wellness & supplement brands', city: 'Miami, USA' },
  { niche: 'new eyewear & accessories brands', city: 'Hyderabad' },
  { niche: 'artisan food & CPG startups', city: 'Chicago, USA' },
];

const US_CITIES = [
  'New York, USA',
  'Los Angeles, USA',
  'San Francisco, USA',
  'Austin, USA',
  'Brooklyn, USA',
  'Miami, USA',
  'Chicago, USA',
];

function getTotalWaSentAllTime() {
  const row = db
    .prepare("SELECT COUNT(*) AS c FROM send_log WHERE channel = 'whatsapp' AND status = 'sent'")
    .get();
  return Number(row?.c || 0);
}

function getLeadTypeRotationState() {
  const settings = getAllSettings();
  const offset = Number(settings.rotation_offset || 0);
  const totalWaSent = getTotalWaSentAllTime();
  const bucket = Math.floor(totalWaSent / ROTATE_EVERY_WA);
  const currentIndex = ((bucket + offset) % LEAD_TYPE_ROTATION.length + LEAD_TYPE_ROTATION.length) % LEAD_TYPE_ROTATION.length;
  const nextIndex = (currentIndex + 1) % LEAD_TYPE_ROTATION.length;
  const progressInCurrent = totalWaSent % ROTATE_EVERY_WA;

  return {
    everyWaMessages: ROTATE_EVERY_WA,
    totalWaSent,
    bucket,
    progressInCurrent,
    remainingBeforeSwitch: ROTATE_EVERY_WA - progressInCurrent,
    currentIndex,
    current: LEAD_TYPE_ROTATION[currentIndex],
    next: LEAD_TYPE_ROTATION[nextIndex],
    all: LEAD_TYPE_ROTATION,
  };
}

export function advanceLeadTypeManually() {
  const settings = getAllSettings();
  const nextOffset = Number(settings.rotation_offset || 0) + 1;
  updateSettings({ rotation_offset: String(nextOffset) });
  const rot = getLeadTypeRotationState();
  runtime.config.niche = rot.current.niche;
  runtime.config.city = rot.current.city;
  updateSettings({ autopilot_config: JSON.stringify(runtime.config) });
  log('ok', `Lead type switched -> "${rot.current.niche}" (${rot.current.city})`);
  return getAutopilotState();
}

export function selectLeadTypeIndex(index) {
  const idx = Number(index);
  if (!Number.isFinite(idx) || idx < 0 || idx >= LEAD_TYPE_ROTATION.length) {
    return getAutopilotState();
  }
  const totalWaSent = getTotalWaSentAllTime();
  const bucket = Math.floor(totalWaSent / ROTATE_EVERY_WA);
  const newOffset = ((idx - bucket) % LEAD_TYPE_ROTATION.length + LEAD_TYPE_ROTATION.length) % LEAD_TYPE_ROTATION.length;
  updateSettings({ rotation_offset: String(newOffset) });
  const chosen = LEAD_TYPE_ROTATION[idx];
  runtime.config.niche = chosen.niche;
  runtime.config.city = chosen.city;
  updateSettings({ autopilot_config: JSON.stringify(runtime.config) });
  log('ok', `Active lead target selected -> "${chosen.niche}" (${chosen.city})`);
  return getAutopilotState();
}

const runtime = {
  running: false,
  emailBatchRunning: false,
  abort: false,
  phase: 'idle',
  round: 0,
  queryCursor: 0,
  lastRotationBucket: -1,
  emailBackoffUntil: 0,
  lastEmailError: '',
  config: {
    niche: LEAD_TYPE_ROTATION[0].niche,
    city: LEAD_TYPE_ROTATION[0].city,
    limit: 8,
    tone: 'short',
    minFitScore: 60,
    sendEmail: true,
    sendWhatsApp: true,
    includeExisting: true,
    continuous: true,
    delaySeconds: 30,
  },
  stats: {
    rounds: 0,
    discovered: 0,
    analyzed: 0,
    qualified: 0,
    disqualified: 0,
    emailsSent: 0,
    waSent: 0,
    skipped: 0,
    errors: 0,
  },
  logs: [],
};

function log(level, message) {
  const entry = {
    time: new Date().toLocaleTimeString('en-IN', { hour12: false }),
    level,
    message,
  };
  runtime.logs.unshift(entry);
  if (runtime.logs.length > 200) runtime.logs.pop();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getEmailAutopilotStatus() {
  const settings = getAllSettings();
  const provider = settings.email_provider || 'resend';
  const configured =
    provider === 'resend' ? Boolean(settings.resend_api_key) : Boolean(settings.smtp_pass);
  const sentToday = getSentTodayCount();
  const dailyCap = Number(settings.daily_send_limit || 25);
  const minFit = Number(runtime.config.minFitScore ?? 60);
  const queued =
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM leads
         WHERE status NOT IN ('skipped')
           AND sent_at = ''
           AND primary_email != ''
           AND (fit_score >= ? OR fit_score = 0)`
      )
      .get(minFit)?.c || 0;

  let status = 'disconnected';
  if (!configured) status = 'setup_needed';
  else if (!runtime.config.sendEmail) status = 'paused';
  else if (sentToday >= dailyCap) status = 'cap_reached';
  else if (Date.now() < runtime.emailBackoffUntil) status = 'dns_pending';
  else if (runtime.emailBatchRunning || runtime.running) status = 'active';
  else status = 'ready';

  return {
    status,
    enabled: Boolean(runtime.config.sendEmail),
    configured,
    provider,
    fromEmail: settings.from_email || settings.smtp_user || '',
    sentToday,
    dailyCap,
    queued: Number(queued),
    batchRunning: runtime.emailBatchRunning,
    backoffActive: Date.now() < runtime.emailBackoffUntil,
    lastError: runtime.lastEmailError,
  };
}

export function getAutopilotState() {
  const rotation = getLeadTypeRotationState();
  return {
    running: runtime.running,
    phase: runtime.phase,
    round: runtime.round,
    config: runtime.config,
    stats: runtime.stats,
    logs: runtime.logs.slice(0, 80),
    whatsapp: getWhatsAppStatus(),
    email: getEmailAutopilotStatus(),
    followups: getFollowUpStats(),
    rotation,
  };
}

export function setEmailAutopilotEnabled(enabled) {
  runtime.config.sendEmail = Boolean(enabled);
  if (runtime.config.sendEmail) {
    runtime.emailBackoffUntil = 0;
    runtime.lastEmailError = '';
  }
  updateSettings({ autopilot_config: JSON.stringify(runtime.config) });
  log(
    runtime.config.sendEmail ? 'ok' : 'warn',
    runtime.config.sendEmail
      ? 'Email Autopilot ENABLED (25/day cap).'
      : 'Email Autopilot PAUSED (WhatsApp Autopilot unaffected).'
  );
  return getAutopilotState();
}

export function runEmailAutopilotBatch() {
  if (runtime.emailBatchRunning) {
    return getAutopilotState();
  }
  runtime.config.sendEmail = true;
  runtime.emailBackoffUntil = 0;
  runtime.lastEmailError = '';
  updateSettings({ autopilot_config: JSON.stringify(runtime.config) });

  (async () => {
    runtime.emailBatchRunning = true;
    try {
      const settings = getAllSettings();
      const provider = settings.email_provider || 'resend';
      const configured =
        provider === 'resend' ? Boolean(settings.resend_api_key) : Boolean(settings.smtp_pass);
      if (!configured) {
        runtime.lastEmailError = 'Configure your Resend API key or SMTP password in Settings first.';
        log('err', runtime.lastEmailError);
        return;
      }

      const dailyCap = Number(settings.daily_send_limit || 25);
      const minFit = Number(runtime.config.minFitScore ?? 60);
      const rows = db
        .prepare(
          `SELECT * FROM leads
           WHERE status NOT IN ('skipped')
             AND sent_at = ''
             AND primary_email != ''
             AND subject != ''
             AND body != ''
             AND fit_score >= ?
           ORDER BY fit_score DESC, id DESC
           LIMIT ?`
        )
        .all(minFit, dailyCap);

      if (rows.length === 0) {
        log('info', 'Email Autopilot: no unsent qualified email drafts waiting right now.');
        return;
      }

      log('info', `Email Autopilot started — processing up to ${rows.length} qualified lead(s) (cap ${dailyCap}/day).`);

      for (const row of rows) {
        if (!runtime.config.sendEmail) break;
        const sentToday = getSentTodayCount();
        if (sentToday >= dailyCap) {
          log('warn', `Email daily cap reached (${sentToday}/${dailyCap}) — stopping email batch for today.`);
          break;
        }

        const alreadyEmailed = db
          .prepare(
            "SELECT id FROM send_log WHERE lower(to_email) = lower(?) AND status = 'sent' AND (channel IS NULL OR channel = 'email')"
          )
          .get(row.primary_email);
        if (alreadyEmailed) continue;

        const mxCheck = await verifyEmailDeliverable(row.primary_email);
        if (!mxCheck.ok) {
          log('warn', `MX VERIFIER SKIPPED ${row.primary_email} — ${mxCheck.reason}`);
          continue;
        }

        const teamLock = await checkAndClaimForTeam({
          domain: row.domain,
          email: row.primary_email,
          phone: row.primary_phone,
        });
        if (!teamLock.allowed) {
          log('warn', `TEAM LOCK SKIPPED ${row.domain} — already claimed by ${teamLock.claimedBy}`);
          continue;
        }

        try {
          const info = await sendLeadEmail({
            settings,
            to: row.primary_email,
            subject: row.subject,
            body: row.body,
          });
          db.prepare(
            `INSERT INTO send_log (lead_id, channel, to_email, subject, status, message_id)
             VALUES (?, 'email', ?, ?, 'sent', ?)`
          ).run(row.id, row.primary_email, row.subject, info.messageId);
          db.prepare(
            `UPDATE leads SET status = 'sent', sent_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`
          ).run(row.id);
          runtime.stats.emailsSent++;
          runtime.lastEmailError = '';
          log('ok', `EMAIL SENT (${sentToday + 1}/${dailyCap}) -> ${row.primary_email} (${row.name})`);
          await sleep(10000 + Math.floor(Math.random() * 8000));
        } catch (err) {
          runtime.lastEmailError = err.message;
          db.prepare(
            `INSERT INTO send_log (lead_id, channel, to_email, subject, status, error)
             VALUES (?, 'email', ?, ?, 'failed', ?)`
          ).run(row.id, row.primary_email, row.subject, err.message);
          runtime.stats.errors++;
          if (/not verified|verify a domain|testing emails/i.test(err.message)) {
            runtime.emailBackoffUntil = Date.now() + 10 * 60 * 1000;
            log('warn', `Email Autopilot paused 10 min: ${err.message}`);
            break;
          }
          log('err', `Email failed (${row.primary_email}): ${err.message}`);
        }
      }
    } finally {
      runtime.emailBatchRunning = false;
    }
  })().catch((err) => {
    runtime.lastEmailError = err.message;
    runtime.emailBatchRunning = false;
  });

  return getAutopilotState();
}

export function stopAutopilot() {
  runtime.abort = true;
  updateSettings({ autopilot_enabled: 'false' });
  log('warn', 'Stop requested — finishing current step and pausing Autopilot.');
  return getAutopilotState();
}

function loadSavedConfig() {
  const settings = getAllSettings();
  if (!settings.autopilot_config) return {};
  try {
    return JSON.parse(settings.autopilot_config);
  } catch {
    return {};
  }
}

/**
 * Zero-touch auto-boot: automatically resumes continuous Autopilot on server start
 * and whenever WhatsApp reconnects — no manual click required.
 */
export function autoBootAutopilot() {
  onWhatsAppConnected(() => {
    const settings = getAllSettings();
    if (settings.autopilot_enabled !== 'false' && !runtime.running) {
      log('ok', 'WhatsApp connected — waking Autopilot automatically.');
      startAutopilot(loadSavedConfig());
    }
  });

  setTimeout(() => {
    const settings = getAllSettings();
    if (settings.autopilot_enabled === 'false') {
      log('info', 'Autopilot is paused by user setting. Click Start to resume.');
      return;
    }
    if (!runtime.running) {
      log('info', 'Zero-touch auto-boot active — starting autonomous outreach loop automatically.');
      startAutopilot(loadSavedConfig());
    }
  }, 6000);
}

/**
 * Full Continuous Autonomous Hunter:
 * - Hunts early-stage brands needing websites, media/reels, or AI automation
 * - Qualifies every lead via Gemini ICP score (skips blogs, directories, agencies, giants)
 * - Strictly enforces 25/day email cap to keep kiksstudios.com out of spam
 * - Runs WhatsApp with NO daily cap (continuously finding & messaging fresh qualified leads)
 */
export function startAutopilot(userConfig = {}) {
  if (runtime.running) {
    return getAutopilotState();
  }

  runtime.config = {
    ...runtime.config,
    ...userConfig,
    limit: Math.min(Math.max(Number(userConfig.limit ?? runtime.config.limit) || 8, 1), 20),
    minFitScore: Math.min(Math.max(Number(userConfig.minFitScore ?? runtime.config.minFitScore) || 60, 0), 95),
    delaySeconds: Math.min(Math.max(Number(userConfig.delaySeconds ?? runtime.config.delaySeconds) || 30, 5), 180),
    continuous: Boolean(userConfig.continuous ?? runtime.config.continuous),
  };

  updateSettings({
    autopilot_enabled: 'true',
    autopilot_config: JSON.stringify(runtime.config),
  });

  runAutopilotLoop().catch((err) => {
    log('err', `Autopilot fatal error: ${err.message}`);
    runtime.running = false;
    runtime.phase = 'idle';
  });

  return getAutopilotState();
}

async function runAutopilotLoop() {
  const cfg = runtime.config;
  runtime.running = true;
  runtime.abort = false;
  runtime.round = 0;
  runtime.stats = {
    rounds: 0,
    discovered: 0,
    analyzed: 0,
    qualified: 0,
    disqualified: 0,
    emailsSent: 0,
    waSent: 0,
    skipped: 0,
    errors: 0,
  };

  log(
    'info',
    `Autopilot launched (${cfg.continuous ? 'CONTINUOUS HUNTER' : 'SINGLE RUN'}) — Min ICP Fit: ${cfg.minFitScore}/100 | Email cap: 25/day | WhatsApp cap: 25/day`
  );

  while (!runtime.abort) {
    const settings = getAllSettings();
    const waStatus = getWhatsAppStatus();
    const waReady =
      waStatus.status === 'connected' ||
      Boolean(settings.wa_phone_number_id && settings.wa_access_token);
    const provider = settings.email_provider || 'resend';
    const emailConfigured =
      provider === 'resend' ? Boolean(settings.resend_api_key) : Boolean(settings.smtp_pass);
    const emailReady = emailConfigured && Date.now() >= runtime.emailBackoffUntil;

    // If neither channel can send yet (e.g. waiting for WhatsApp QR scan or Resend DNS verification),
    // stay alive in low-CPU standby and auto-resume the moment either channel comes online.
    if (!waReady && !emailReady) {
      runtime.phase = 'standby — waiting for WhatsApp link or verified Email domain (auto-checking every 20s)';
      for (let s = 0; s < 20 && !runtime.abort; s++) {
        await sleep(1000);
        const liveWa = getWhatsAppStatus();
        if (liveWa.status === 'connected') break;
      }
      continue;
    }

    runtime.round++;
    runtime.stats.rounds = runtime.round;

    // 0. Automatically process any due 3-day Email & WhatsApp follow-ups first
    if (settings.auto_followup_enabled !== 'false') {
      const fuStats = getFollowUpStats();
      if ((waReady && fuStats.dueWa > 0) || (emailReady && fuStats.dueEmail > 0)) {
        runtime.phase = `Round ${runtime.round}: sending due 3-day follow-ups`;
        await runDueFollowUps({ onLog: log });
      }
    }

    // Auto-switch lead type (niche + city) every 100 WhatsApp messages sent!
    const rot = getLeadTypeRotationState();
    if (runtime.lastRotationBucket === -1) {
      runtime.lastRotationBucket = rot.bucket;
    } else if (rot.bucket > runtime.lastRotationBucket) {
      runtime.lastRotationBucket = rot.bucket;
      runtime.config.niche = rot.current.niche;
      runtime.config.city = rot.current.city;
      updateSettings({ autopilot_config: JSON.stringify(runtime.config) });
      log(
        'ok',
        `100 WHATSAPP MILESTONE (${rot.totalWaSent} sent) — auto-switched lead type to "${rot.current.niche}" (${rot.current.city})!`
      );
    }

    const activeNiche = (runtime.config.niche || rot.current.niche).trim();
    const configuredCity = (runtime.config.city || rot.current.city).trim();
    // Hunt BOTH Bengaluru/India AND US clients by alternating odd/even rounds when in Continuous Mode
    const isUsConfigured = /\b(usa|united states|new york|los angeles|san francisco|austin|brooklyn|miami|chicago)\b/i.test(configuredCity);
    const activeCity =
      cfg.continuous && runtime.round % 2 === 0
        ? isUsConfigured
          ? 'Bengaluru'
          : US_CITIES[Math.floor(runtime.round / 2) % US_CITIES.length]
        : configuredCity;

    // Rotate discovery mode occasionally (every 3rd round hunts No-Website/Linktree or US Launches!)
    const sourceType =
      cfg.continuous && runtime.round % 3 === 0
        ? runtime.round % 6 === 0
          ? 'us_launches'
          : 'no_website'
        : 'web';

    runtime.phase = `Round ${runtime.round} [${sourceType}]: hunting "${activeNiche}" in ${activeCity} (${rot.progressInCurrent}/100 WA in niche)`;
    const targetIds = new Set();

    // 1. Discover fresh early-stage brands
    try {
      const found = await discoverLeads({
        query: activeNiche,
        city: activeCity,
        limit: cfg.limit,
        serperApiKey: settings.serper_api_key,
        queryIndex: runtime.queryCursor++,
        sourceType,
      });

      const insert = db.prepare(`
        INSERT OR IGNORE INTO leads (name, website, domain, niche, city, raw_excerpt, source_type, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'discovered')
      `);

      let newCount = 0;
      for (const item of found) {
        const res = insert.run(
          item.name,
          item.website,
          item.domain,
          activeNiche,
          activeCity,
          item.snippet,
          sourceType
        );
        if (res.changes > 0) newCount++;
        const row = db.prepare('SELECT id, status, whatsapp_sent_at FROM leads WHERE website = ?').get(item.website);
        if (row && row.status !== 'skipped' && (row.status !== 'sent' || !row.whatsapp_sent_at)) {
          targetIds.add(row.id);
        }
      }
      runtime.stats.discovered += newCount;
      log('ok', `[Round ${runtime.round}] Query found ${found.length} sites (${newCount} brand-new).`);
    } catch (err) {
      runtime.stats.errors++;
      log('err', `Discovery error: ${err.message}`);
    }

    // 2. Include unsent leads already in queue (so leads discovered before WA/Email came online get contacted automatically)
    if (cfg.includeExisting) {
      const pendingRows = db
        .prepare(
          `SELECT id FROM leads
           WHERE status NOT IN ('skipped')
             AND (
               (sent_at = '' AND primary_email != '' AND ? = 1)
               OR (whatsapp_sent_at = '' AND primary_phone != '' AND ? = 1)
               OR status = 'discovered'
             )
           ORDER BY id DESC LIMIT ?`
        )
        .all(emailReady ? 1 : 0, waReady ? 1 : 0, cfg.limit);
      for (const r of pendingRows) targetIds.add(r.id);
    }

    const ids = [...targetIds];
    if (ids.length === 0) {
      if (!cfg.continuous) {
        log('warn', 'No fresh leads found in this round.');
        break;
      }
      log('info', 'All sites from that query were already processed — rotating query in 10s...');
      for (let s = 0; s < 10 && !runtime.abort; s++) await sleep(1000);
      continue;
    }

    // 3. Scrape -> Gemini ICP Qualification -> Auto-Send
    for (let i = 0; i < ids.length; i++) {
      if (runtime.abort) break;

      const id = ids[i];
      const row = db.prepare('SELECT * FROM leads WHERE id = ?').get(id);
      if (!row || row.status === 'skipped') continue;

      let lead = serializeLead(row);
      runtime.phase = `Round ${runtime.round} (${i + 1}/${ids.length}): ${lead.domain}`;

      // 3a. Scrape & Qualify with Gemini if not yet scored/drafted
      if (!lead.fit_score || !lead.body || !lead.whatsapp_message) {
        try {
          log('info', `Inspecting ${lead.domain} for early-stage signals, email & WhatsApp...`);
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
            tone: cfg.tone || 'short',
            apiKey: settings.gemini_api_key,
            model: settings.gemini_model,
          });

          const isQualified = pitch.fit_score >= cfg.minFitScore;
          const nextStatus =
            lead.status === 'sent' ? 'sent' : isQualified ? 'drafted' : 'skipped';

          db.prepare(`
            UPDATE leads
            SET name = ?, founder_name = ?, emails = ?, primary_email = ?, phones = ?, primary_phone = ?,
                socials = ?, audit_signals = ?, raw_excerpt = ?, stage = ?,
                fit_score = ?, fit_reason = ?, usp_summary = ?, pitch_angle = ?,
                tone = ?, subject = ?, body = ?, followup_body = ?,
                whatsapp_message = ?, whatsapp_followup = ?,
                status = ?, updated_at = datetime('now')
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
            pitch.fit_score,
            pitch.fit_reason,
            pitch.usp_summary,
            pitch.pitch_angle,
            cfg.tone || 'short',
            pitch.subject,
            pitch.body,
            pitch.followup_body,
            pitch.whatsapp_message,
            pitch.whatsapp_followup,
            nextStatus,
            id
          );

          lead = serializeLead(db.prepare('SELECT * FROM leads WHERE id = ?').get(id));
          runtime.stats.analyzed++;

          if (!isQualified) {
            runtime.stats.disqualified++;
            log(
              'warn',
              `SKIPPED ${lead.domain} (Fit ${lead.fit_score}/100 < ${cfg.minFitScore}) — ${lead.fit_reason}`
            );
            continue;
          }

          runtime.stats.qualified++;
          log(
            'ok',
            `QUALIFIED ${lead.name} (Fit ${lead.fit_score}/100) — ${lead.fit_reason} | Email: ${lead.primary_email || 'none'} | WA: ${lead.primary_phone ? `+${lead.primary_phone}` : 'none'}`
          );
        } catch (err) {
          runtime.stats.errors++;
          log('err', `Could not analyze ${lead.domain}: ${err.message}`);
          continue;
        }
      } else if (lead.fit_score < cfg.minFitScore) {
        runtime.stats.disqualified++;
        log('warn', `Skipped ${lead.domain} (Fit ${lead.fit_score}/100 below threshold).`);
        continue;
      }

      if (runtime.abort) break;
      let didSendAny = false;

      // Team Lead Lock: ensure no other Kiks Studios teammate already contacted this domain/email/phone
      const claimCheck = await checkAndClaimForTeam({
        domain: lead.domain,
        email: lead.primary_email,
        phone: lead.primary_phone,
      });
      if (!claimCheck.allowed) {
        runtime.stats.skipped++;
        log('warn', `TEAM LOCK SKIPPED ${lead.domain} — already claimed by ${claimCheck.claimedBy}`);
        continue;
      }

      // 3b. Auto-send Email (strict 25/day spam-protection cap + Pre-send MX Verifier!)
      const canTryEmail =
        cfg.sendEmail &&
        emailConfigured &&
        Date.now() >= runtime.emailBackoffUntil &&
        lead.primary_email &&
        lead.subject &&
        lead.body;

      if (canTryEmail) {
        const dailyEmailCap = Number(settings.daily_send_limit || 25);
        const sentToday = getSentTodayCount();
        const alreadyEmailed = db
          .prepare(
            "SELECT id FROM send_log WHERE lower(to_email) = lower(?) AND status = 'sent' AND (channel IS NULL OR channel = 'email')"
          )
          .get(lead.primary_email);

        if (alreadyEmailed) {
          runtime.stats.skipped++;
        } else if (sentToday >= dailyEmailCap) {
          log(
            'warn',
            `Email daily cap reached (${sentToday}/${dailyEmailCap}) — pausing emails today to avoid spam; continuing WhatsApp.`
          );
        } else {
          const mxCheck = await verifyEmailDeliverable(lead.primary_email);
          if (!mxCheck.ok) {
            runtime.stats.skipped++;
            log('warn', `MX VERIFIER SKIPPED ${lead.primary_email} — ${mxCheck.reason}`);
          } else {
            try {
              const info = await sendLeadEmail({
                settings,
                to: lead.primary_email,
                subject: lead.subject,
                body: lead.body,
              });
              db.prepare(
                `INSERT INTO send_log (lead_id, channel, to_email, subject, status, message_id)
                 VALUES (?, 'email', ?, ?, 'sent', ?)`
              ).run(id, lead.primary_email, lead.subject, info.messageId);
              db.prepare(
                `UPDATE leads SET status = 'sent', sent_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`
              ).run(id);
              runtime.stats.emailsSent++;
              runtime.lastEmailError = '';
              didSendAny = true;
              log('ok', `EMAIL SENT (${sentToday + 1}/${dailyEmailCap}) -> ${lead.primary_email}`);
            } catch (err) {
              runtime.lastEmailError = err.message;
              db.prepare(
                `INSERT INTO send_log (lead_id, channel, to_email, subject, status, error)
                 VALUES (?, 'email', ?, ?, 'failed', ?)`
              ).run(id, lead.primary_email, lead.subject, err.message);
              runtime.stats.errors++;
              if (/not verified|verify a domain|testing emails/i.test(err.message)) {
                runtime.emailBackoffUntil = Date.now() + 10 * 60 * 1000;
                log(
                  'warn',
                  `Resend domain verification still pending — auto-pausing email retries for 10 min while continuing WhatsApp.`
                );
              } else {
                log('err', `Email failed (${lead.primary_email}): ${err.message}`);
              }
            }
          }
        }
      }

      if (runtime.abort) break;

      // 3c. Auto-send WhatsApp DM (strict 25/day safety cap!)
      const liveWaNow = getWhatsAppStatus();
      const canTryWa =
        cfg.sendWhatsApp &&
        (liveWaNow.status === 'connected' || Boolean(settings.wa_phone_number_id && settings.wa_access_token)) &&
        lead.primary_phone &&
        lead.whatsapp_message;

      if (canTryWa) {
        const waCap = Number(settings.daily_wa_limit || 25);
        const waToday = getWaSentTodayCount();
        const waTarget = `+${lead.primary_phone}`;
        const alreadyWa = db
          .prepare("SELECT id FROM send_log WHERE to_email = ? AND status = 'sent' AND channel = 'whatsapp'")
          .get(waTarget);

        if (alreadyWa) {
          runtime.stats.skipped++;
        } else if (waCap > 0 && waToday >= waCap) {
          log('warn', `WhatsApp daily cap reached (${waToday}/${waCap}) — pausing WhatsApp sends until tomorrow.`);
        } else {
          try {
            const info = await sendWhatsAppDirect({
              settings,
              phone: lead.primary_phone,
              message: lead.whatsapp_message,
            });
            db.prepare(
              `INSERT INTO send_log (lead_id, channel, to_email, subject, status, message_id)
               VALUES (?, 'whatsapp', ?, ?, 'sent', ?)`
            ).run(id, waTarget, lead.whatsapp_message.slice(0, 72), info.messageId);
            db.prepare(
              `UPDATE leads SET status = 'sent', whatsapp_sent_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`
            ).run(id);
            runtime.stats.waSent++;
            didSendAny = true;
            log('ok', `WHATSAPP SENT (#${waToday + 1} today) -> ${waTarget} (${lead.name})`);
          } catch (err) {
            db.prepare(
              `INSERT INTO send_log (lead_id, channel, to_email, subject, status, error)
               VALUES (?, 'whatsapp', ?, ?, 'failed', ?)`
            ).run(id, waTarget, lead.whatsapp_message.slice(0, 72), err.message);
            runtime.stats.errors++;
            log('err', `WhatsApp failed (${waTarget}): ${err.message}`);
          }
        }
      }

      // 3d. Human-paced cooldown between outbound sends
      if (didSendAny && !runtime.abort) {
        const jitter = Math.round(cfg.delaySeconds * (0.8 + Math.random() * 0.45));
        runtime.phase = `cooling down ${jitter}s before next lead...`;
        for (let sec = 0; sec < jitter && !runtime.abort; sec++) {
          await sleep(1000);
        }
      }
    }

    if (!cfg.continuous || runtime.abort) break;

    runtime.phase = `Round ${runtime.round} done — hunting next batch in 15s...`;
    log('info', `Round ${runtime.round} finished. Rotating query to hunt fresh potential clients in 15s...`);
    for (let s = 0; s < 15 && !runtime.abort; s++) {
      await sleep(1000);
    }
  }

  runtime.running = false;
  runtime.phase = 'idle';
  log(
    'ok',
    `Autopilot stopped — Qualified: ${runtime.stats.qualified}, Disqualified: ${runtime.stats.disqualified}, Emails: ${runtime.stats.emailsSent}, WhatsApps: ${runtime.stats.waSent}.`
  );
}
