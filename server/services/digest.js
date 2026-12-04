import {
  db,
  getAllSettings,
  updateSettings,
  getSentTodayCount,
  getWaSentTodayCount,
} from '../db.js';
import { sendWhatsAppDirect, getWhatsAppStatus, normalizeWhatsAppNumber } from './whatsapp.js';

let digestTimer = null;

export function buildDailyDigestText() {
  const settings = getAllSettings();
  const todayLeads =
    db
      .prepare(`SELECT COUNT(*) AS c FROM leads WHERE date(created_at) = date('now')`)
      .get()?.c || 0;
  const waToday = getWaSentTodayCount();
  const emailToday = getSentTodayCount();
  const emailCap = Number(settings.daily_send_limit || 25);
  const followupsToday =
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM send_log
         WHERE status = 'sent'
           AND channel IN ('whatsapp-followup', 'email-followup')
           AND date(sent_at) = date('now')`
      )
      .get()?.c || 0;
  const hotReplies =
    db
      .prepare(
        `SELECT COUNT(*) AS c FROM leads
         WHERE reply_intent IN ('hot', 'question', 'warm')
           AND pipeline_stage NOT IN ('won', 'lost')`
      )
      .get()?.c || 0;
  const callsBooked =
    db
      .prepare(`SELECT COUNT(*) AS c FROM leads WHERE pipeline_stage = 'call_booked'`)
      .get()?.c || 0;

  const dateLabel = new Date().toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  return [
    `Kiks Outreach Daily Digest (${dateLabel})`,
    `- New leads discovered today: ${todayLeads}`,
    `- WhatsApp cold texts sent today: ${waToday}`,
    `- Cold emails sent today: ${emailToday} / ${emailCap}`,
    `- 3-day follow-ups sent today: ${followupsToday}`,
    `- Active hot/warm replies waiting: ${hotReplies}`,
    `- Calls currently booked: ${callsBooked}`,
  ].join('\n');
}

export async function sendDailyDigestNow() {
  const settings = getAllSettings();
  const waStatus = getWhatsAppStatus();
  const target = normalizeWhatsAppNumber(settings.alert_whatsapp_phone || waStatus.mePhone || '');
  if (!target) {
    throw new Error('Set your Alert WhatsApp Phone in Settings (or link WhatsApp) to send the daily digest.');
  }
  const text = buildDailyDigestText();
  const info = await sendWhatsAppDirect({ settings, phone: target, message: text });
  const todayIso = new Date().toISOString().slice(0, 10);
  updateSettings({ last_digest_date: todayIso });
  return { ok: true, to: `+${target}`, messageId: info.messageId, text };
}

/**
 * Checks for any booked calls starting within the next 65 minutes and sends
 * an automatic polite WhatsApp reminder + pings Bhumith with the pre-call brief.
 */
export async function runCallReminders() {
  const settings = getAllSettings();
  const waStatus = getWhatsAppStatus();
  if (waStatus.status !== 'connected' && !(settings.wa_phone_number_id && settings.wa_access_token)) {
    return { sent: 0 };
  }

  const rows = db
    .prepare(
      `SELECT * FROM leads
       WHERE pipeline_stage = 'call_booked'
         AND call_at != ''
         AND call_reminder_sent_at = ''`
    )
    .all();

  let sent = 0;
  const now = Date.now();
  const alertPhone = normalizeWhatsAppNumber(settings.alert_whatsapp_phone || waStatus.mePhone || '');

  for (const lead of rows) {
    const callMs = Date.parse(lead.call_at);
    if (!Number.isFinite(callMs)) continue;
    const minsUntil = (callMs - now) / 60000;
    // Trigger reminder between 5 and 65 minutes before the scheduled call
    if (minsUntil < 5 || minsUntil > 65) continue;

    const greet = (lead.founder_name || lead.name || '').trim();
    if (lead.primary_phone) {
      const reminderText = `Hey ${greet || 'there'}, quick reminder about our Kiks Studios call in about an hour. Looking forward to chatting!`;
      try {
        await sendWhatsAppDirect({ settings, phone: lead.primary_phone, message: reminderText });
        db.prepare(
          `INSERT INTO send_log (lead_id, channel, to_email, subject, status)
           VALUES (?, 'whatsapp-reminder', ?, ?, 'sent')`
        ).run(lead.id, `+${lead.primary_phone}`, reminderText.slice(0, 72));
        sent++;
      } catch {
        // continue
      }
    }

    if (alertPhone) {
      const brief = [
        `[CALL IN 1 HR] ${lead.name} (${lead.domain})`,
        `USP: ${lead.usp_summary || 'See dashboard'}`,
        `Pitch angle: ${lead.pitch_angle || 'Custom site / shoots / branding'}`,
        lead.call_notes ? `Notes: ${lead.call_notes}` : '',
      ]
        .filter(Boolean)
        .join('\n');
      sendWhatsAppDirect({ settings, phone: alertPhone, message: brief }).catch(() => {});
    }

    db.prepare(
      `UPDATE leads SET call_reminder_sent_at = datetime('now'), updated_at = datetime('now') WHERE id = ?`
    ).run(lead.id);
  }

  return { sent };
}

/** Background minute-level checker for 9 PM daily digest & 1-hour call reminders */
export function startDigestAndReminderScheduler() {
  clearInterval(digestTimer);
  const tick = async () => {
    try {
      await runCallReminders();
    } catch {
      // ignore transient errors
    }

    const settings = getAllSettings();
    if (settings.daily_digest_enabled === 'false') return;
    const targetTime = (settings.daily_digest_time || '21:00').trim();
    const nowIst = new Date(
      new Date().toLocaleString('en-US', { timeZone: 'Asia/Kolkata' })
    );
    const hh = String(nowIst.getHours()).padStart(2, '0');
    const mm = String(nowIst.getMinutes()).padStart(2, '0');
    const currentHm = `${hh}:${mm}`;
    const todayKey = `${nowIst.getFullYear()}-${String(nowIst.getMonth() + 1).padStart(2, '0')}-${String(
      nowIst.getDate()
    ).padStart(2, '0')}`;

    if (currentHm >= targetTime && settings.last_digest_date !== todayKey) {
      const waStatus = getWhatsAppStatus();
      if (waStatus.status === 'connected') {
        sendDailyDigestNow().catch(() => {});
      }
    }
  };

  setTimeout(tick, 60000);
  digestTimer = setInterval(tick, 5 * 60 * 1000);
}
