/**
 * server.js — Magicpin AI Engagement System
 * Entry point for the Node.js/Express backend.
 *
 * Routes:
 *   GET  /                      → health check
 *   GET  /api/customers         → list all customers
 *   GET  /api/merchants         → list all merchants
 *   GET  /api/triggers          → list all triggers
 *   POST /api/get-recommendation → core AI recommendation
 *   GET  /api/get-recommendation → same via query param (?customer_id=...)
 */

const express = require('express');
const cors = require('cors');
const bodyParser = require('body-parser');

const { getRecommendation, loadCustomers, loadMerchants } = require('./services/recommendationEngine');
const { loadTriggers } = require('./services/triggerEngine');

const app = express();
const PORT = process.env.PORT || 3001;

// ── Middleware ────────────────────────────────────────────────────────────────
app.use(cors());
app.use(bodyParser.json());
app.use(bodyParser.urlencoded({ extended: true }));

// Request logger middleware
app.use((req, res, next) => {
  const ts = new Date().toISOString();
  console.log(`[${ts}] ${req.method} ${req.path}`);
  next();
});

// ── Routes ────────────────────────────────────────────────────────────────────

// Health check
app.get('/', (req, res) => {
  res.json({
    service: 'Magicpin AI Engagement System',
    version: '1.0.0',
    status: 'running',
    timestamp: new Date().toISOString(),
    endpoints: {
      customers: 'GET /api/customers',
      merchants: 'GET /api/merchants',
      triggers: 'GET /api/triggers',
      recommend_post: 'POST /api/get-recommendation  { customer_id }',
      recommend_get: 'GET  /api/get-recommendation?customer_id=<id>',
    },
  });
});

// List all customers
app.get('/api/customers', (req, res) => {
  try {
    const customers = loadCustomers();
    res.json({
      success: true,
      count: customers.length,
      customers: customers.map((c) => ({
        customer_id: c.customer_id,
        name: c.name,
        city: c.city,
        locality: c.locality,
        state: c.state,
        merchant_id: c.merchant_id,
        language_pref: c.language_pref,
      })),
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// List all merchants
app.get('/api/merchants', (req, res) => {
  try {
    const merchants = loadMerchants();
    res.json({
      success: true,
      count: merchants.length,
      merchants: merchants.map((m) => ({
        merchant_id: m.merchant_id,
        name: m.name,
        category: m.category,
        city: m.city,
        locality: m.locality,
        rating: m.rating,
        verified: m.verified,
        subscription_status: m.subscription?.status,
        active_offers: m.offers?.filter((o) => o.status === 'active').length || 0,
      })),
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// List all triggers
app.get('/api/triggers', (req, res) => {
  try {
    const triggers = loadTriggers();
    res.json({
      success: true,
      count: triggers.length,
      triggers: triggers.map((t) => ({
        id: t.id,
        kind: t.kind,
        scope: t.scope,
        source: t.source,
        merchant_id: t.merchant_id,
        customer_id: t.customer_id,
        urgency: t.urgency,
      })),
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Core recommendation endpoint — POST
app.post('/api/get-recommendation', (req, res) => {
  const customer_id = req.body.customer_id;
  handleRecommendation(customer_id, res);
});

// Core recommendation endpoint — GET (for browser/frontend convenience)
app.get('/api/get-recommendation', (req, res) => {
  const customer_id = req.query.customer_id;
  handleRecommendation(customer_id, res);
});

// Shared recommendation handler
function handleRecommendation(customer_id, res) {
  if (!customer_id) {
    return res.status(400).json({
      success: false,
      error: 'Missing required parameter: customer_id',
      hint: 'Send { customer_id: "c_001" } in request body or ?customer_id=c_001 as query param',
    });
  }

  console.log(`\n${'═'.repeat(60)}`);
  console.log(`RECOMMENDATION REQUEST for customer: ${customer_id}`);
  console.log('═'.repeat(60));

  try {
    const result = getRecommendation(customer_id);

    // Print decision log to server console
    if (result.decision_logs) {
      result.decision_logs.forEach((line) => console.log(line));
    }

    const statusCode = result.success ? 200 : 404;
    res.status(statusCode).json(result);
  } catch (err) {
    console.error('Recommendation error:', err);
    res.status(500).json({
      success: false,
      error: 'Internal server error',
      details: err.message,
    });
  }
}

// ── 404 fallback ──────────────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ success: false, error: `Route not found: ${req.method} ${req.path}` });
});

// ── Start server ──────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log('');
  console.log('╔══════════════════════════════════════════════╗');
  console.log('║   🚀 Magicpin AI Engagement System           ║');
  console.log(`║   Server running on http://localhost:${PORT}   ║`);
  console.log('╚══════════════════════════════════════════════╝');
  console.log('');
  console.log('Available endpoints:');
  console.log('  GET  /api/customers');
  console.log('  GET  /api/merchants');
  console.log('  GET  /api/triggers');
  console.log('  POST /api/get-recommendation  { customer_id }');
  console.log('  GET  /api/get-recommendation?customer_id=c_001');
  console.log('');
});

module.exports = app;
