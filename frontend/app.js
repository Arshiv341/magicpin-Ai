/**
 * app.js — Magicpin AI Engagement System Frontend
 * Handles UI interactions, API calls, and result rendering.
 */

const API_BASE = 'http://localhost:3001/api';

// ── Category emoji map ────────────────────────────────────
const CATEGORY_EMOJI = {
  dentists:    '🦷',
  salons:      '✂️',
  restaurants: '🍽️',
  gyms:        '💪',
  pharmacies:  '💊',
};

// ── Trigger kind labels ────────────────────────────────────
const TRIGGER_LABELS = {
  research_digest:    '📚 Research Digest',
  regulation_change:  '⚖️ Regulation Change',
  recall_due:         '📅 Recall Due',
  perf_dip:           '📉 Performance Dip',
  renewal_due:        '🔄 Renewal Due',
  festival_upcoming:  '🎉 Festival Upcoming',
  ipl_match_today:    '🏏 IPL Match Today',
  perf_spike:         '📈 Performance Spike',
  supply_alert:       '🚨 Supply Alert',
  winback_eligible:   '🔁 Winback Eligible',
  milestone_reached:  '🏆 Milestone Reached',
  competitor_opened:  '⚔️ Competitor Opened',
  seasonal_perf_dip:  '🌦 Seasonal Dip',
  gbp_unverified:     '📍 GBP Unverified',
  customer_lapsed_hard: '😔 Customer Lapsed',
};

// ── DOM references ────────────────────────────────────────
const input        = document.getElementById('customer-id-input');
const recommendBtn = document.getElementById('recommend-btn');
const btnSpinner   = document.getElementById('btn-spinner');
const btnText      = recommendBtn.querySelector('.btn-text');
const btnIcon      = recommendBtn.querySelector('.btn-icon');
const errorBanner  = document.getElementById('error-banner');
const errorMsg     = document.getElementById('error-msg');
const resultArea   = document.getElementById('result-area');
const logToggle    = document.getElementById('log-toggle');
const logBody      = document.getElementById('log-body');
const logIcon      = document.getElementById('log-icon');
const logPre       = document.getElementById('log-pre');

// ── Quick select chips ────────────────────────────────────
document.getElementById('qs-chips').addEventListener('click', (e) => {
  const chip = e.target.closest('.qs-chip');
  if (!chip) return;

  // Update all chips' active state
  document.querySelectorAll('.qs-chip').forEach((c) => c.classList.remove('active'));
  chip.classList.add('active');

  input.value = chip.dataset.id;
  input.focus();
});

// ── Input: clear chip active state when user types ────────
input.addEventListener('input', () => {
  document.querySelectorAll('.qs-chip').forEach((c) => c.classList.remove('active'));
});

// ── Enter key support ─────────────────────────────────────
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') fetchRecommendation();
});

// ── Button click ──────────────────────────────────────────
recommendBtn.addEventListener('click', fetchRecommendation);

// ── Log toggle ────────────────────────────────────────────
logToggle.addEventListener('click', () => {
  const isOpen = logBody.classList.toggle('open');
  logIcon.classList.toggle('open', isOpen);
  logIcon.textContent = isOpen ? '▲' : '▼';
});

// ── Core fetch function ────────────────────────────────────
async function fetchRecommendation() {
  const customerId = input.value.trim();
  if (!customerId) {
    showError('Please enter a customer ID or select one from the quick-select chips.');
    return;
  }

  // UI: loading state
  setLoading(true);
  hideError();
  hideResults();

  try {
    const url = `${API_BASE}/get-recommendation?customer_id=${encodeURIComponent(customerId)}`;
    const response = await fetch(url);
    const data = await response.json();

    if (!data.success) {
      showError(data.error || 'Recommendation failed.');
      if (data.available_ids) {
        showError(
          `${data.error}. Available IDs: ${data.available_ids.join(', ')}`
        );
      }
      return;
    }

    renderResult(data);
  } catch (err) {
    showError(
      `Cannot connect to backend (http://localhost:3001). Make sure the server is running.\n${err.message}`
    );
  } finally {
    setLoading(false);
  }
}

// ── Render result ─────────────────────────────────────────
function renderResult(data) {
  const m  = data.recommended_merchant;
  const o  = data.offer;
  const bd = data.score_breakdown;
  const t  = data.trigger;
  const c  = data.customer;

  // Score chip
  document.getElementById('score-chip').textContent = `Score ${data.score.toFixed(4)}`;

  // Merchant avatar emoji
  document.getElementById('merchant-avatar').textContent =
    CATEGORY_EMOJI[m.category] || '🏪';

  // Merchant name
  document.getElementById('merchant-name').textContent = m.name;

  // Merchant meta
  const starStr = '★'.repeat(Math.floor(m.rating)) + (m.rating % 1 >= 0.5 ? '½' : '');
  document.getElementById('merchant-meta').innerHTML = `
    <span class="meta-item">📍 ${m.locality}, ${m.city}</span>
    <span class="meta-item">⭐ ${m.rating} (${m.reviews} reviews)</span>
    <span class="meta-item">🏷 ${m.category}</span>
  `;

  // Tags
  const tagsEl = document.getElementById('merchant-tags');
  tagsEl.innerHTML = '';
  if (m.verified) tagsEl.innerHTML += `<span class="tag tag-verified">✓ Verified GBP</span>`;
  tagsEl.innerHTML += `<span class="tag tag-category">${m.category}</span>`;
  tagsEl.innerHTML += `<span class="tag tag-sub">${m.subscription_status}</span>`;

  // Distance
  document.getElementById('merchant-dist').innerHTML = `
    <span class="dist-val">${m.distance_km}</span>km away
  `;

  // Offer strip
  document.getElementById('offer-title').textContent = o.title;
  document.getElementById('offer-discount').textContent =
    o.discount_pct > 0
      ? `${o.discount_pct}% discount applied`
      : 'Special offer — no discount required';

  // Score breakdown bars
  renderScoreBars(bd);

  // Formula display (use actual API field names)
  document.getElementById('f-disc').textContent = bd.discount_weight?.toFixed(4) ?? '—';
  document.getElementById('f-dist').textContent = bd.distance_weight?.toFixed(4) ?? '—';
  document.getElementById('f-pref').textContent = bd.category_preference_weight?.toFixed(4) ?? '—';

  // Trigger block
  const triggerBlock = document.getElementById('trigger-block');
  const trigContent  = document.getElementById('trig-content');
  if (t) {
    triggerBlock.hidden = false;
    const label = TRIGGER_LABELS[t.kind] || t.kind;
    trigContent.innerHTML = `
      <div class="trig-kind">${label}</div>
      <div>Urgency: ${'▮'.repeat(t.urgency)}${'▯'.repeat(5 - t.urgency)} ${t.urgency}/5</div>
      <div style="margin-top:6px;font-size:12px;font-family:var(--font-mono);color:var(--text-muted)">
        ${JSON.stringify(t.payload, null, 2).substring(0, 300)}
      </div>
    `;
  } else {
    triggerBlock.hidden = true;
  }

  // Rationale
  document.getElementById('rat-text').textContent = data.rationale;

  // Customer row
  document.getElementById('cr-detail').innerHTML = `
    <strong>${c.name}</strong> · ${c.city}, ${c.locality} ·
    State: <span style="color:var(--brand)">${c.state}</span> ·
    Lang: ${c.language_pref}
  `;

  // Alternatives
  renderAlternatives(data.all_candidates);

  // Decision logs
  if (data.decision_logs) {
    logPre.textContent = data.decision_logs.join('\n');
  }

  // Show results
  showResults();
}

function renderScoreBars(bd) {
  const barsEl = document.getElementById('sb-bars');
  barsEl.innerHTML = '';

  const bars = [
    {
      label: 'Distance (×0.15)',
      value: bd.distance_weight,
      maxAbs: 0.15,
      fillClass: 'sb-bar-fill-dist',
    },
    {
      label: 'Discount (×0.10)',
      value: bd.discount_weight,
      maxAbs: 0.10,
      fillClass: 'sb-bar-fill-disc',
    },
    {
      label: 'Category Pref (×0.15)',
      value: bd.category_preference_weight,
      maxAbs: 0.15,
      fillClass: 'sb-bar-fill-pref',
    },
    {
      label: 'Success Rate (×0.15)',
      value: bd.success_rate_weight,
      maxAbs: 0.15,
      fillClass: 'sb-bar-fill-pref',
    },
    {
      label: 'Engagement Prob (×0.15)',
      value: bd.engagement_probability_weight,
      maxAbs: 0.15,
      fillClass: 'sb-bar-fill-disc',
    },
    {
      label: 'Recency (×0.10)',
      value: bd.recency_weight,
      maxAbs: 0.10,
      fillClass: 'sb-bar-fill-dist',
    },
    {
      label: 'Diversity Penalty (−)',
      value: bd.diversity_penalty,
      maxAbs: 0.12,
      fillClass: 'sb-bar-fill-dist',
      negative: true,
    },
  ];

  if (bd.trigger_boost !== undefined) {
    bars.push({
      label: 'Trigger Boost (+)',
      value: bd.trigger_boost,
      maxAbs: 0.10,
      fillClass: 'sb-bar-fill-disc',
    });
  }

  bars.forEach(({ label, value, maxAbs, fillClass, negative }) => {
    const absVal = Math.abs(value || 0);
    const pct = Math.min(100, (absVal / maxAbs) * 100);
    const sign = (value || 0) >= 0 ? '' : '−';

    barsEl.innerHTML += `
      <div class="sb-bar-row">
        <span class="sb-bar-label">${label}</span>
        <div class="sb-bar-track">
          <div class="sb-bar-fill ${fillClass}" style="width: ${pct}%"></div>
        </div>
        <span class="sb-bar-val">${sign}${absVal.toFixed(4)}</span>
      </div>
    `;
  });
}

function renderAlternatives(candidates) {
  const section = document.getElementById('alt-section');
  const grid    = document.getElementById('alt-grid');

  // Skip index 0 (the winner) and show up to 4 runners-up
  const alts = (candidates || []).slice(1, 5);
  if (!alts.length) { section.hidden = true; return; }

  section.hidden = false;
  grid.innerHTML = '';

  alts.forEach((c) => {
    grid.innerHTML += `
      <div class="alt-card">
        <div class="alt-merchant">${CATEGORY_EMOJI[c.category] || '🏪'} ${c.merchant}</div>
        <div class="alt-offer">${c.offer}</div>
        <div class="alt-score">${c.score.toFixed(4)}</div>
        <div class="alt-dist">${c.distance_km} km away</div>
      </div>
    `;
  });
}

// ── UI state helpers ──────────────────────────────────────
function setLoading(on) {
  recommendBtn.disabled = on;
  btnSpinner.hidden = !on;
  btnIcon.hidden    = on;
  btnText.textContent = on ? 'Analyzing...' : 'Get Recommendation';
}

function showError(msg) {
  errorMsg.textContent = msg;
  errorBanner.hidden = false;
}

function hideError() {
  errorBanner.hidden = true;
}

function showResults() {
  resultArea.hidden = false;
  // Collapse log by default
  logBody.classList.remove('open');
  logIcon.classList.remove('open');
  logIcon.textContent = '▼';

  // Smooth scroll to results
  setTimeout(() => {
    resultArea.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, 100);
}

function hideResults() {
  resultArea.hidden = true;
}
