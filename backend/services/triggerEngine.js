/**
 * triggerEngine.js
 * Responsible for:
 *  - Loading trigger data
 *  - Finding relevant triggers for a customer
 *  - Analyzing trigger intent (urgency, kind, scope)
 *  - Building a trigger context that recommendation engine can use
 */

const fs = require('fs');
const path = require('path');

let triggersCache = null;

function parseEpoch(value) {
  const ts = Date.parse(value);
  return Number.isFinite(ts) ? ts : null;
}

function getDaysSince(dateValue, nowEpochMs) {
  const ts = parseEpoch(dateValue);
  if (ts === null) return null;
  return Math.max(0, (nowEpochMs - ts) / (24 * 60 * 60 * 1000));
}

function getTimeBucket(referenceDate = new Date()) {
  const hour = referenceDate.getHours();
  if (hour >= 5 && hour < 11) return 'morning';
  if (hour >= 17 && hour < 23) return 'evening';
  return 'other';
}

function buildDynamicTriggers(customer, context = {}) {
  const now = context.referenceDate ? new Date(context.referenceDate) : new Date();
  const nowEpoch = now.getTime();
  const userHistory = Array.isArray(context.userHistory) ? context.userHistory : [];
  const recommendationHistory = Array.isArray(context.recommendationHistory)
    ? context.recommendationHistory
    : [];
  const dynamicTriggers = [];

  // Trigger Type: inactivity
  const latestActivity = userHistory[0];
  const daysSinceActivity = latestActivity
    ? getDaysSince(latestActivity.timestamp || latestActivity.date, nowEpoch)
    : null;
  if (daysSinceActivity !== null && daysSinceActivity >= 14) {
    dynamicTriggers.push({
      id: `dyn_inactivity_${customer.customer_id}`,
      kind: 'inactivity',
      source: 'dynamic',
      scope: 'customer',
      merchant_id: customer.merchant_id,
      customer_id: customer.customer_id,
      urgency: Math.min(5, Math.max(2, Math.floor(daysSinceActivity / 10))),
      payload: {
        days_inactive: Math.floor(daysSinceActivity),
        action: 'reengage_customer',
      },
    });
  }

  // Trigger Type: location change
  const recentRecommendation = recommendationHistory[0];
  if (recentRecommendation && recentRecommendation.locality) {
    const localityChanged = recentRecommendation.locality !== customer.locality;
    const cityChanged = recentRecommendation.city && recentRecommendation.city !== customer.city;
    if (localityChanged || cityChanged) {
      dynamicTriggers.push({
        id: `dyn_location_${customer.customer_id}`,
        kind: 'location_change',
        source: 'dynamic',
        scope: 'customer',
        merchant_id: null,
        customer_id: customer.customer_id,
        urgency: cityChanged ? 4 : 3,
        payload: {
          previous_city: recentRecommendation.city || 'unknown',
          previous_locality: recentRecommendation.locality || 'unknown',
          current_city: customer.city,
          current_locality: customer.locality,
          action: 'refresh_local_recommendations',
        },
      });
    }
  }

  // Trigger Type: time-based
  const timeBucket = getTimeBucket(now);
  if (timeBucket !== 'other') {
    dynamicTriggers.push({
      id: `dyn_time_${customer.customer_id}_${timeBucket}`,
      kind: 'time_based',
      source: 'dynamic',
      scope: 'customer',
      merchant_id: null,
      customer_id: customer.customer_id,
      urgency: 2,
      payload: {
        bucket: timeBucket,
        action: timeBucket === 'morning' ? 'promote_breakfast' : 'promote_dinner',
      },
    });
  }

  return dynamicTriggers;
}

/**
 * Load triggers from JSON file (cached after first load).
 */
function loadTriggers() {
  if (triggersCache) return triggersCache;
  const filePath = path.join(__dirname, '../data/triggers.json');
  const raw = fs.readFileSync(filePath, 'utf8');
  triggersCache = JSON.parse(raw).triggers;
  return triggersCache;
}

/**
 * Find triggers relevant to a specific customer.
 * Priority: customer-scoped triggers first, then merchant triggers for their merchant.
 *
 * @param {object} customer - customer record
 * @returns {Array} sorted triggers (by urgency desc)
 */
function getTriggersForCustomer(customer, context = {}) {
  const triggers = loadTriggers();
  const logs = [];

  logs.push(`Scanning ${triggers.length} triggers for customer ${customer.customer_id} (${customer.name})`);

  // Customer-scoped triggers matching this customer
  const customerTriggers = triggers.filter(
    (t) => t.scope === 'customer' && t.customer_id === customer.customer_id
  );
  logs.push(`  → ${customerTriggers.length} direct customer triggers found`);

  // Merchant-scoped triggers for the customer's primary merchant
  const merchantTriggers = triggers.filter(
    (t) => t.scope === 'merchant' && t.merchant_id === customer.merchant_id
  );
  logs.push(`  → ${merchantTriggers.length} merchant triggers for ${customer.merchant_id}`);

  const dynamicTriggers = buildDynamicTriggers(customer, context);
  logs.push(`  → ${dynamicTriggers.length} dynamic triggers generated`);

  // Combine and sort by urgency (5 = highest)
  const combined = [...customerTriggers, ...merchantTriggers, ...dynamicTriggers].sort(
    (a, b) => b.urgency - a.urgency
  );

  logs.push(`  → ${combined.length} total triggers (sorted by urgency)`);
  combined.forEach((t) => {
    logs.push(`    ✦ [${t.id}] kind=${t.kind} urgency=${t.urgency} scope=${t.scope}`);
  });

  return { triggers: combined, logs };
}

/**
 * Analyze a trigger's intent — what action or message type it calls for.
 *
 * @param {object} trigger
 * @returns {object} intent analysis
 */
function analyzeTriggerIntent(trigger) {
  const intentMap = {
    research_digest: {
      intent: 'share_insight',
      cta_type: 'open_ended',
      priority: 'medium',
      message_flavor: 'informational',
    },
    regulation_change: {
      intent: 'compliance_nudge',
      cta_type: 'binary_yes_stop',
      priority: 'high',
      message_flavor: 'urgent',
    },
    recall_due: {
      intent: 'appointment_booking',
      cta_type: 'slot_choice',
      priority: 'medium',
      message_flavor: 'personal_care',
    },
    perf_dip: {
      intent: 'performance_alert',
      cta_type: 'binary_yes_stop',
      priority: 'high',
      message_flavor: 'loss_aversion',
    },
    renewal_due: {
      intent: 'subscription_renewal',
      cta_type: 'binary_yes_stop',
      priority: 'high',
      message_flavor: 'urgency',
    },
    festival_upcoming: {
      intent: 'seasonal_campaign',
      cta_type: 'binary_yes_stop',
      priority: 'low',
      message_flavor: 'opportunity',
    },
    ipl_match_today: {
      intent: 'event_push',
      cta_type: 'binary_yes_stop',
      priority: 'medium',
      message_flavor: 'excitement',
    },
    perf_spike: {
      intent: 'capitalize_momentum',
      cta_type: 'open_ended',
      priority: 'low',
      message_flavor: 'positive',
    },
    supply_alert: {
      intent: 'safety_action',
      cta_type: 'binary_yes_stop',
      priority: 'critical',
      message_flavor: 'compliance',
    },
    winback_eligible: {
      intent: 'reactivation',
      cta_type: 'binary_yes_stop',
      priority: 'medium',
      message_flavor: 'loss_aversion',
    },
    milestone_reached: {
      intent: 'celebrate_grow',
      cta_type: 'open_ended',
      priority: 'low',
      message_flavor: 'positive',
    },
    competitor_opened: {
      intent: 'competitive_defense',
      cta_type: 'binary_yes_stop',
      priority: 'medium',
      message_flavor: 'urgency',
    },
    seasonal_perf_dip: {
      intent: 'counter_seasonal_trend',
      cta_type: 'binary_yes_stop',
      priority: 'low',
      message_flavor: 'opportunity',
    },
    gbp_unverified: {
      intent: 'profile_improvement',
      cta_type: 'binary_yes_stop',
      priority: 'medium',
      message_flavor: 'opportunity',
    },
    customer_lapsed_hard: {
      intent: 'winback_customer',
      cta_type: 'binary_yes_stop',
      priority: 'medium',
      message_flavor: 'loss_aversion',
    },
    inactivity: {
      intent: 'reactivate_user',
      cta_type: 'binary_yes_stop',
      priority: 'high',
      message_flavor: 'winback',
    },
    location_change: {
      intent: 'retarget_by_location',
      cta_type: 'open_ended',
      priority: 'medium',
      message_flavor: 'contextual',
    },
    time_based: {
      intent: 'time_context_offer',
      cta_type: 'open_ended',
      priority: 'medium',
      message_flavor: 'timely',
    },
  };

  const intent = intentMap[trigger.kind] || {
    intent: 'general_engagement',
    cta_type: 'open_ended',
    priority: 'low',
    message_flavor: 'informational',
  };

  return { ...intent, trigger_id: trigger.id, trigger_kind: trigger.kind };
}

/**
 * Get the highest-urgency trigger for this customer (for recommendation context).
 *
 * @param {object} customer
 * @returns {object|null} best trigger with intent analysis
 */
function getBestTrigger(customer, context = {}) {
  const { triggers, logs } = getTriggersForCustomer(customer, context);
  if (!triggers.length) {
    return { trigger: null, intent: null, logs };
  }

  const best = triggers[0];
  const intent = analyzeTriggerIntent(best);
  logs.push(`Best trigger selected: [${best.id}] (urgency=${best.urgency})`);
  logs.push(`Intent analysis: ${intent.intent} | flavor=${intent.message_flavor} | cta=${intent.cta_type}`);

  return { trigger: best, intent, logs };
}

module.exports = { loadTriggers, getTriggersForCustomer, getBestTrigger, analyzeTriggerIntent };
