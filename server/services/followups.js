import {
  db,
  getAllSettings,
  getSentTodayCount,
  getWaSentTodayCount,
} from '../db.js';
import { sendLeadEmail } from './mailer.js';
import { sendWhatsAppDirect, getWhatsAppStatus } from './whatsapp.js';
import { verifyEmailDeliverable } from './verifier.js';

let running = false;
let schedulerTimer = null;
let lastRunAt = '';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

export function getFollowUpStats() {
  const settings = getAllSettings();
  const days = Math.max(1, Number(settings.followup_days || 3));
  const modifier = `+${days} days`;

  const dueEmail = db
    .prepare(
      `SELECT COUNT(*) AS c FROM leads
       WHERE sent_at != '' AND email_followup_sent_at = '' AND replied_at = ''
         AND primary_email != '' AND followup_body != ''
         AND datetime(sent_at, ?) <= datetime('now')`
    )
    .get(modifier)?.c || 0;

  const scheduledEmail = db
    .prepare(
      `SELECT COUNT(*) AS c FROM leads
       WHERE sent_at != '' AND email_followup_sent_at = '' AND replied_at = ''
         AND primary_email != ''`
    )
    .get()?.c || 0;

  const sentEmail = db
    .prepare(`SELECT COUNT(*) AS c FROM leads WHERE email_followup_sent_at != ''`)
    .get()?.c || 0;

  const dueWa = db
    .prepare(
      `SELECT COUNT(*) AS c FROM leads
       WHERE whatsapp_sent_at != '' AND wa_followup_sent_at = '' AND replied_at = ''
         AND primary_phone != ''
         AND datetime(whatsapp_sent_at, ?) <= datetime('now')`
    )
    .get(modifier)?.c || 0;

  const scheduledWa = db
    .prepare(
      `SELECT COUNT(*) AS c FROM leads
       WHERE whatsapp_sent_at != '' AND wa_followup_sent_at = '' AND replied_at = ''
         AND primary_phone != ''`
    )
    .get()?.c || 0;

  const sentWa = db
    .prepare(`SELECT COUNT(*) AS c FROM leads WHERE wa_followup_sent_at != ''`)
    .get()?.c || 0;

  const replied = db
    .prepare(`SELECT COUNT(*) AS c FROM leads WHERE replied_at != ''`)
    .get()?.c || 0;

  return {
    days,
    enabled: settings.auto_followup_enabled !== 'false',
    running,
    lastRunAt,
    dueEmail: Number(dueEmail),
    scheduledEmail: Number(scheduledEmail),
    sentEmail: Number(sentEmail),
    dueWa: Number(dueWa),
    scheduledWa: Number(scheduledWa),
    sentWa: Number(sentWa),
    replied: Number(replied),
  };
}

/**
 * Automatically send all due 3-day follow-ups across Email (respecting 25/day cap)
 * and WhatsApp (uncapped), skipping anyone who already replied.
 */
export async function runDueFollowUps({ onLog } = {}) {
  if (running) return { skipped: true, reason: 'Already running' };
  running = true;
  lastRunAt = new Date().toLocaleTimeString('en-IN', { hour12: false });

  const emit = (level, msg) => {
    if (onLog) onLog(level, msg);
    else console.log(`[FollowUp:${level}] ${msg}`);
  };

  let emailsSent = 0;
  let waSent = 0;
  let errors = 0;

  try {
    const settings = getAllSettings();
    const days = Math.max(1, Number(settings.followup_days || 3));
    const modifier = `+${days} days`;

    // 1. Due 3-day WhatsApp follow-ups (no daily cap when daily_wa_limit == 0)
    const waStatus = getWhatsAppStatus();
    const canSendWa =
      waStatus.status === 'connected' ||
      Boolean(settings.wa_phone_number_id && settings.wa_access_token);

    if (canSendWa) {
      const dueWaLeads = db
        .prepare(
          `SELECT * FROM leads
           WHERE whatsapp_sent_at != '' AND wa_followup_sent_at = '' AND replied_at = ''
             AND primary_phone != ''
             AND datetime(whatsapp_sent_at, ?) <= datetime('now')
           ORDER BY whatsapp_sent_at ASC`
        )
        .all(modifier);

      for (const lead of dueWaLeads) {
        const waCap = Number(settings.daily_wa_limit || 25);
        const waToday = getWaSentTodayCount();
        if (waCap > 0 && waToday >= waCap) break;

        const greetTarget =
          (lead.founder_name || '').trim() ||
          (lead.name && lead.name.length <= 36 ? lead.name.trim() : 'team');
        const text =
          (lead.whatsapp_followup || '').trim() ||
          `Hey ${greetTarget}, just checking in on my text from a few days ago in case you missed it. Let me know if you ever need a hand with shoots or the website.`;

        try {
          const info = await sendWhatsAppDirect({
            settings,
            phone: lead.primary_phone,
            message: text,
          });
          db.prepare(
            `INSERT INTO send_log (lead_id, channel, to_email, subject, status, message_id)
             VALUES (?, 'whatsapp-followup', ?, ?, 'sent', ?)`
          ).run(lead.id, `+${lead.primary_phone}`, text.slice(0, 72), info.messageId);
          db.prepare(
            `UPDATE leads SET wa_followup_sent_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`
          ).run(lead.id);
          waSent++;
          emit('ok', `3-DAY WHATSAPP FOLLOW-UP SENT -> +${lead.primary_phone} (${lead.name})`);
          await sleep(15000 + Math.floor(Math.random() * 10000));
        } catch (err) {
          errors++;
          db.prepare(
            `INSERT INTO send_log (lead_id, channel, to_email, subject, status, error)
             VALUES (?, 'whatsapp-followup', ?, ?, 'failed', ?)`
          ).run(lead.id, `+${lead.primary_phone}`, text.slice(0, 72), err.message);
          emit('err', `3-day WhatsApp follow-up failed (+${lead.primary_phone}): ${err.message}`);
        }
      }
    }

    // 2. Due 3-day Email follow-ups (respects strict 25/day email cap!)
    const provider = settings.email_provider || 'resend';
    const canSendEmail =
      provider === 'resend' ? Boolean(settings.resend_api_key) : Boolean(settings.smtp_pass);

    if (canSendEmail) {
      const dueEmailLeads = db
        .prepare(
          `SELECT * FROM leads
           WHERE sent_at != '' AND email_followup_sent_at = '' AND replied_at = ''
             AND primary_email != '' AND followup_body != ''
             AND datetime(sent_at, ?) <= datetime('now')
           ORDER BY sent_at ASC`
        )
        .all(modifier);

      for (const lead of dueEmailLeads) {
        const emailCap = Number(settings.daily_send_limit || 25);
        const sentToday = getSentTodayCount();
        if (sentToday >= emailCap) {
          emit('warn', `Email daily cap reached (${sentToday}/${emailCap}) — postponing remaining 3-day email follow-ups to tomorrow.`);
          break;
        }

        const mxCheck = await verifyEmailDeliverable(lead.primary_email);
        if (!mxCheck.ok) {
          emit('warn', `Skipping 3-day email follow-up (${lead.primary_email}): ${mxCheck.reason}`);
          continue;
        }

        const subject = lead.subject.startsWith('Re:') ? lead.subject : `Re: ${lead.subject}`;
        try {
          const info = await sendLeadEmail({
            settings,
            to: lead.primary_email,
            subject,
            body: lead.followup_body,
          });
          db.prepare(
            `INSERT INTO send_log (lead_id, channel, to_email, subject, status, message_id)
             VALUES (?, 'email-followup', ?, ?, 'sent', ?)`
          ).run(lead.id, lead.primary_email, subject, info.messageId);
          db.prepare(
            `UPDATE leads SET email_followup_sent_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`
          ).run(lead.id);
          emailsSent++;
          emit('ok', `3-DAY EMAIL FOLLOW-UP SENT -> ${lead.primary_email} ("${subject}")`);
          await sleep(10000 + Math.floor(Math.random() * 8000));
        } catch (err) {
          errors++;
          db.prepare(
            `INSERT INTO send_log (lead_id, channel, to_email, subject, status, error)
             VALUES (?, 'email-followup', ?, ?, 'failed', ?)`
          ).run(lead.id, lead.primary_email, subject, err.message);
          emit('err', `3-day email follow-up failed (${lead.primary_email}): ${err.message}`);
        }
      }
    }
  } finally {
    running = false;
  }

  return { ok: true, emailsSent, waSent, errors };
}

/** Background timer that checks every 15 minutes for any leads past 3 days */
export function startFollowUpScheduler() {
  clearInterval(schedulerTimer);
  const tick = () => {
    const settings = getAllSettings();
    if (settings.auto_followup_enabled === 'false') return;
    runDueFollowUps().catch(() => {});
  };
  setTimeout(tick, 45000);
  schedulerTimer = setInterval(tick, 15 * 60 * 1000);
}
