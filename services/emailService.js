/**
 * services/emailService.js
 * Centralized Email Dispatch Service for WowMyFlight CRM.
 * Supports MXroute / Custom SMTP (Nodemailer) and HTTPS API (Resend / Brevo).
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
  const port = Number(process.env.SMTP_PORT || 465);
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port,
    secure: port === 465,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 12000,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
}

function buildFlightQuoteHtml({
  quoteId,
  customerName = 'Valued Traveler',
  origin = 'JFK',
  destination = 'LHR',
  airline = 'Emirates',
  flightNumber = '',
  cabinClass = 'Economy',
  departureDate = '',
  totalPrice = 0,
  currency = 'USD',
  agentName = 'Travel Concierge',
  agentPhone = '+1 (850) 332-9681',
  customGreeting = '',
  dealUrl = '',
}) {
  const frontendBase = (process.env.FRONTEND_URL || 'https://wow-my-flight.netlify.app').replace(/\/+$/, '');
  const finalDealUrl = dealUrl || `${frontendBase}/#/deal/${encodeURIComponent(quoteId || 'QUOTE')}`;
  const greetingText = customGreeting
    ? customGreeting.replace(/\n/g, '<br/>')
    : `Dear <strong>${customerName}</strong>,<br/><br/>Thank you for choosing <strong>Wow My Flight</strong>!<br/>Please find below the best flight option currently available per your request. Don't hesitate to contact me in the event any questions arise. I'll be glad to assist you at any moment.<br/>To see the full details of the provided flight options, please click the <strong>"View Deal"</strong> button below.`;

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
</head>
<body style="margin:0;padding:24px;background-color:#F1F5F9;font-family:Arial,Helvetica,sans-serif;color:#0F172A;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;margin:0 auto;background:#FFFFFF;border-radius:12px;overflow:hidden;border:1px solid #E2E8F0;">
    <tr>
      <td style="padding:20px 24px;background:#0F172A;color:#FFFFFF;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
          <tr>
            <td style="font-size:20px;font-weight:800;letter-spacing:0.5px;">✈️ WOW MY FLIGHT</td>
            <td align="right" style="font-size:12px;color:#CBD5E1;line-height:1.5;">
              <strong style="color:#FFFFFF;">${agentName}</strong><br/>
              ${agentPhone}
            </td>
          </tr>
        </table>
      </td>
    </tr>
    <tr>
      <td style="padding:24px;font-size:14px;line-height:1.6;color:#334155;">
        ${greetingText}
      </td>
    </tr>
    <tr>
      <td style="padding:0 24px 12px 24px;text-align:center;">
        <div style="font-size:22px;font-weight:800;color:#0F172A;letter-spacing:1px;">
          ${origin} — ${destination}
        </div>
        ${departureDate ? `<div style="font-size:12px;color:#64748B;margin-top:4px;">Departure: ${departureDate} • ${cabinClass}</div>` : `<div style="font-size:12px;color:#64748B;margin-top:4px;">${cabinClass}</div>`}
      </td>
    </tr>
    <tr>
      <td style="padding:8px 24px 24px 24px;">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border:1px solid #CBD5E1;border-radius:10px;background:#F8FAFC;">
          <tr>
            <td style="padding:16px 20px;">
              <div style="font-size:12px;font-weight:700;color:#2563EB;text-transform:uppercase;margin-bottom:8px;">
                Option #1 • Quote ${quoteId || ''}
              </div>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
                <tr>
                  <td style="vertical-align:middle;">
                    <div style="font-size:16px;font-weight:800;color:#0F172A;">${airline} ${flightNumber ? `(${flightNumber})` : ''}</div>
                    <div style="font-size:13px;color:#475569;margin-top:4px;">Route: <strong>${origin} → ${destination}</strong></div>
                    <div style="font-size:12px;color:#64748B;margin-top:2px;">Cabin: ${cabinClass}</div>
                  </td>
                  <td align="right" style="vertical-align:middle;">
                    <div style="font-size:22px;font-weight:900;color:#0F172A;">$${Number(totalPrice || 0).toLocaleString()} <span style="font-size:13px;font-weight:700;">${currency}</span></div>
                    <div style="font-size:11px;color:#64748B;margin-bottom:10px;">Total per adult (incl. taxes)</div>
                    <a href="${finalDealUrl}" target="_blank" style="display:inline-block;padding:10px 22px;background-color:#2563EB;color:#FFFFFF;text-decoration:none;font-weight:700;font-size:13px;border-radius:6px;">
                      View Deal
                    </a>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
        </table>
      </td>
    </tr>
    <tr>
      <td style="padding:0 24px 24px 24px;text-align:center;">
        <div style="background:#EFF6FF;border:1px solid #BFDBFE;border-radius:8px;padding:10px 14px;font-size:12px;color:#1E40AF;">
          The quoted prices are not guaranteed until the tickets are issued.
        </div>
      </td>
    </tr>
    <tr>
      <td style="padding:16px 24px;background:#F8FAFC;border-top:1px solid #E2E8F0;font-size:12px;color:#64748B;text-align:center;">
        Sent by <strong>Wow My Flight</strong> • Quote Reference: ${quoteId || 'N/A'}
      </td>
    </tr>
  </table>
</body>
</html>`;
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
      subject: subject || 'Wow My Flight — Flight Quotation',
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
  const senderEmail = process.env.SMTP_USER || 'wowmyflight@gmail.com';
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': process.env.BREVO_API_KEY,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      sender: { name: 'Wow My Flight', email: senderEmail },
      to: [{ email: to }],
      subject: subject || 'Wow My Flight — Flight Quotation',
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
    throw new Error('Email SMTP/API credentials are not configured on server (.env / Railway Variables)');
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
      subject: subject || 'Wow My Flight — Flight Quotation',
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
        `SMTP port ${process.env.SMTP_PORT || 465} timed out on hosting server. Verify MXroute SMTP host/port or add RESEND_API_KEY / BREVO_API_KEY.`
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
    return { configured: true, connected: true, user: process.env.SMTP_USER, host: process.env.SMTP_HOST, provider: 'smtp' };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      user: process.env.SMTP_USER,
      host: process.env.SMTP_HOST,
      error: err.message,
    };
  }
}

module.exports = {
  isEmailConfigured,
  buildFlightQuoteHtml,
  sendEmail,
  verifyEmailConnection,
};
