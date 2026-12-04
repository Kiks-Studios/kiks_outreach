import { db, getAllSettings, serializeLead } from '../db.js';
import { sendWhatsAppDirect, normalizeWhatsAppNumber } from './whatsapp.js';

/**
 * Use Gemini (with fast regex fallback) to classify an incoming WhatsApp lead reply
 * into hot | warm | question | negative and draft a human, zero-fluff response with Cal.com link.
 */
export async function classifyReplyWithGemini({ lead, messageText, settings }) {
  const calUrl = (settings.cal_booking_url || 'https://cal.com/shivansh-life/15min').trim();
  const greet = (lead.founder_name || lead.name || '').trim();
  const greetPrefix = greet ? `Hey ${greet}, ` : 'Hey, ';
  const apiKey = (settings.gemini_api_key || '').trim();
  const model = settings.gemini_model || 'gemini-3.5-flash-lite';

  if (apiKey) {
    const prompt = `You are helping ${settings.sender_name || 'D Bhumith'} at Kiks Studios (www.kiksstudios.com) triage an incoming WhatsApp reply from a prospect.

LEAD: ${lead.name} (${lead.domain}) | Owner: ${lead.founder_name || 'Unknown'}
PROSPECT'S REPLY ON WHATSAPP:
"${messageText}"

BOOKING LINK: ${calUrl}

Classify the intent into ONE of:
- "hot": interested, asking for portfolio/ideas/pricing/call, open to talking
- "question": asking a specific question about Kiks Studios services or timeline
- "warm": busy right now / maybe later / reach out next month
- "negative": not interested, already have a team, stop messaging, wrong number

Also write a short, 100% human-sounding WhatsApp reply (20-40 words, NO em-dashes, natural capitalization) that ${settings.sender_name || 'Bhumith'} can send right back. If intent is "hot" or "question", naturally include ${calUrl} to grab a quick 15-min call. If "negative", write a polite 1-line graceful sign-off.

Return ONLY valid JSON:
{
  "intent": "hot",
  "summary": "1 short line explaining what they said",
  "suggested_reply": "..."
}`;

    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.4, responseMimeType: 'application/json' },
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok) {
        const data = await res.json();
        const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        const parsed = JSON.parse(raw.replace(/^```json\s*|\s*```$/g, '').trim());
        const intent = ['hot', 'warm', 'question', 'negative'].includes(parsed.intent)
          ? parsed.intent
          : 'warm';
        return {
          intent,
          summary: String(parsed.summary || '').trim(),
          suggested_reply: String(parsed.suggested_reply || '')
            .replace(/\s*[—–]\s*/g, ', ')
            .trim(),
        };
      }
    } catch {
      // fall through to deterministic classifier
    }
  }

  // Fast deterministic fallback classifier
  const low = String(messageText || '').toLowerCase();
  if (/\b(not interested|no thanks|stop|remove|unsubscribe|wrong number|already have|sorted)\b/.test(low)) {
    return {
      intent: 'negative',
      summary: 'Not interested or already sorted.',
      suggested_reply: `${greetPrefix}totally fair, thanks for letting me know. Wishing you a great year ahead!`,
    };
  }
  if (/\b(price|pricing|cost|quote|rate|budget|portfolio|work|call|meet|interested|yes|sure|send|details|tell me more|how much)\b/.test(low)) {
    return {
      intent: 'hot',
      summary: 'Interested / asking for details, pricing, or a call.',
      suggested_reply: `${greetPrefix}glad to hear that! You can check our work at www.kiksstudios.com/work or pick a quick 15-min slot here so we can scope it cleanly: ${calUrl}`,
    };
  }
  if (/\?/.test(low)) {
    return {
      intent: 'question',
      summary: 'Asked a follow-up question.',
      suggested_reply: `${greetPrefix}happy to walk you through that quickly. Here is a 15-min link if you want to hop on a fast call: ${calUrl}`,
    };
  }
  return {
    intent: 'warm',
    summary: 'Replied to outreach (needs quick human review).',
    suggested_reply: `${greetPrefix}thanks for getting back! Happy to send over a couple of quick ideas or hop on a 15-min call whenever works: ${calUrl}`,
  };
}

/**
 * Triggered automatically by WhatsApp Baileys whenever a contacted lead replies:
 * 1) Stops 3-day follow-ups & updates CRM pipeline stage
 * 2) Classifies intent (hot / warm / question / negative) + drafts suggested reply
 * 3) Pings Bhumith's alert_whatsapp_phone immediately for hot/warm/question leads
 * 4) Optionally auto-replies with the Cal.com booking link if auto_reply_hot_leads === 'true'
 */
export async function handleIncomingLeadReply({ phoneDigits, messageText }) {
  const cleanPhone = normalizeWhatsAppNumber(phoneDigits);
  const text = String(messageText || '').trim();
  if (!cleanPhone || !text) return;

  const row = db
    .prepare('SELECT * FROM leads WHERE primary_phone = ? ORDER BY id DESC LIMIT 1')
    .get(cleanPhone);
  if (!row) return;

  const lead = serializeLead(row);
  const settings = getAllSettings();
  const classification = await classifyReplyWithGemini({ lead, messageText: text, settings });
  const nextStage =
    classification.intent === 'negative'
      ? 'lost'
      : lead.pipeline_stage === 'cold' || !lead.pipeline_stage
        ? 'replied'
        : lead.pipeline_stage;

  db.prepare(
    `UPDATE leads
     SET replied_at = CASE WHEN replied_at = '' THEN datetime('now') ELSE replied_at END,
         last_reply_text = ?,
         reply_intent = ?,
         suggested_reply = ?,
         pipeline_stage = ?,
         updated_at = datetime('now')
     WHERE id = ?`
  ).run(text.slice(0, 1000), classification.intent, classification.suggested_reply, nextStage, lead.id);

  // Instant Hot-Lead WhatsApp Alert to Bhumith / team alert number
  const alertPhone = normalizeWhatsAppNumber(settings.alert_whatsapp_phone || '');
  if (alertPhone && alertPhone !== cleanPhone && classification.intent !== 'negative') {
    const tag = classification.intent.toUpperCase();
    const alertMsg = [
      `[${tag} LEAD REPLY] ${lead.name} (${lead.domain})`,
      `Phone: +${cleanPhone}`,
      `They said: "${text.slice(0, 240)}"`,
      classification.summary ? `Takeaway: ${classification.summary}` : '',
      `Suggested reply: ${classification.suggested_reply}`,
    ]
      .filter(Boolean)
      .join('\n');

    sendWhatsAppDirect({ settings, phone: alertPhone, message: alertMsg }).catch(() => {});
  }

  // Optional zero-touch auto-reply with Cal.com link for HOT leads
  if (
    settings.auto_reply_hot_leads === 'true' &&
    classification.intent === 'hot' &&
    classification.suggested_reply
  ) {
    try {
      const info = await sendWhatsAppDirect({
        settings,
        phone: cleanPhone,
        message: classification.suggested_reply,
      });
      db.prepare(
        `INSERT INTO send_log (lead_id, channel, to_email, subject, status, message_id)
         VALUES (?, 'whatsapp-autoreply', ?, ?, 'sent', ?)`
      ).run(lead.id, `+${cleanPhone}`, classification.suggested_reply.slice(0, 72), info.messageId);
    } catch {
      // keep suggested reply saved in CRM even if auto-reply fails
    }
  }
}
