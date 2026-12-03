/**
 * services/emailService.js
 * Centralized email service for WowMyFlight CRM.
 * Supports HTTPS API (Resend / Brevo — works on Railway even when SMTP ports are blocked)
 * and Nodemailer SMTP (Gmail / Zoho / Custom SMTP for local & unrestricted servers).
 */

const nodemailer = require('nodemailer');

function isEmailConfigured() {
  return Boolean(
    process.env.RESEND_API_KEY ||
    process.env.BREVO_API_KEY ||
    (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS)
  );
}

function createTransporter() {
  const port = Number(process.env.SMTP_PORT || 587);
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port,
    secure: port === 465,
    connectionTimeout: 7000,
    greetingTimeout: 7000,
    socketTimeout: 10000,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
}

async function sendViaResend({ to, subject, text, html, replyTo }) {
  const from = process.env.RESEND_FROM || process.env.SMTP_FROM || 'Wow My Flight <onboarding@resend.dev>';
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: Array.isArray(to) ? to : [to],
      subject: subject || 'Wow My Flight — Update',
      text: text || '',
      ...(html ? { html } : {}),
      ...(replyTo ? { reply_to: replyTo } : {}),
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.message || data?.error || 'Resend API error');
  }
  return { messageId: data.id, accepted: [to], rejected: [], provider: 'resend' };
}

async function sendViaBrevo({ to, subject, text, html, replyTo }) {
  const senderEmail = process.env.SMTP_USER || 'astp750@gmail.com';
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': process.env.BREVO_API_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      sender: { name: 'Wow My Flight', email: senderEmail },
      to: [{ email: to }],
      subject: subject || 'Wow My Flight — Update',
      textContent: text || '',
      ...(html ? { htmlContent: html } : {}),
      ...(replyTo ? { replyTo: { email: replyTo } } : {}),
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.message || 'Brevo API error');
  }
  return { messageId: data.messageId, accepted: [to], rejected: [], provider: 'brevo' };
}

async function sendEmail({ to, subject, text, html, replyTo }) {
  if (!isEmailConfigured()) {
    throw new Error('Email credentials are not configured on server');
  }
  if (!to) {
    throw new Error('Recipient email (to) is required');
  }

  if (process.env.RESEND_API_KEY) {
    return sendViaResend({ to, subject, text, html, replyTo });
  }

  if (process.env.BREVO_API_KEY) {
    return sendViaBrevo({ to, subject, text, html, replyTo });
  }

  const transporter = createTransporter();
  const from = process.env.SMTP_FROM || process.env.SMTP_USER;

  try {
    const info = await transporter.sendMail({
      from,
      to,
      subject: subject || 'Wow My Flight — Update',
      text: text || '',
      html: html || undefined,
      replyTo: replyTo || process.env.SMTP_USER,
    });

    return {
      messageId: info.messageId,
      accepted: info.accepted,
      rejected: info.rejected,
      provider: 'smtp',
    };
  } catch (err) {
    if (err.code === 'ETIMEDOUT' || err.message?.toLowerCase().includes('timeout')) {
      throw new Error(
        `SMTP port ${process.env.SMTP_PORT || 587} is blocked/timed out on this hosting server. Add RESEND_API_KEY or BREVO_API_KEY (HTTPS) in Railway Variables.`
      );
    }
    throw err;
  }
}

async function verifyEmailConnection() {
  if (process.env.RESEND_API_KEY) {
    return { configured: true, connected: true, provider: 'resend' };
  }
  if (process.env.BREVO_API_KEY) {
    return { configured: true, connected: true, provider: 'brevo' };
  }
  if (!isEmailConfigured()) {
    return { configured: false, connected: false, error: 'SMTP credentials missing' };
  }
  try {
    const transporter = createTransporter();
    await transporter.verify();
    return { configured: true, connected: true, user: process.env.SMTP_USER, provider: 'smtp' };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      user: process.env.SMTP_USER,
      error: err.message,
    };
  }
}

module.exports = {
  isEmailConfigured,
  sendEmail,
  verifyEmailConnection,
};
