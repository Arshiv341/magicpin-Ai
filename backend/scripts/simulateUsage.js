const { getRecommendation, loadCustomers } = require('../services/recommendationEngine');
const { trackMerchantVisit, trackRecommendationEvent } = require('../services/userHistoryService');

function pick(arr, n) {
  return arr.slice(0, n);
}

function printHeader(title) {
  console.log(`\n${'='.repeat(90)}`);
  console.log(title);
  console.log('='.repeat(90));
}

function printScenarioResult(userId, label, result) {
  if (!result.success) {
    console.log(`[${label}] ${userId} -> ERROR: ${result.error}`);
    return;
  }

  const explanation = result.explanation || {};
  console.log(
    `[${label}] ${userId} -> ${result.recommended_merchant.name} | ${result.offer.title} | ` +
      `score=${result.score} relevance=${result.score_breakdown.relevance_score} engagement=${result.score_breakdown.engagement_score} trigger=${result.trigger?.kind || 'none'}`
  );
  if (explanation.top_reasons?.length) {
    console.log(`  why: ${explanation.top_reasons.join(' | ')}`);
  }
}

function seedTriggerEvents(customers) {
  const now = new Date();

  // Inactivity trigger seeding: make one user inactive for 21 days.
  const inactiveUser = customers[0];
  const inactiveDate = new Date(now.getTime() - 21 * 24 * 60 * 60 * 1000).toISOString();
  trackMerchantVisit(inactiveUser.customer_id, inactiveUser.merchant_id, {
    service: 'past_visit_seed',
    source: 'simulation_seed',
    date: inactiveDate.slice(0, 10),
  });

  // Location-change trigger seeding: latest recommendation from a different city/locality.
  const movedUser = customers[1];
  trackRecommendationEvent(
    movedUser.customer_id,
    {
      merchant_id: movedUser.merchant_id,
      name: 'Legacy Merchant',
      category: 'restaurants',
      city: 'Pune',
      locality: 'Baner',
    },
    { id: 'sim_offer_location_seed', title: 'Legacy Offer', discount_pct: 10 },
    {
      source: 'simulation_seed',
      timestamp: now.toISOString(),
      city: 'Pune',
      locality: 'Baner',
    }
  );
}

function run() {
  const customers = loadCustomers();
  const selectedUsers = pick(customers, 6);

  seedTriggerEvents(selectedUsers);

  printHeader('Simulation 1: Morning Run (time-based trigger + relevance bias)');
  selectedUsers.forEach((c) => {
    const result = getRecommendation(c.customer_id, {
      referenceDate: '2026-05-02T08:30:00',
    });
    printScenarioResult(c.customer_id, 'morning', result);
  });

  printHeader('Simulation 2: Evening Run (engagement + dining context)');
  selectedUsers.forEach((c) => {
    const result = getRecommendation(c.customer_id, {
      referenceDate: '2026-05-02T19:30:00',
    });
    printScenarioResult(c.customer_id, 'evening', result);
  });

  printHeader('Simulation 3: Cooldown Check (same user repeat request)');
  const repeatUser = selectedUsers[2];
  const first = getRecommendation(repeatUser.customer_id, {
    referenceDate: '2026-05-02T20:10:00',
  });
  const second = getRecommendation(repeatUser.customer_id, {
    referenceDate: '2026-05-02T20:20:00',
  });
  printScenarioResult(repeatUser.customer_id, 'first-call', first);
  printScenarioResult(repeatUser.customer_id, 'second-call', second);
  if (first.success && second.success) {
    console.log(
      `  cooldown_effect: first_offer=${first.offer.id}, second_offer=${second.offer.id}, repeated=${
        first.offer.id === second.offer.id ? 'yes' : 'no'
      }`
    );
  }
}

run();
