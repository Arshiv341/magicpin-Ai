/**
 * recommendationEngine.js
 * Core recommendation logic:
 *  1. Load customers and merchants
 *  2. For the given customer, score all merchants that have active offers
 *  3. Use triggerEngine to inject urgency context
 *  4. Return the best-scored recommendation with decision logs
 */

const fs = require('fs');
const path = require('path');
const { computeScore } = require('./scoringEngine');
const { getBestTrigger } = require('./triggerEngine');
const {
  getMergedUserHistory,
  trackMerchantVisit,
  getRecommendationHistory,
  wasOfferRecommendedRecently,
  getRecommendationDiversityStats,
  trackRecommendationEvent,
} = require('./userHistoryService');

let customersCache = null;
let merchantsCache = null;

// ── Data Loaders ────────────────────────────────────────────────────────────

function loadCustomers() {
  if (customersCache) return customersCache;
  const filePath = path.join(__dirname, '../data/customers.json');
  customersCache = JSON.parse(fs.readFileSync(filePath, 'utf8')).customers;
  return customersCache;
}

function loadMerchants() {
  if (merchantsCache) return merchantsCache;
  const filePath = path.join(__dirname, '../data/merchants.json');
  merchantsCache = JSON.parse(fs.readFileSync(filePath, 'utf8')).merchants;
  return merchantsCache;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Filter merchants that have at least one active offer and are subscription-active.
 * @param {Array} merchants
 * @returns {Array} eligible merchants
 */
function getEligibleMerchants(merchants) {
  return merchants.filter((m) => {
    const hasOffer = m.offers && m.offers.some((o) => o.status === 'active');
    const subOk = ['active', 'trial'].includes(m.subscription?.status);
    return hasOffer && subOk;
  });
}

/**
 * Build a human-readable rationale string for the recommendation.
 * @param {object} customer
 * @param {object} merchant
 * @param {object} offer
 * @param {object} scoreResult
 * @param {object} triggerResult
 * @returns {string}
 */
function buildRationale(customer, merchant, offer, scoreResult, triggerResult) {
  const lines = [];

  lines.push(`Recommended "${offer.title}" at ${merchant.name} for ${customer.name}.`);

  if (triggerResult.trigger) {
    lines.push(
      `Triggered by: [${triggerResult.trigger.kind}] (urgency ${triggerResult.trigger.urgency}/5) — ${
        triggerResult.intent?.message_flavor || ''
      } message warranted.`
    );
  }

  lines.push(
    `Score: ${scoreResult.totalScore} = ` +
      `distance(${scoreResult.breakdown.distance_weight}) + ` +
      `discount(${scoreResult.breakdown.discount_weight}) + ` +
      `recency(${scoreResult.breakdown.recency_weight}) + ` +
      `success_rate(${scoreResult.breakdown.success_rate_weight}) + ` +
      `category_preference(${scoreResult.breakdown.category_preference_weight}) + ` +
      `engagement_probability(${scoreResult.breakdown.engagement_probability_weight}) + ` +
      `diversity_penalty(-${scoreResult.breakdown.diversity_penalty})`
  );

  lines.push(`Distance: ${scoreResult.distance_km} km from customer.`);

  if (merchant.verified) lines.push(`Merchant is verified on Google Business Profile.`);
  if (merchant.rating >= 4.5) lines.push(`High rating: ${merchant.rating}★ (${merchant.reviews_count} reviews).`);
  if (customer.preferences?.categories?.includes(merchant.category)) {
    lines.push(`Category "${merchant.category}" matches customer preference.`);
  }

  return lines.join(' ');
}

function buildSelectionExplanation(best, runnerUp, triggerResult, meta = {}) {
  const reasons = [];
  const b = best.scoreResult.breakdown;

  if (b.category_preference_weight >= 0.12) {
    reasons.push('Strong category fit with your preferences');
  }
  if (b.engagement_probability_weight >= 0.09) {
    reasons.push('High predicted chance of user engagement');
  }
  if (b.success_rate_weight >= 0.12) {
    reasons.push('Merchant has a strong historical success profile');
  }
  if (b.recency_weight >= 0.06 && b.visit_count > 0) {
    reasons.push('You have positive recent history with this merchant');
  }
  if ((best.offer.discount_pct || 0) >= 40) {
    reasons.push('Offer has meaningful discount value');
  }
  if (meta.timeBucket === 'morning') {
    reasons.push('Morning context prioritized breakfast-friendly options');
  } else if (meta.timeBucket === 'evening') {
    reasons.push('Evening context prioritized restaurant options');
  }
  if (triggerResult.trigger) {
    reasons.push(`Active trigger "${triggerResult.trigger.kind}" increased priority`);
  }

  const scoreGap = runnerUp
    ? parseFloat((best.scoreResult.totalScore - runnerUp.scoreResult.totalScore).toFixed(4))
    : best.scoreResult.totalScore;

  return {
    text: `Selected because it ranked highest on personalized score components, with a score gap of ${scoreGap} over the next best option.`,
    top_reasons: reasons.slice(0, 5),
    score_gap_vs_runner_up: scoreGap,
  };
}

// ── Main Recommendation Function ─────────────────────────────────────────────

/**
 * Generate a recommendation for the given customer ID.
 *
 * @param {string} customerId
 * @returns {object} recommendation result with logs
 */
function getRecommendation(customerId, options = {}) {
  const allLogs = [];
  const startTs = Date.now();
  const nowIso = options.referenceDate || new Date().toISOString();

  allLogs.push(`══ RECOMMENDATION ENGINE STARTED ══`);
  allLogs.push(`Timestamp: ${nowIso}`);
  allLogs.push(`Input Customer ID: ${customerId}`);

  // ── Step 1: Load data ──────────────────────────────────────────────────────
  allLogs.push(`\n── Step 1: Loading Data ──`);
  const customers = loadCustomers();
  const merchants = loadMerchants();
  allLogs.push(`Loaded ${customers.length} customers, ${merchants.length} merchants`);

  // ── Step 2: Find customer ──────────────────────────────────────────────────
  allLogs.push(`\n── Step 2: Finding Customer ──`);
  const customer = customers.find((c) => c.customer_id === customerId);
  if (!customer) {
    return {
      success: false,
      error: `Customer "${customerId}" not found`,
      available_ids: customers.map((c) => c.customer_id),
      logs: allLogs,
    };
  }
  allLogs.push(`Customer found: ${customer.name} | City: ${customer.city} | State: ${customer.state}`);
  allLogs.push(`Customer preferences: ${JSON.stringify(customer.preferences)}`);
  allLogs.push(`Customer location: (${customer.lat}, ${customer.lng})`);

  // ── Step 2.1: Build user history (profile + tracked interactions) ─────────
  const userHistory = getMergedUserHistory(customer);
  const recommendationHistory = getRecommendationHistory(customer.customer_id);
  const diversityStats = getRecommendationDiversityStats(customer.customer_id, 7);
  allLogs.push(`User history entries loaded: ${userHistory.length}`);
  allLogs.push(`Recommendation history entries loaded: ${recommendationHistory.length}`);

  // ── Step 3: Get trigger context ────────────────────────────────────────────
  allLogs.push(`\n── Step 3: Trigger Engine ──`);
  const triggerResult = getBestTrigger(customer, {
    userHistory,
    recommendationHistory,
    referenceDate: nowIso,
  });
  triggerResult.logs.forEach((l) => allLogs.push(`  ${l}`));

  // ── Step 4: Get eligible merchants ────────────────────────────────────────
  allLogs.push(`\n── Step 4: Merchant Eligibility Filter ──`);
  const eligible = getEligibleMerchants(merchants);
  allLogs.push(`${eligible.length}/${merchants.length} merchants are eligible (active subscription + active offer)`);
  eligible.forEach((m) => allLogs.push(`  ✓ ${m.merchant_id}: ${m.name} (${m.city})`));

  // ── Step 5: Score each merchant-offer pair ────────────────────────────────
  allLogs.push(`\n── Step 5: Scoring Merchant-Offer Pairs ──`);
  allLogs.push(
    `Formula: score = distance + discount + recency + success_rate + category_preference + engagement_probability + relevance + engagement - diversity_penalty`
  );
  allLogs.push(`Cooldown policy: same offer is blocked if recommended in last 48 hours`);

  const candidates = [];

  for (const merchant of eligible) {
    const activeOffers = merchant.offers.filter((o) => o.status === 'active');

    for (const offer of activeOffers) {
      if (wasOfferRecommendedRecently(customer.customer_id, offer.id, 48, nowIso)) {
        allLogs.push(`\n  [Cooldown Skip] ${merchant.name} → [${offer.title}] (seen within 48h)`);
        continue;
      }

      const scoreResult = computeScore(customer, merchant, offer, {
        userHistory,
        diversityStats,
        referenceDate: nowIso,
      });

      allLogs.push(`\n  [${merchant.name}] → [${offer.title}]`);
      scoreResult.decision_logs.forEach((l) => allLogs.push(`    ${l}`));

      candidates.push({ merchant, offer, scoreResult });
    }
  }

  // ── Step 6: Boost score for trigger-aligned merchant ──────────────────────
  if (triggerResult.trigger) {
    const triggeredMerchantId = triggerResult.trigger.merchant_id;
    allLogs.push(`\n── Step 6: Trigger Boost ──`);
    allLogs.push(`Trigger merchant: ${triggeredMerchantId}`);

    candidates.forEach((c) => {
      if (c.merchant.merchant_id === triggeredMerchantId) {
        const urgencyBoost = (triggerResult.trigger.urgency / 5) * 0.1; // max +0.10
        const prevScore = c.scoreResult.totalScore;
        c.scoreResult.totalScore = parseFloat((prevScore + urgencyBoost).toFixed(4));
        c.scoreResult.breakdown.trigger_boost = parseFloat(urgencyBoost.toFixed(4));
        allLogs.push(
          `  Boosted ${c.merchant.name} by +${urgencyBoost.toFixed(4)} (urgency ${triggerResult.trigger.urgency}/5)`
        );
      }
    });
  }

  // ── Step 7: Sort and pick best ────────────────────────────────────────────
  allLogs.push(`\n── Step 7: Ranking & Selection ──`);
  candidates.sort((a, b) => b.scoreResult.totalScore - a.scoreResult.totalScore);

  allLogs.push(`Ranked candidates:`);
  candidates.forEach((c, i) => {
    allLogs.push(
      `  ${i + 1}. [Score: ${c.scoreResult.totalScore}] ${c.merchant.name} → "${c.offer.title}" (${c.scoreResult.distance_km} km)`
    );
  });

  if (!candidates.length) {
    return {
      success: false,
      error: 'No eligible merchant-offer pairs found',
      logs: allLogs,
    };
  }

  const best = candidates[0];
  const runnerUp = candidates[1] || null;
  const rationale = buildRationale(
    customer,
    best.merchant,
    best.offer,
    best.scoreResult,
    triggerResult
  );

  const elapsed = Date.now() - startTs;
  allLogs.push(`\n══ RECOMMENDATION COMPLETE (${elapsed}ms) ══`);
  allLogs.push(`Winner: ${best.merchant.name} → "${best.offer.title}" | Score: ${best.scoreResult.totalScore}`);

  // Persist recommendation as a tracked user interaction for future recency bias.
  trackMerchantVisit(customer.customer_id, best.merchant.merchant_id, {
    service: best.offer.title,
    source: 'recommendation',
  });
  trackRecommendationEvent(customer.customer_id, best.merchant, best.offer, {
    source: 'recommendation',
    timestamp: nowIso,
  });

  const selectionExplanation = buildSelectionExplanation(best, runnerUp, triggerResult, {
    timeBucket: best.scoreResult.breakdown.time_bucket,
  });

  // ── Response ──────────────────────────────────────────────────────────────
  return {
    success: true,
    customer: {
      id: customer.customer_id,
      name: customer.name,
      city: customer.city,
      locality: customer.locality,
      state: customer.state,
      language_pref: customer.language_pref,
    },
    recommended_merchant: {
      id: best.merchant.merchant_id,
      name: best.merchant.name,
      category: best.merchant.category,
      city: best.merchant.city,
      locality: best.merchant.locality,
      rating: best.merchant.rating,
      reviews: best.merchant.reviews_count,
      verified: best.merchant.verified,
      distance_km: best.scoreResult.distance_km,
      subscription_status: best.merchant.subscription?.status,
    },
    offer: {
      id: best.offer.id,
      title: best.offer.title,
      discount_pct: best.offer.discount_pct,
      status: best.offer.status,
    },
    score: best.scoreResult.totalScore,
    score_breakdown: best.scoreResult.breakdown,
    user_history_count: userHistory.length,
    recommendation_history_count: recommendationHistory.length,
    trigger: triggerResult.trigger
      ? {
          id: triggerResult.trigger.id,
          kind: triggerResult.trigger.kind,
          urgency: triggerResult.trigger.urgency,
          intent: triggerResult.intent,
          payload: triggerResult.trigger.payload,
        }
      : null,
    rationale,
    explanation: selectionExplanation,
    all_candidates: candidates.slice(0, 5).map((c) => ({
      merchant: c.merchant.name,
      offer: c.offer.title,
      score: c.scoreResult.totalScore,
      distance_km: c.scoreResult.distance_km,
      why_considered: c.scoreResult.decision_logs.slice(-3),
      breakdown: c.scoreResult.breakdown,
    })),
    decision_logs: allLogs,
    processing_time_ms: elapsed,
  };
}

module.exports = { getRecommendation, loadCustomers, loadMerchants };
