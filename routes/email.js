/**
 * routes/email.js
 * WowMyFlight CRM — Direct SMTP Email API
 * Route: /api/email
 */

const express = require('express');
const router = express.Router();
const { sendEmail, verifyEmailConnection, isEmailConfigured } = require('../services/emailService');

// GET /api/email/status
router.get('/status', async (req, res) => {
  const status = await verifyEmailConnection();
  res.json({ success: status.connected, ...status });
});

// POST /api/email/send
router.post('/send', async (req, res) => {
  try {
    const { to, subject, text, html, replyTo } = req.body;
    if (!to || (!text && !html)) {
      return res.status(400).json({
        success: false,
        error: 'Recipient email (to) and message content (text or html) are required.',
      });
    }

    if (!isEmailConfigured()) {
      return res.status(503).json({
        success: false,
        error: 'SMTP email is not configured on the server.',
      });
    }

    const result = await sendEmail({ to, subject, text, html, replyTo });
    return res.json({
      success: true,
      message: `Email sent successfully to ${to}`,
      data: result,
    });
  } catch (err) {
    console.error('[Email API] Send error:', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
