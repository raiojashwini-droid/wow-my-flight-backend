/**
 * server/routes/payments.js
 * WowMyFlight CRM — Invoices & Payment Gateway Tracking REST API
 */

const express = require('express');
const router = express.Router();
const { prisma, isDbConnected } = require('../db');

const stripe = process.env.STRIPE_SECRET_KEY
  ? require('stripe')(process.env.STRIPE_SECRET_KEY)
  : null;

let memoryPayments = [];

function getFrontendBaseUrl() {
  return (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/+$/, '');
}

async function createStripeSessionForPayment({
  invoiceNumber,
  customerName,
  customerEmail,
  amount,
  currency = 'USD',
  serviceName = 'Flight Booking',
  bookingRef,
  successUrl,
  cancelUrl,
}) {
  if (!stripe) {
    throw new Error('Stripe is not configured in backend .env');
  }
  const unitAmount = Math.round((parseFloat(amount) || 0) * 100);
  if (unitAmount <= 0) {
    throw new Error('Payment amount must be greater than 0');
  }

  const baseUrl = getFrontendBaseUrl();
  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    ...(customerEmail ? { customer_email: customerEmail } : {}),
    line_items: [
      {
        price_data: {
          currency: (currency || 'USD').toLowerCase(),
          product_data: {
            name: serviceName || 'Flight Booking Payment',
            description: bookingRef
              ? `Invoice ${invoiceNumber} • Booking ${bookingRef} (${customerName || 'Traveler'})`
              : `Invoice ${invoiceNumber} (${customerName || 'Traveler'})`,
          },
          unit_amount: unitAmount,
        },
        quantity: 1,
      },
    ],
    metadata: {
      invoiceNumber,
      bookingRef: bookingRef || '',
      customerName: customerName || 'Traveler',
    },
    success_url: successUrl || `${baseUrl}/#/payments?stripe_status=success&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: cancelUrl || `${baseUrl}/#/payments?stripe_status=cancelled&invoice=${encodeURIComponent(invoiceNumber)}`,
  });

  return session;
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. GET /api/payments
// ─────────────────────────────────────────────────────────────────────────────
router.get('/', async (req, res) => {
  try {
    const { status, method, search } = req.query;

    if (prisma && isDbConnected()) {
      const where = {};
      if (status && status !== 'all') where.status = status;
      if (method && method !== 'all') where.method = method;
      if (search) {
        where.OR = [
          { invoiceNumber: { contains: search, mode: 'insensitive' } },
          { customerName: { contains: search, mode: 'insensitive' } },
          { customerEmail: { contains: search, mode: 'insensitive' } },
        ];
      }

      const dbPayments = await prisma.payment.findMany({
        where,
        orderBy: { createdAt: 'desc' }
      });

      return res.json({
        success: true,
        count: dbPayments.length,
        data: dbPayments
      });
    }

    if (memoryPayments.length === 0 && stripe) {
      try {
        const sessions = await stripe.checkout.sessions.list({ limit: 15 });
        const synced = (sessions.data || []).map((s, idx) => ({
          id: s.metadata?.invoiceNumber || s.id,
          invoiceNumber: s.metadata?.invoiceNumber || `INV-STR-${String(idx + 1).padStart(3, '0')}`,
          customerName: s.metadata?.customerName || s.customer_details?.name || 'Stripe Customer',
          customerEmail: s.customer_details?.email || s.customer_email || null,
          amount: s.amount_total ? s.amount_total / 100 : 0,
          currency: (s.currency || 'usd').toUpperCase(),
          status: s.payment_status === 'paid' ? 'Paid' : 'Pending',
          method: 'Stripe',
          serviceName: s.metadata?.bookingRef ? `Booking ${s.metadata.bookingRef}` : 'Flight Booking Payment',
          paidAt: s.payment_status === 'paid' ? new Date((s.created || Date.now() / 1000) * 1000) : null,
          paymentLink: s.url || '',
          transactionId: s.payment_intent || s.id,
          createdAt: new Date((s.created || Date.now() / 1000) * 1000),
          updatedAt: new Date(),
        }));
        if (synced.length > 0) {
          memoryPayments = synced;
        }
      } catch (stripeErr) {
        console.warn('⚠️ [Payments API] Stripe session sync warning:', stripeErr.message);
      }
    }

    return res.json({
      success: true,
      count: memoryPayments.length,
      data: memoryPayments
    });
  } catch (err) {
    console.error('❌ [Payments API] Error fetching payments:', err.message);
    return res.json({
      success: true,
      source: 'fallback',
      count: memoryPayments.length,
      data: memoryPayments,
      warning: err.message
    });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// 1b. POST /api/payments/create-checkout-session
// Create a real Stripe Checkout Session URL for an invoice or booking
// ─────────────────────────────────────────────────────────────────────────────
router.post('/create-checkout-session', async (req, res) => {
  try {
    const body = req.body || {};
    const invoiceNumber = body.invoiceNumber || `INV-${Math.floor(10000 + Math.random() * 90000)}`;
    const amount = parseFloat(body.amount) || 0;
    const currency = (body.currency || 'USD').toUpperCase();
    const customerName = body.customerName || body.customer || 'Traveler';
    const customerEmail = body.customerEmail || body.email || null;
    const serviceName = body.serviceName || body.description || 'Flight Booking Payment';

    const session = await createStripeSessionForPayment({
      invoiceNumber,
      customerName,
      customerEmail,
      amount,
      currency,
      serviceName,
      bookingRef: body.bookingRef || body.booking || null,
      successUrl: body.successUrl,
      cancelUrl: body.cancelUrl,
    });

    const newPayment = {
      invoiceNumber,
      clientId: body.clientId || null,
      customerName,
      customerEmail,
      customerPhone: body.customerPhone || null,
      amount,
      currency,
      status: 'Pending',
      method: 'Stripe',
      serviceName,
      dueDate: body.dueDate || null,
      paidAt: null,
      paymentLink: session.url,
      transactionId: session.id,
      notes: body.notes || (body.bookingRef ? `Booking Ref: ${body.bookingRef}` : null),
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    let saved = null;
    if (prisma && isDbConnected()) {
      try {
        saved = await prisma.payment.create({ data: newPayment });
      } catch (dbErr) {
        console.warn('⚠️ [Payments API] DB insert warning:', dbErr.message);
      }
    }

    const finalPayment = saved || { id: invoiceNumber, ...newPayment };
    memoryPayments.unshift(finalPayment);

    const io = req.app.get('io');
    if (io) {
      io.to('agents_group').emit('payment:new', finalPayment);
    }

    return res.status(201).json({
      success: true,
      url: session.url,
      sessionId: session.id,
      invoiceNumber,
      data: finalPayment,
    });
  } catch (err) {
    console.error('❌ [Payments API] Stripe Checkout Session error:', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// 1c. GET /api/payments/verify-session
// Verify a Stripe Checkout Session and auto-mark payment as Paid
// ─────────────────────────────────────────────────────────────────────────────
router.get('/verify-session', async (req, res) => {
  try {
    const { session_id } = req.query;
    if (!stripe) {
      return res.status(503).json({ success: false, error: 'Stripe is not configured' });
    }
    if (!session_id) {
      return res.status(400).json({ success: false, error: 'session_id is required' });
    }

    const session = await stripe.checkout.sessions.retrieve(session_id);
    const isPaid = session.payment_status === 'paid';
    const invoiceNumber = session.metadata?.invoiceNumber;

    if (isPaid) {
      const updates = {
        status: 'Paid',
        paidAt: new Date(),
        transactionId: session.payment_intent || session.id,
        method: 'Stripe',
        updatedAt: new Date(),
      };

      let updated = null;
      if (prisma && isDbConnected()) {
        try {
          const existing = await prisma.payment.findFirst({
            where: {
              OR: [
                { transactionId: session.id },
                ...(invoiceNumber ? [{ invoiceNumber }] : []),
              ],
            },
          });
          if (existing) {
            updated = await prisma.payment.update({
              where: { id: existing.id },
              data: updates,
            });
          }
        } catch (dbErr) {
          console.warn('⚠️ [Payments API] DB verify update warning:', dbErr.message);
        }
      }

      const idx = memoryPayments.findIndex(
        p => p.transactionId === session.id || (invoiceNumber && p.invoiceNumber === invoiceNumber)
      );
      if (idx !== -1) {
        memoryPayments[idx] = { ...memoryPayments[idx], ...updates };
      } else {
        memoryPayments.unshift({
          id: invoiceNumber || session.id,
          invoiceNumber: invoiceNumber || `INV-${Date.now().toString().slice(-5)}`,
          customerName: session.metadata?.customerName || session.customer_details?.name || 'Traveler',
          customerEmail: session.customer_details?.email || session.customer_email || null,
          amount: session.amount_total ? session.amount_total / 100 : 0,
          currency: (session.currency || 'usd').toUpperCase(),
          serviceName: session.metadata?.bookingRef ? `Booking ${session.metadata.bookingRef}` : 'Flight Booking Payment',
          createdAt: new Date(),
          ...updates,
        });
      }

      const io = req.app.get('io');
      if (io) {
        io.to('agents_group').emit('payment:updated', updated || memoryPayments[idx] || updates);
      }
    }

    return res.json({
      success: true,
      paid: isPaid,
      paymentStatus: session.payment_status,
      amountTotal: session.amount_total ? session.amount_total / 100 : 0,
      currency: (session.currency || 'usd').toUpperCase(),
      invoiceNumber,
      transactionId: session.payment_intent || session.id,
    });
  } catch (err) {
    console.error('❌ [Payments API] Verify session error:', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. GET /api/payments/:id
// ─────────────────────────────────────────────────────────────────────────────
router.get('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    if (prisma && isDbConnected()) {
      const payment = await prisma.payment.findFirst({
        where: { OR: [{ id }, { invoiceNumber: id }] }
      });
      if (payment) return res.json({ success: true, data: payment });
    }

    const memPayment = memoryPayments.find(p => p.id === id || p.invoiceNumber === id);
    if (!memPayment) {
      return res.status(404).json({ success: false, error: 'Payment record not found' });
    }

    return res.json({ success: true, data: memPayment });
  } catch (err) {
    console.error('❌ [Payments API] Error fetching payment:', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// 3. POST /api/payments
// Create invoice / payment link
// ─────────────────────────────────────────────────────────────────────────────
router.post('/', async (req, res) => {
  try {
    const body = req.body || {};
    const invoiceNumber = body.invoiceNumber || `INV-${Math.floor(10000 + Math.random() * 90000)}`;

    const amount = parseFloat(body.amount) || 0.0;
    const method = body.method || 'Stripe';
    let generatedLink = body.paymentLink || null;
    let stripeSessionId = body.transactionId || null;

    if (!generatedLink && method === 'Stripe' && stripe && amount > 0 && body.status !== 'Paid') {
      try {
        const session = await createStripeSessionForPayment({
          invoiceNumber,
          customerName: body.customerName || body.clientName || 'Traveler',
          customerEmail: body.customerEmail || body.email || null,
          amount,
          currency: body.currency || 'USD',
          serviceName: body.serviceName || 'Flight Booking',
          bookingRef: body.bookingRef || null,
        });
        generatedLink = session.url;
        stripeSessionId = session.id;
      } catch (stripeErr) {
        console.warn('⚠️ [Payments API] Stripe link fallback:', stripeErr.message);
      }
    }

    const newPayment = {
      invoiceNumber,
      clientId: body.clientId || null,
      customerName: body.customerName || body.clientName || 'Traveler',
      customerEmail: body.customerEmail || body.email || null,
      customerPhone: body.customerPhone || body.phone || null,
      amount,
      currency: body.currency || 'USD',
      status: body.status || 'Pending',
      method,
      serviceName: body.serviceName || 'Flight Booking',
      dueDate: body.dueDate || null,
      paidAt: body.status === 'Paid' ? new Date() : null,
      paymentLink: generatedLink || `https://pay.wowmyflight.com/${invoiceNumber}`,
      transactionId: stripeSessionId,
      notes: body.notes || null,
      createdAt: new Date(),
      updatedAt: new Date()
    };

    let saved = null;
    if (prisma && isDbConnected()) {
      try {
        saved = await prisma.payment.create({ data: newPayment });
      } catch (dbErr) {
        console.warn('⚠️ [Payments API] DB insert warning:', dbErr.message);
      }
    }

    const finalPayment = saved || { id: invoiceNumber, ...newPayment };
    memoryPayments.unshift(finalPayment);

    const io = req.app.get('io');
    if (io) {
      io.to('agents_group').emit('payment:new', finalPayment);
    }

    return res.status(201).json({
      success: true,
      message: 'Invoice created successfully',
      data: finalPayment
    });
  } catch (err) {
    console.error('❌ [Payments API] Error creating payment:', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// 4. PATCH /api/payments/:id/status
// ─────────────────────────────────────────────────────────────────────────────
router.patch('/:id/status', async (req, res) => {
  try {
    const { id } = req.params;
    const { status, transactionId, method } = req.body;

    const updates = {
      status,
      updatedAt: new Date(),
      ...(status === 'Paid' ? { paidAt: new Date() } : {}),
      ...(transactionId ? { transactionId } : {}),
      ...(method ? { method } : {})
    };

    let updated = null;
    if (prisma && isDbConnected()) {
      try {
        const existing = await prisma.payment.findFirst({
          where: { OR: [{ id }, { invoiceNumber: id }] }
        });
        if (existing) {
          updated = await prisma.payment.update({
            where: { id: existing.id },
            data: updates
          });
        }
      } catch (dbErr) {
        console.warn('⚠️ [Payments API] DB update warning:', dbErr.message);
      }
    }

    const idx = memoryPayments.findIndex(p => p.id === id || p.invoiceNumber === id);
    if (idx !== -1) {
      memoryPayments[idx] = { ...memoryPayments[idx], ...updates };
    }

    const result = updated || (idx !== -1 ? memoryPayments[idx] : { id, ...updates });

    const io = req.app.get('io');
    if (io) {
      io.to('agents_group').emit('payment:updated', result);
    }

    return res.json({
      success: true,
      message: 'Payment status updated',
      data: result
    });
  } catch (err) {
    console.error('❌ [Payments API] Error updating status:', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// 5. DELETE /api/payments/:id
// ─────────────────────────────────────────────────────────────────────────────
router.delete('/:id', async (req, res) => {
  try {
    const { id } = req.params;

    if (prisma && isDbConnected()) {
      try {
        const existing = await prisma.payment.findFirst({
          where: { OR: [{ id }, { invoiceNumber: id }] }
        });
        if (existing) {
          await prisma.payment.delete({ where: { id: existing.id } });
        }
      } catch (dbErr) {
        console.warn('⚠️ [Payments API] DB delete warning:', dbErr.message);
      }
    }

    memoryPayments = memoryPayments.filter(p => p.id !== id && p.invoiceNumber !== id);

    return res.json({ success: true, message: 'Payment record deleted' });
  } catch (err) {
    console.error('❌ [Payments API] Error deleting payment:', err.message);
    return res.status(500).json({ success: false, error: err.message });
  }
});

module.exports = router;
