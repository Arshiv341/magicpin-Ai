/**
 * scoringEngine.js
 * Computes a composite score for each merchant-offer combination.
 *
 * Formula:
 *   score = distance_weight + preference_weight + discount_weight + recency_weight
 */

const MAX_RELEVANT_DISTANCE_KM = 20;
const MAX_RECENCY_DAYS = 180;

const SCORE_WEIGHTS = Object.freeze({
  distance: 0.15,
  discount: 0.1,
  recency: 0.1,
  success_rate: 0.15,
  category_preference: 0.15,
  engagement_probability: 0.15,
  relevance: 0.12,
  engagement: 0.08,
});

const CATEGORY_KEYWORDS_BY_TIME = Object.freeze({
  morning: ['breakfast', 'cafe', 'coffee', 'idli', 'dosa', 'poha'],
  evening: ['dinner', 'restaurant', 'thali', 'biryani', 'pizza'],
});

/**
 * Haversine formula — compute distance in km between two lat/lng points.
 * @param {number} lat1
 * @param {number} lng1
 * @param {number} lat2
 * @param {number} lng2
 * @returns {number} distance in km
 */
function haversineDistance(lat1, lng1, lat2, lng2) {
  const R = 6371; // Earth's radius km
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

/**
 * Normalize a value to [0, 1] given a min and max.
 */
function normalize(value, min, max) {
  if (max === min) return 0.5;
  return Math.max(0, Math.min(1, (value - min) / (max - min)));
}

function getTimeBucket(referenceDate = new Date()) {
  const hour = referenceDate.getHours();
  if (hour >= 5 && hour < 11) return 'morning';
  if (hour >= 17 && hour < 23) return 'evening';
  return 'other';
}

function parseDateToEpoch(dateInput) {
  const ts = Date.parse(dateInput);
  return Number.isFinite(ts) ? ts : null;
}

function daysBetween(fromEpochMs, toEpochMs) {
  const oneDayMs = 24 * 60 * 60 * 1000;
  return Math.max(0, (toEpochMs - fromEpochMs) / oneDayMs);
}

function getMerchantRecencyStats(history, merchantId, nowEpochMs) {
  const relevant = history.filter((entry) => entry.merchant_id === merchantId);
  if (!relevant.length) {
    return {
      visitCount: 0,
      latestVisitAt: null,
      daysSinceLastVisit: MAX_RECENCY_DAYS,
      recencyScore: 0,
    };
  }

  let latestVisitAt = null;
  for (const entry of relevant) {
    const parsed = parseDateToEpoch(entry.date || entry.timestamp);
    if (parsed !== null && (latestVisitAt === null || parsed > latestVisitAt)) {
      latestVisitAt = parsed;
    }
  }

  if (latestVisitAt === null) {
    return {
      visitCount: relevant.length,
      latestVisitAt: null,
      daysSinceLastVisit: MAX_RECENCY_DAYS,
      recencyScore: 0.15,
    };
  }

  const daysSinceLastVisit = daysBetween(latestVisitAt, nowEpochMs);
  const recencyScore = normalize(MAX_RECENCY_DAYS - daysSinceLastVisit, 0, MAX_RECENCY_DAYS);

  return {
    visitCount: relevant.length,
    latestVisitAt,
    daysSinceLastVisit,
    recencyScore,
  };
}

function computeTimeRelevanceScore(merchant, offer, timeBucket) {
  if (timeBucket === 'other') {
    return { score: 0.5, logs: ['Time bucket neutral: +0.50'] };
  }

  const logs = [];
  let score = 0;
  const category = String(merchant.category || '').toLowerCase();
  const name = String(merchant.name || '').toLowerCase();
  const offerTitle = String(offer.title || '').toLowerCase();
  const searchBlob = `${category} ${name} ${offerTitle}`;
  const keywords = CATEGORY_KEYWORDS_BY_TIME[timeBucket];

  if (timeBucket === 'morning') {
    if (category === 'restaurants' && keywords.some((k) => searchBlob.includes(k))) {
      score += 1;
      logs.push('Morning + breakfast/cafe relevance: +1.00');
    } else if (category === 'restaurants') {
      score += 0.65;
      logs.push('Morning + restaurant fallback relevance: +0.65');
    } else {
      score += 0.35;
      logs.push('Morning non-breakfast category: +0.35');
    }
  } else if (timeBucket === 'evening') {
    if (category === 'restaurants') {
      score += 1;
      logs.push('Evening + restaurant relevance: +1.00');
    } else {
      score += 0.4;
      logs.push('Evening non-restaurant category: +0.40');
    }
  }

  return { score: Math.min(1, score), logs };
}

/**
 * Compute user preference score for a given merchant.
 * Considers category match, past visits, and discount sensitivity.
 *
 * @param {object} customer  - customer record
 * @param {object} merchant  - merchant record
 * @returns {number} preference score [0, 1]
 */
function computeUserPreferenceScore(customer, merchant, visitStats, timeScore) {
  let score = 0;
  let maxScore = 0;
  const logs = [];

  // 1. Category match
  if (customer.preferences && customer.preferences.categories) {
    if (customer.preferences.categories.includes(merchant.category)) {
      score += 0.4;
      maxScore += 0.4;
      logs.push(`Category match (${merchant.category}): +0.40`);
    } else {
      maxScore += 0.4;
    }
  } else {
    maxScore += 0.4;
  }

  // 2. Past visit bonus (stronger for repeated visits)
  if (visitStats.visitCount > 0) {
    const visitBonus = Math.min(0.35, 0.2 + visitStats.visitCount * 0.05);
    score += visitBonus;
    maxScore += 0.35;
    logs.push(`Previously visited ${visitStats.visitCount}x: +${visitBonus.toFixed(2)}`);
  } else {
    maxScore += 0.35;
  }

  // 3. Verified merchant preference (customers trust verified merchants)
  if (merchant.verified) {
    score += 0.15;
    logs.push(`Merchant verified: +0.15`);
  }
  maxScore += 0.15;

  // 4. Rating bonus
  const ratingBonus = normalize(merchant.rating, 1, 5) * 0.15;
  score += ratingBonus;
  maxScore += 0.15;
  logs.push(`Rating ${merchant.rating}/5.0: +${ratingBonus.toFixed(2)}`);

  // 5. Time-of-day fit nudges preference quality
  const timeBonus = timeScore * 0.1;
  score += timeBonus;
  maxScore += 0.1;
  logs.push(`Time relevance bonus: +${timeBonus.toFixed(2)}`);

  const normalizedScore = maxScore > 0 ? normalize(score, 0, maxScore) : 0;
  return { score: normalizedScore, logs };
}

function computeSuccessRateScore(merchant) {
  const ctr = merchant.performance?.ctr || 0;
  const rating = merchant.rating || 0;
  const reviews = merchant.reviews_count || 0;
  const ctrNormalized = normalize(ctr, 0, 0.08);
  const ratingNormalized = normalize(rating, 1, 5);
  const reviewConfidence = normalize(reviews, 0, 300);
  const score = ctrNormalized * 0.5 + ratingNormalized * 0.3 + reviewConfidence * 0.2;
  return {
    score: Math.min(1, score),
    logs: [
      `[SuccessRate] ctr=${ctr.toFixed(3)} rating=${rating.toFixed(1)} reviews=${reviews} => ${score.toFixed(3)}`,
    ],
  };
}

function computeCategoryPreferenceScore(customer, merchant, timeRelevanceScore) {
  const preferredCategories = Array.isArray(customer.preferences?.categories)
    ? customer.preferences.categories
    : [];
  const categoryMatch = preferredCategories.includes(merchant.category) ? 1 : 0;
  const blended = categoryMatch * 0.75 + timeRelevanceScore * 0.25;
  return {
    score: blended,
    logs: [
      `[CategoryPreference] category_match=${categoryMatch} time_fit=${timeRelevanceScore.toFixed(2)} => ${blended.toFixed(3)}`,
    ],
  };
}

function computeEngagementProbability(customer, offer, visitStats, distanceScore, categoryMatchScore) {
  const discountSensitivity = customer.preferences?.discount_sensitivity ?? 0.5;
  const discountNeedAlignment = normalize((offer.discount_pct || 0) / 100 * discountSensitivity, 0, 1);
  const revisitAffinity = normalize(visitStats.visitCount, 0, 5);
  const score =
    categoryMatchScore * 0.35 +
    distanceScore * 0.25 +
    discountNeedAlignment * 0.2 +
    revisitAffinity * 0.2;
  return {
    score: Math.min(1, score),
    logs: [
      `[EngagementProb] category=${categoryMatchScore.toFixed(3)} distance=${distanceScore.toFixed(3)} discount_fit=${discountNeedAlignment.toFixed(3)} revisit=${revisitAffinity.toFixed(3)} => ${score.toFixed(3)}`,
    ],
  };
}

function computeDiversityPenalty(merchant, options = {}) {
  const stats = options.diversityStats || { merchantCounts: {}, categoryCounts: {} };
  const merchantRepeats = stats.merchantCounts?.[merchant.merchant_id] || 0;
  const categoryRepeats = stats.categoryCounts?.[merchant.category] || 0;
  const penalty = Math.min(0.12, merchantRepeats * 0.04 + categoryRepeats * 0.02);
  return {
    penalty,
    logs: [`[Diversity] merchant_repeats=${merchantRepeats} category_repeats=${categoryRepeats} => -${penalty.toFixed(3)}`],
  };
}

function computeRelevanceScore(distanceScore, categoryPreferenceScore, recencyScore) {
  return distanceScore * 0.35 + categoryPreferenceScore * 0.45 + recencyScore * 0.2;
}

function computeEngagementScore(engagementProbabilityScore, successRateScore) {
  return engagementProbabilityScore * 0.6 + successRateScore * 0.4;
}

/**
 * Main scoring function.
 *
 * @param {object} customer  - customer record
 * @param {object} merchant  - merchant record
 * @param {object} offer     - specific offer from merchant
 * @returns {object} { totalScore, breakdown, distance_km }
 */
function computeScore(customer, merchant, offer, options = {}) {
  const logs = [];
  const now = options.referenceDate ? new Date(options.referenceDate) : new Date();
  const nowEpochMs = now.getTime();
  const timeBucket = getTimeBucket(now);
  const history = Array.isArray(options.userHistory) ? options.userHistory : [];

  // ── Component 1: Distance score ───────────────────────────────────────────
  const distance_km = haversineDistance(
    customer.lat,
    customer.lng,
    merchant.lat,
    merchant.lng
  );
  const distanceScore = normalize(MAX_RELEVANT_DISTANCE_KM - distance_km, 0, MAX_RELEVANT_DISTANCE_KM);
  const distanceWeighted = distanceScore * SCORE_WEIGHTS.distance;
  logs.push(
    `[Distance] ${distance_km.toFixed(2)} km → ${distanceScore.toFixed(3)} × ${SCORE_WEIGHTS.distance} = ${distanceWeighted.toFixed(3)}`
  );

  // ── Component 2: Discount score ───────────────────────────────────────────
  const discountPct = offer.discount_pct || 0; // 0–100
  const discountScore = normalize(discountPct, 0, 100);
  const discountWeighted = discountScore * SCORE_WEIGHTS.discount;
  logs.push(
    `[Discount] ${discountPct}% → ${discountScore.toFixed(3)} × ${SCORE_WEIGHTS.discount} = ${discountWeighted.toFixed(3)}`
  );

  // ── Component 3: Time-of-day relevance ───────────────────────────────────
  const timeRelevance = computeTimeRelevanceScore(merchant, offer, timeBucket);
  timeRelevance.logs.forEach((line) => logs.push(`[Time] ${line}`));

  // ── Component 4: User preference score ───────────────────────────────────
  const visitStats = getMerchantRecencyStats(history, merchant.merchant_id, nowEpochMs);
  const { score: prefScore, logs: prefLogs } = computeUserPreferenceScore(
    customer,
    merchant,
    visitStats,
    timeRelevance.score
  );
  const prefWeighted = prefScore * 0.05;
  prefLogs.forEach((l) => logs.push(`[Preference] ${l}`));
  logs.push(
    `[Preference] ${prefScore.toFixed(3)} × 0.05 = ${prefWeighted.toFixed(3)}`
  );

  // ── Component 5: Recency score ───────────────────────────────────────────
  const recencyWeighted = visitStats.recencyScore * SCORE_WEIGHTS.recency;
  logs.push(
    `[Recency] last_visit_days=${visitStats.daysSinceLastVisit.toFixed(1)} score=${visitStats.recencyScore.toFixed(3)} × ${SCORE_WEIGHTS.recency} = ${recencyWeighted.toFixed(3)}`
  );

  // ── Component 6: Past success rate ───────────────────────────────────────
  const successRate = computeSuccessRateScore(merchant);
  successRate.logs.forEach((line) => logs.push(line));
  const successRateWeighted = successRate.score * SCORE_WEIGHTS.success_rate;

  // ── Component 7: Category preference ─────────────────────────────────────
  const categoryPreference = computeCategoryPreferenceScore(customer, merchant, timeRelevance.score);
  categoryPreference.logs.forEach((line) => logs.push(line));
  const categoryPreferenceWeighted = categoryPreference.score * SCORE_WEIGHTS.category_preference;

  // ── Component 8: User engagement probability ─────────────────────────────
  const engagement = computeEngagementProbability(
    customer,
    offer,
    visitStats,
    distanceScore,
    categoryPreference.score
  );
  engagement.logs.forEach((line) => logs.push(line));
  const engagementWeighted = engagement.score * SCORE_WEIGHTS.engagement_probability;

  // ── Component 9: Relevance optimization layer ────────────────────────────
  const relevanceScore = computeRelevanceScore(
    distanceScore,
    categoryPreference.score,
    visitStats.recencyScore
  );
  const relevanceWeighted = relevanceScore * SCORE_WEIGHTS.relevance;
  logs.push(
    `[Relevance] distance=${distanceScore.toFixed(3)} category_pref=${categoryPreference.score.toFixed(
      3
    )} recency=${visitStats.recencyScore.toFixed(3)} => ${relevanceScore.toFixed(3)} × ${SCORE_WEIGHTS.relevance} = ${relevanceWeighted.toFixed(3)}`
  );

  // ── Component 10: Engagement optimization layer ──────────────────────────
  const engagementScore = computeEngagementScore(engagement.score, successRate.score);
  const engagementLayerWeighted = engagementScore * SCORE_WEIGHTS.engagement;
  logs.push(
    `[Engagement] prob=${engagement.score.toFixed(3)} success_rate=${successRate.score.toFixed(
      3
    )} => ${engagementScore.toFixed(3)} × ${SCORE_WEIGHTS.engagement} = ${engagementLayerWeighted.toFixed(3)}`
  );

  // ── Component 11: Diversity penalty ──────────────────────────────────────
  const diversityPenalty = computeDiversityPenalty(merchant, options);
  diversityPenalty.logs.forEach((line) => logs.push(line));

  // ── Total score ───────────────────────────────────────────────────────────
  const totalScore =
    distanceWeighted +
    prefWeighted +
    discountWeighted +
    recencyWeighted +
    successRateWeighted +
    categoryPreferenceWeighted +
    engagementWeighted +
    relevanceWeighted +
    engagementLayerWeighted -
    diversityPenalty.penalty;

  logs.push(
    `[Total] distance(${distanceWeighted.toFixed(3)}) + preference(${prefWeighted.toFixed(
      3
    )}) + discount(${discountWeighted.toFixed(3)}) + recency(${recencyWeighted.toFixed(
      3
    )}) + success_rate(${successRateWeighted.toFixed(3)}) + category_preference(${categoryPreferenceWeighted.toFixed(
      3
    )}) + engagement_probability(${engagementWeighted.toFixed(3)}) + relevance(${relevanceWeighted.toFixed(
      3
    )}) + engagement_layer(${engagementLayerWeighted.toFixed(3)}) - diversity_penalty(${diversityPenalty.penalty.toFixed(
      3
    )}) = ${totalScore.toFixed(4)}`
  );

  return {
    totalScore: parseFloat(totalScore.toFixed(4)),
    breakdown: {
      distance_weight: parseFloat(distanceWeighted.toFixed(4)),
      preference_weight: parseFloat(prefWeighted.toFixed(4)),
      discount_weight: parseFloat(discountWeighted.toFixed(4)),
      recency_weight: parseFloat(recencyWeighted.toFixed(4)),
      success_rate_weight: parseFloat(successRateWeighted.toFixed(4)),
      category_preference_weight: parseFloat(categoryPreferenceWeighted.toFixed(4)),
      engagement_probability_weight: parseFloat(engagementWeighted.toFixed(4)),
      relevance_weight: parseFloat(relevanceWeighted.toFixed(4)),
      engagement_weight: parseFloat(engagementLayerWeighted.toFixed(4)),
      relevance_score: parseFloat(relevanceScore.toFixed(4)),
      engagement_score: parseFloat(engagementScore.toFixed(4)),
      diversity_penalty: parseFloat(diversityPenalty.penalty.toFixed(4)),
      time_bucket: timeBucket,
      visit_count: visitStats.visitCount,
      days_since_last_visit: parseFloat(visitStats.daysSinceLastVisit.toFixed(2)),
    },
    distance_km: parseFloat(distance_km.toFixed(2)),
    decision_logs: logs,
  };
}

module.exports = {
  computeScore,
  haversineDistance,
  getTimeBucket,
  SCORE_WEIGHTS,
};
