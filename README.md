# Magicpin AI Engagement System

A full-stack AI-powered merchant engagement and recommendation system built with Node.js + Express (backend) and HTML/CSS/JS (frontend).

## Project Structure

```
magicpin-ai-challenge/
├── backend/
│   ├── server.js                   # Express entry point
│   ├── package.json
│   ├── data/
│   │   ├── customers.json          # 10 customer profiles with geolocation
│   │   ├── merchants.json          # 10 merchant profiles with offers
│   │   ├── triggers.json           # 15 triggers (external + internal)
│   │   └── user_history.json       # Tracked recommendation/visit interactions
│   └── services/
│       ├── scoringEngine.js        # Weighted score + time-aware ranking
│       ├── triggerEngine.js        # Trigger lookup + intent analysis
│       ├── userHistoryService.js   # User history persistence + merge
│       └── recommendationEngine.js # Orchestrates full recommendation flow
└── frontend/
    ├── index.html                  # Semantic HTML5 UI
    ├── style.css                   # Dark glassmorphism design
    └── app.js                      # API calls + result rendering
```

## AI Scoring Formula

```
score = distance + discount + recency + success_rate + category_preference + engagement_probability + relevance + engagement - diversity_penalty
```

All components are **normalized to [0,1]** before weighting:
- **Distance Weight (0.20)**: Haversine distance normalized against `MAX_RELEVANT_DISTANCE_KM = 20km`
- **Discount Weight (0.15)**: `offer.discount_pct / 100`
- **Recency Weight (0.10)**: boosts merchants visited more recently by the user
- **Past Success Rate Weight (0.20)**: merchant CTR, rating, and review confidence
- **Category Preference Weight (0.20)**: explicit customer preference + time-context fit
- **Engagement Probability Weight (0.15)**: user-specific propensity from distance, category fit, revisit affinity, and discount sensitivity
- **Relevance Weight (0.12)**: optimized blend of distance, category fit, and recency
- **Engagement Weight (0.08)**: optimized blend of predicted engagement + merchant success quality
- **Diversity Penalty (up to 0.12)**: reduces repetitive merchants/categories

Trigger-aligned merchants receive an **urgency boost** up to `+0.10` (urgency/5 × 0.1).

Time-aware behavior:
- **Morning (5AM-11AM)**: boosts breakfast/cafe-like restaurant offers
- **Evening (5PM-11PM)**: boosts restaurant offers

Recommendation intelligence features:
- **Offer cooldown**: same offer is not repeated within **48 hours**
- **Diversity-aware ranking**: penalizes recently repeated merchant/category combinations
- **Dynamic trigger types**:
  - `inactivity`
  - `location_change`
  - `time_based`
- **Explainability**: each response includes an `explanation` object with top reasons and score gap vs next-best option

## Running the System

### 1. Start the backend

```bash
cd backend
npm install
npm start
```

Server runs on **http://localhost:3001**

### 1.1 Run recommendation simulation

```bash
cd backend
npm run simulate
```

This runs multiple users across morning/evening/event scenarios and prints the selected recommendation, trigger type, relevance score, and engagement score.

### 2. Open the frontend

Open `frontend/index.html` in your browser (double-click or use Live Server).

## API Endpoints

| Method | Route | Description |
|--------|-------|-------------|
| GET | `/` | Health check |
| GET | `/api/customers` | List all customers |
| GET | `/api/merchants` | List all merchants |
| GET | `/api/triggers` | List all triggers |
| POST | `/api/get-recommendation` | Get recommendation `{ customer_id }` |
| GET | `/api/get-recommendation?customer_id=c_001` | Same via query param |

## Sample Response

```json
{
  "success": true,
  "customer": { "id": "c_001", "name": "Priya", "city": "Delhi" },
  "recommended_merchant": {
    "name": "Dr. Meera's Dental Clinic",
    "category": "dentists",
    "distance_km": 0.15
  },
  "offer": { "title": "Free Consultation", "discount_pct": 100 },
  "score": 0.4777,
  "score_breakdown": {
    "discount_score": 0.4,
    "distance_penalty": -0.298,
    "preference_score": 0.295,
    "trigger_boost": 0.08
  },
  "trigger": { "kind": "regulation_change", "urgency": 4 },
  "rationale": "...",
  "all_candidates": [...],
  "decision_logs": [...]
}
```

## Customer IDs

| ID | Name | City |
|----|------|------|
| c_001 | Priya | Delhi |
| c_002 | Rohit | Mumbai |
| c_003 | Sneha | Hyderabad |
| c_004 | Kavya | Hyderabad |
| c_005 | Amit | Delhi |
| c_006 | Naveen | Bangalore |
| c_007 | Arjun | Bangalore |
| c_008 | Rashmi | Bangalore |
| c_009 | Sumitra | Chennai |
| c_010 | Mr. Sharma | Jaipur |
