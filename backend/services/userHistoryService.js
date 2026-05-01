const fs = require('fs');
const path = require('path');

const USER_HISTORY_PATH = path.join(__dirname, '../data/user_history.json');
const DEFAULT_HISTORY_SHAPE = { users: {}, recommendations: {} };

let userHistoryCache = null;

function ensureHistoryFile() {
  if (!fs.existsSync(USER_HISTORY_PATH)) {
    fs.writeFileSync(USER_HISTORY_PATH, JSON.stringify(DEFAULT_HISTORY_SHAPE, null, 2), 'utf8');
  }
}

function loadUserHistoryStore() {
  if (userHistoryCache) return userHistoryCache;
  ensureHistoryFile();
  const raw = fs.readFileSync(USER_HISTORY_PATH, 'utf8');
  userHistoryCache = JSON.parse(raw);
  if (!userHistoryCache.users) userHistoryCache.users = {};
  if (!userHistoryCache.recommendations) userHistoryCache.recommendations = {};
  return userHistoryCache;
}

function persistHistoryStore(store) {
  fs.writeFileSync(USER_HISTORY_PATH, JSON.stringify(store, null, 2), 'utf8');
}

function normalizeVisitEntry(entry) {
  return {
    merchant_id: entry.merchant_id,
    service: entry.service || entry.event || 'unknown',
    date: entry.date || new Date().toISOString().slice(0, 10),
    timestamp: entry.timestamp || new Date().toISOString(),
    source: entry.source || 'profile',
  };
}

function parseEpoch(value) {
  const ts = Date.parse(value);
  return Number.isFinite(ts) ? ts : null;
}

function getMergedUserHistory(customer) {
  const store = loadUserHistoryStore();
  const profileHistory = Array.isArray(customer.visit_history) ? customer.visit_history : [];
  const trackedHistory = Array.isArray(store.users[customer.customer_id])
    ? store.users[customer.customer_id]
    : [];

  const merged = [...profileHistory, ...trackedHistory].map(normalizeVisitEntry);
  merged.sort((a, b) => {
    const aTs = Date.parse(a.date) || 0;
    const bTs = Date.parse(b.date) || 0;
    return bTs - aTs;
  });
  return merged;
}

function trackMerchantVisit(customerId, merchantId, meta = {}) {
  const store = loadUserHistoryStore();
  if (!store.users[customerId]) {
    store.users[customerId] = [];
  }

  const visit = normalizeVisitEntry({
    merchant_id: merchantId,
    service: meta.service || 'recommendation_click',
    date: meta.date || new Date().toISOString().slice(0, 10),
    source: meta.source || 'recommendation',
  });

  store.users[customerId].push(visit);

  // Keep only most recent entries to prevent unbounded growth in file mode.
  if (store.users[customerId].length > 200) {
    store.users[customerId] = store.users[customerId].slice(-200);
  }

  persistHistoryStore(store);
  userHistoryCache = store;
}

function getRecommendationHistory(customerId) {
  const store = loadUserHistoryStore();
  const history = Array.isArray(store.recommendations[customerId]) ? store.recommendations[customerId] : [];
  return [...history].sort((a, b) => {
    const aTs = parseEpoch(a.timestamp || a.date) || 0;
    const bTs = parseEpoch(b.timestamp || b.date) || 0;
    return bTs - aTs;
  });
}

function wasOfferRecommendedRecently(customerId, offerId, lookbackHours = 48, nowTs = new Date().toISOString()) {
  const nowEpoch = parseEpoch(nowTs);
  if (nowEpoch === null) return false;
  const thresholdMs = lookbackHours * 60 * 60 * 1000;
  const history = getRecommendationHistory(customerId);

  return history.some((entry) => {
    if (entry.offer_id !== offerId) return false;
    const entryEpoch = parseEpoch(entry.timestamp || entry.date);
    if (entryEpoch === null) return false;
    return nowEpoch - entryEpoch <= thresholdMs;
  });
}

function getRecommendationDiversityStats(customerId, lookbackDays = 7, nowTs = new Date().toISOString()) {
  const nowEpoch = parseEpoch(nowTs);
  const history = getRecommendationHistory(customerId);
  if (nowEpoch === null || !history.length) {
    return {
      recentCount: 0,
      merchantCounts: {},
      categoryCounts: {},
    };
  }

  const thresholdMs = lookbackDays * 24 * 60 * 60 * 1000;
  const recent = history.filter((entry) => {
    const ts = parseEpoch(entry.timestamp || entry.date);
    if (ts === null) return false;
    return nowEpoch - ts <= thresholdMs;
  });

  const merchantCounts = {};
  const categoryCounts = {};

  recent.forEach((entry) => {
    if (entry.merchant_id) {
      merchantCounts[entry.merchant_id] = (merchantCounts[entry.merchant_id] || 0) + 1;
    }
    if (entry.category) {
      categoryCounts[entry.category] = (categoryCounts[entry.category] || 0) + 1;
    }
  });

  return {
    recentCount: recent.length,
    merchantCounts,
    categoryCounts,
  };
}

function trackRecommendationEvent(customerId, merchant, offer, meta = {}) {
  const store = loadUserHistoryStore();
  if (!store.recommendations[customerId]) {
    store.recommendations[customerId] = [];
  }

  store.recommendations[customerId].push({
    merchant_id: merchant.merchant_id,
    merchant_name: merchant.name,
    category: merchant.category,
    city: meta.city || merchant.city,
    locality: meta.locality || merchant.locality,
    offer_id: offer.id,
    offer_title: offer.title,
    discount_pct: offer.discount_pct || 0,
    timestamp: meta.timestamp || new Date().toISOString(),
    source: meta.source || 'recommendation',
  });

  if (store.recommendations[customerId].length > 500) {
    store.recommendations[customerId] = store.recommendations[customerId].slice(-500);
  }

  persistHistoryStore(store);
  userHistoryCache = store;
}

module.exports = {
  getMergedUserHistory,
  trackMerchantVisit,
  getRecommendationHistory,
  wasOfferRecommendedRecently,
  getRecommendationDiversityStats,
  trackRecommendationEvent,
};
