import { db, DATA_DIR } from '../db.js';
import fs from 'node:fs';
import path from 'node:path';
import pino from 'pino';
import QRCode from 'qrcode';
import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
} from '@whiskeysockets/baileys';

const AUTH_DIR = path.join(DATA_DIR, 'wa_auth');

const state = {
  status: 'disconnected', // disconnected | connecting | qr | connected
  qrDataUrl: '',
  mePhone: '',
  meName: '',
  lastError: '',
  sock: null,
  reconnectTimer: null,
};

const openListeners = new Set();
const replyListeners = new Set();

export function onWhatsAppConnected(fn) {
  openListeners.add(fn);
  return () => openListeners.delete(fn);
}

export function onWhatsAppIncomingReply(fn) {
  replyListeners.add(fn);
  return () => replyListeners.delete(fn);
}

/** Normalize Indian or international phone numbers into clean WhatsApp digits */
export function normalizeWhatsAppNumber(raw) {
  let digits = String(raw || '').replace(/\D+/g, '');
  if (digits.startsWith('0') && digits.length === 11) {
    digits = `91${digits.slice(1)}`;
  } else if (digits.length === 10 && /^[6-9]/.test(digits)) {
    digits = `91${digits}`;
  }
  return digits;
}

export function buildWhatsAppWebUrl(phone, message) {
  const digits = normalizeWhatsAppNumber(phone);
  return `https://wa.me/${digits}?text=${encodeURIComponent(message || '')}`;
}

export function getWhatsAppStatus() {
  return {
    status: state.status,
    qrDataUrl: state.qrDataUrl,
    mePhone: state.mePhone,
    meName: state.meName,
    lastError: state.lastError,
    hasSavedSession: fs.existsSync(path.join(AUTH_DIR, 'creds.json')),
  };
}

/** Auto-resume saved WhatsApp session on server boot if already linked previously */
export function autoResumeWhatsAppIfLinked() {
  if (fs.existsSync(path.join(AUTH_DIR, 'creds.json'))) {
    connectWhatsApp().catch((err) => {
      state.lastError = err.message;
    });
  }
}

export async function connectWhatsApp() {
  if (state.status === 'connected' && state.sock) {
    return getWhatsAppStatus();
  }
  if (state.status === 'connecting' || state.status === 'qr') {
    return getWhatsAppStatus();
  }

  clearTimeout(state.reconnectTimer);
  state.status = 'connecting';
  state.lastError = '';
  state.qrDataUrl = '';

  fs.mkdirSync(AUTH_DIR, { recursive: true });
  const { state: authState, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

  let version;
  try {
    const latest = await fetchLatestBaileysVersion();
    version = latest.version;
  } catch {
    version = undefined;
  }

  const sock = makeWASocket({
    ...(version ? { version } : {}),
    auth: authState,
    logger: pino({ level: 'silent' }),
    browser: ['Kiks Outreach', 'Chrome', '126.0.0'],
    markOnlineOnConnect: false,
    syncFullHistory: false,
  });

  state.sock = sock;

  sock.ev.on('creds.update', saveCreds);

  // Auto-detect incoming replies from contacted leads -> stop 3-day follow-ups & trigger AI reply triage
  sock.ev.on('messages.upsert', ({ messages }) => {
    for (const msg of messages || []) {
      if (!msg?.key || msg.key.fromMe) continue;
      const remote = String(msg.key.remoteJid || '');
      if (!remote.endsWith('@s.whatsapp.net')) continue;
      const digits = remote.split('@')[0].replace(/\D+/g, '');
      const text =
        msg.message?.conversation ||
        msg.message?.extendedTextMessage?.text ||
        msg.message?.imageMessage?.caption ||
        msg.message?.videoMessage?.caption ||
        '';
      if (digits.length >= 10) {
        db.prepare(
          `UPDATE leads SET replied_at = datetime('now'), updated_at = datetime('now')
           WHERE primary_phone = ? AND replied_at = ''`
        ).run(digits);
        if (text.trim()) {
          for (const fn of replyListeners) {
            try {
              Promise.resolve(fn({ phoneDigits: digits, messageText: text.trim() })).catch(() => {});
            } catch {
              // ignore listener errors
            }
          }
        }
      }
    }
  });

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      try {
        state.qrDataUrl = await QRCode.toDataURL(qr, { width: 260, margin: 2 });
        state.status = 'qr';
      } catch (err) {
        state.lastError = err.message;
      }
    }

    if (connection === 'open') {
      state.status = 'connected';
      state.qrDataUrl = '';
      state.lastError = '';
      const rawId = sock.user?.id || '';
      state.mePhone = rawId.split(':')[0].split('@')[0];
      state.meName = sock.user?.name || '';
      console.log(`WhatsApp connected as +${state.mePhone}`);
      for (const fn of openListeners) {
        try {
          fn(getWhatsAppStatus());
        } catch {
          // ignore listener errors
        }
      }
    }

    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      const loggedOut = code === DisconnectReason.loggedOut;
      state.sock = null;
      state.qrDataUrl = '';

      if (loggedOut) {
        state.status = 'disconnected';
        state.mePhone = '';
        state.meName = '';
        state.lastError = 'WhatsApp logged out. Click "Link WhatsApp" to scan QR again.';
        fs.rmSync(AUTH_DIR, { recursive: true, force: true });
      } else {
        state.status = 'disconnected';
        state.lastError = `Disconnected (code ${code || 'unknown'}). Reconnecting...`;
        clearTimeout(state.reconnectTimer);
        state.reconnectTimer = setTimeout(() => {
          connectWhatsApp().catch(() => {});
        }, 3500);
      }
    }
  });

  return getWhatsAppStatus();
}

export async function disconnectWhatsApp() {
  clearTimeout(state.reconnectTimer);
  try {
    if (state.sock) {
      await state.sock.logout().catch(() => {});
      state.sock.end?.(undefined);
    }
  } finally {
    state.sock = null;
    state.status = 'disconnected';
    state.qrDataUrl = '';
    state.mePhone = '';
    state.meName = '';
    state.lastError = '';
    fs.rmSync(AUTH_DIR, { recursive: true, force: true });
  }
  return getWhatsAppStatus();
}

/**
 * Send a WhatsApp message directly & automatically without opening a browser tab.
 * Uses linked Baileys WhatsApp first; falls back to Meta Cloud API if configured.
 */
export async function sendWhatsAppDirect({ settings, phone, message }) {
  const digits = normalizeWhatsAppNumber(phone);
  if (digits.length < 10) {
    throw new Error('Invalid WhatsApp phone number.');
  }

  // 1. Direct send via linked personal/business WhatsApp (Baileys)
  if (state.status === 'connected' && state.sock) {
    const jid = `${digits}@s.whatsapp.net`;

    // Verify number is actually registered on WhatsApp so we don't send to landlines
    const checks = await state.sock.onWhatsApp(jid).catch(() => []);
    const valid = checks?.[0];
    if (valid && valid.exists === false) {
      throw new Error(`+${digits} is not registered on WhatsApp.`);
    }
    const targetJid = valid?.jid || jid;

    // Brief natural typing pause before sending
    await state.sock.sendPresenceUpdate('composing', targetJid).catch(() => {});
    await new Promise((r) => setTimeout(r, 900 + Math.floor(Math.random() * 900)));
    const sent = await state.sock.sendMessage(targetJid, { text: message });
    await state.sock.sendPresenceUpdate('paused', targetJid).catch(() => {});

    return {
      provider: 'baileys',
      messageId: sent?.key?.id || '',
      to: digits,
    };
  }

  // 2. Fallback: Meta WhatsApp Cloud API if configured
  const phoneNumberId = (settings?.wa_phone_number_id || '').trim();
  const token = (settings?.wa_access_token || '').trim();
  if (phoneNumberId && token) {
    const res = await fetch(
      `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: digits,
          type: 'text',
          text: { preview_url: true, body: message },
        }),
        signal: AbortSignal.timeout(15000),
      }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || `WhatsApp Cloud API error (${res.status})`);
    }
    return {
      provider: 'cloud',
      messageId: data?.messages?.[0]?.id || '',
      to: digits,
    };
  }

  throw new Error(
    'WhatsApp is not linked yet. Go to the Autopilot tab and scan the QR code once with your phone (WhatsApp → Linked Devices).'
  );
}
