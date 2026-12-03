import nodemailer from 'nodemailer';

function createTransporter(settings) {
  const host = (settings.smtp_host || 'smtp.gmail.com').trim();
  const port = Number(settings.smtp_port || 465);
  const user = (settings.smtp_user || '').trim();
  const pass = (settings.smtp_pass || '').replace(/\s+/g, '');

  if (!user || !pass) {
    throw new Error(
      'SMTP credentials missing. Add your Gmail/Workspace address and 16-character App Password in Settings.'
    );
  }

  return nodemailer.createTransport({
    host,
    port,
    secure: port === 465,
    auth: { user, pass },
  });
}

async function verifyResend(settings) {
  const apiKey = (settings.resend_api_key || '').trim();
  if (!apiKey) {
    throw new Error('Resend API key missing. Create one at resend.com/api-keys and paste it in Settings.');
  }

  const res = await fetch('https://api.resend.com/domains', {
    headers: { Authorization: `Bearer ${apiKey}` },
    signal: AbortSignal.timeout(10000),
  });

  const data = await res.json().catch(() => ({}));
  const msg = String(data.message || '');
  const fromEmail = (settings.from_email || 'bhumith@kiksstudios.com').trim();

  // Resend "Sending access" keys are valid for POST /emails but return 401 restricted_api_key on GET /domains
  if (
    data.name === 'restricted_api_key' ||
    /restricted to only send emails/i.test(msg)
  ) {
    return {
      ok: true,
      provider: 'resend',
      user: fromEmail,
      host: 'api.resend.com',
      domains: ['Send-only key verified (ready to send!)'],
    };
  }

  if (!res.ok) {
    throw new Error(msg || `Resend rejected key (${res.status})`);
  }

  const domains = (data.data || []).map((d) => `${d.name} (${d.status})`);
  return {
    ok: true,
    provider: 'resend',
    user: fromEmail,
    host: 'api.resend.com',
    domains,
  };
}

async function sendViaResend({ settings, to, subject, body }) {
  const apiKey = (settings.resend_api_key || '').trim();
  if (!apiKey) {
    throw new Error('Resend API key missing. Add your re_... key in Settings.');
  }

  const senderName = (settings.sender_name || 'D Bhumith').trim();
  const fromEmail = (settings.from_email || 'bhumith@kiksstudios.com').trim();
  const replyTo = (settings.reply_to_email || fromEmail).trim();

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: `${senderName} <${fromEmail}>`,
      to: [to.trim()],
      reply_to: replyTo,
      subject: subject.trim(),
      text: body,
    }),
    signal: AbortSignal.timeout(15000),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || `Resend send failed (${res.status})`);
  }

  return {
    messageId: data.id || '',
    accepted: [to.trim()],
  };
}

export async function verifyMailer(settings) {
  if ((settings.email_provider || 'resend') === 'resend') {
    return verifyResend(settings);
  }

  const transporter = createTransporter(settings);
  try {
    await transporter.verify();
    return {
      ok: true,
      provider: 'smtp',
      user: settings.smtp_user.trim(),
      host: settings.smtp_host || 'smtp.gmail.com',
    };
  } catch (err) {
    if (String(err.message).includes('535')) {
      throw new Error(
        `Google rejected the login for ${settings.smtp_user.trim()}. Make sure you pasted a 16-character Google App Password generated on that exact account—or switch to Resend API.`
      );
    }
    throw err;
  }
}

export async function sendLeadEmail({ settings, to, subject, body }) {
  if ((settings.email_provider || 'resend') === 'resend') {
    return sendViaResend({ settings, to, subject, body });
  }

  const transporter = createTransporter(settings);
  const senderName = (settings.sender_name || 'D Bhumith').trim();
  const smtpUser = settings.smtp_user.trim();
  const replyTo = (settings.reply_to_email || smtpUser).trim();
  const from = `"${senderName}" <${smtpUser}>`;

  const info = await transporter.sendMail({
    from,
    replyTo,
    to: to.trim(),
    subject: subject.trim(),
    text: body,
  });

  return {
    messageId: info.messageId || '',
    accepted: info.accepted || [],
  };
}
