/**
 * services/emailService.js
 * Centralized Nodemailer SMTP email service for WowMyFlight CRM.
 * Reads SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM from .env.
 */

const nodemailer = require('nodemailer');

function isEmailConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function createTransporter() {
  const port = Number(process.env.SMTP_PORT || 587);
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port,
    secure: port === 465,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
}

async function sendEmail({ to, subject, text, html, replyTo }) {
  if (!isEmailConfigured()) {
    throw new Error('SMTP credentials are not configured in backend .env');
  }
  if (!to) {
    throw new Error('Recipient email (to) is required');
  }

  const transporter = createTransporter();
  const from = process.env.SMTP_FROM || process.env.SMTP_USER;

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
  };
}

async function verifyEmailConnection() {
  if (!isEmailConfigured()) {
    return { configured: false, connected: false, error: 'SMTP credentials missing' };
  }
  try {
    const transporter = createTransporter();
    await transporter.verify();
    return { configured: true, connected: true, user: process.env.SMTP_USER };
  } catch (err) {
    return { configured: true, connected: false, user: process.env.SMTP_USER, error: err.message };
  }
}

module.exports = {
  isEmailConfigured,
  sendEmail,
  verifyEmailConnection,
};
