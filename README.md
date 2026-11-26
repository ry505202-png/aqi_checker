# SaafHawa — Winter Smog & Urban Air Pollution Assistant

A zero-dependency GenAI-powered assistant that helps families and communities navigate severe winter smog with tailored low-emission routines, indoor air quality fixes, verified impact explanations, and an automatic rule-based fallback.

---

## 1. Chosen Vertical & Problem Solved

**Vertical:** Urban environmental resilience & household/community air-quality decision support (tailored for Indian winter smog seasons).

During winter thermal inversions, cities across North India and other urban corridors regularly experience **Poor to Severe** AQI (`201–500+`). Families with children or elderly relatives, daily commuters, schools, and housing societies often receive generic alerts (*"stay indoors"*) without practical, budget-aware guidance tailored to their actual commute, cooking fuel, ventilation, or purifier access—or any clear explanation of what difference each action makes.

**SaafHawa** turns a quick 3-step household/community profile into ranked, feasible actions across three categories (**Daily Routine**, **Indoor Air Quality**, and **Sustainable Alternatives**), paired with conservative impact ranges and an optional grounded GenAI assistant.

---

## 2. Approach & Decision Logic

The core engine (`src/logic/`) is pure, deterministic, and runs **before** any LLM call:

1. **CPCB Classification (`src/logic/aqiBands.js`) & Pollutant Conversion (`src/logic/cpcbAqi.js`)** — Maps numeric AQI (`0–999`) to India's 6 CPCB NAQI categories (`GOOD`, `SATISFACTORY`, `MODERATE`, `POOR`, `VERY_POOR`, `SEVERE`, flagging `> 500` as `exceedsScaleMax: true`). When using **City AQI Lookup**, raw `PM2.5` and `PM10` (µg/m³) concentrations from Open-Meteo are converted into Indian CPCB sub-indices via official CPCB breakpoint tables with linear interpolation, taking the higher of the two sub-indices as the final AQI.
2. **Validation & Conflict Detection (`src/logic/validator.js`)** — Validates AQI and enums, defaults omitted optional fields safely with warnings, strips control characters, and flags high-risk combinations (e.g., `hasPurifier` + `open_windows` during Poor+ AQI, `walk_cycle` + `hasRespiratoryIssue` at AQI `>= 301`, or `biomass_solid` + `limited_windows`).
3. **Eligibility Gating & Ranking (`src/logic/recommend.js`)** — Filters actions from `src/data/actions.js` by minimum AQI band, user budget tier (`zero_cost` ≤ `low` ≤ `moderate`), and hardware/lifestyle gates (e.g., never recommending AC recirculation without an AC, or metro swaps for `wfh`), then scores by severity band, household vulnerabilities, persona, lifestyle fit, and effort.

### Decision Logic Matrix (AQI Band + Household + Lifestyle → Actions)

| CPCB AQI Band | Household / Persona Priority | Lifestyle & Home Context | Top Ranked Actions Across Categories |
| :--- | :--- | :--- | :--- |
| **Good (`0–50`) / Satisfactory (`51–100`)** | General household, society, school | LPG/PNG/biomass cooking; car/2-wheeler commute | **Routine:** Normal outdoor schedule.<br>**Indoor:** Cover cooking pots & run exhaust; stop incense/mosquito coils.<br>**Sustainable:** Chain errands; pressure-cook staples; stop leaf/trash burning. |
| **Moderate (`101–200`)** | Children, elderly, respiratory sensitivity | Road-facing or cross-ventilated home; car/2-wheeler | **Routine:** Shift outdoor walks/play to `1:00–4:00 PM`.<br>**Indoor:** Seal windows during morning/night peaks, air out `1:00–4:00 PM`; wet-mop instead of dry sweeping.<br>**Sustainable:** Swap solo commute to metro/bus; form office/school carpools. |
| **Poor (`201–300`)** | Kids/school, elderly, asthma/COPD | Two-wheeler/walk commute; AC or owned purifier; zero/low budget | **Routine:** Move vigorous exercise & school PT indoors; fit-tested N95/FFP2 outdoors; saline rinse post-exposure.<br>**Indoor:** Seal door/window gaps with cloth/tape (`₹0`); run owned HEPA or split AC on recirculate.<br>**Sustainable:** Transit/carpool swaps; fuel-efficient cooking. |
| **Very Poor (`301–400`)** | High-risk households, schools, societies | No purifier + moderate budget; outdoor staff; solo commute | **Routine:** Stagger commute or WFH; rotate outdoor guard/staff duties with N95 masks.<br>**Indoor:** Set up a true-HEPA purifier (or MERV-13 DIY filter) in sleeping rooms.<br>**Sustainable:** Shift solid-fuel/gas simmering toward electric induction where affordable. |
| **Severe (`401–500+`)** | All households & vulnerable groups | Any home/commute setup | All highest-urgency indoor containment, exertion-avoidance, filtration, and community zero-burning actions prioritized; severe symptoms escalate immediately to medical care. |

### City AQI Lookup (`GET /api/aqi?city=...`)

- **Browser-Isolated Server Proxy (`src/server/aqiService.js`)**: The browser calls only `GET /api/aqi?city=...` on our server (no direct third-party requests from client JS). The server validates and sanitizes the city name (letters, spaces, hyphens, apostrophes; `2–60` chars), calls Open-Meteo's geocoding API (`geocoding-api.open-meteo.com`) and air-quality API (`air-quality-api.open-meteo.com`, `current=pm2_5,pm10`), computes Indian CPCB AQI via `calculateCpcbAqi()`, and returns `{ city, region, country, latitude, longitude, aqi, band, pm25, pm10, dominantPollutant, source: "Open-Meteo (modeled data)", fetchedAt }`.
- **Multiple Matches & Manual Fallback**: When multiple cities match, the UI presents an accessible keyboard-navigable radio group (e.g., `"Jaipur, Rajasthan, India"`). Users can edit the auto-filled AQI at any time (flagged `"Manually adjusted"`), and manual AQI entry always remains available if the upstream lookup fails.
- **Caching & Reliability**: Enforces a `5000 ms` timeout, at most `1` retry on transient failures, and a `15`-minute in-memory cache (`AQI_CACHE_TTL_MINUTES` in `.env.example`).

---

## 3. GenAI Layer & Rule-Based Fallback

The server-side GenAI proxy (`src/server/llmClient.js`) enhances readability without ever controlling core logic or numbers:

- **How the GenAI layer works:**
  - Reads `LLM_API_KEY`, `LLM_MODEL` (default `gemini-2.5-flash`), and optional `LLM_BASE_URL` strictly from server environment variables (`x-goog-api-key` header; never exposed to the browser).
  - **`POST /api/plan`**: Runs `recommend()` first, then sends only the structured engine output and sanitized user metadata inside `<USER_DATA>` / `<ENGINE_OUTPUT>` delimiters using a fixed `PLAN_SYSTEM_PROMPT`.
  - **`POST /api/ask`**: Answers follow-up questions grounded in the user's context and a pre-cached compact copy of the action catalog (`<USER_CONTEXT>` + `<ACTION_CATALOG>`) using `ASK_SYSTEM_PROMPT`.
  - **Strict Output Validation**: Parses strict JSON (`validatePlanLlmOutput`, `validateAskLlmOutput`), strips unknown action IDs, rejects unauthorized medical-prescription claims, and rejects invented percentages or quantitative pollutant claims not present in the grounded catalog/context.
  - **Bounded Resilience**: Enforces an `8000 ms` overall timeout deadline and at most `1` retry (`MAX_LLM_RETRIES = 1`) for transient `429`/`5xx`/network errors (never retrying `401`/`403` or timeouts).

- **How the rule-based fallback works:**
  - If `LLM_API_KEY` is unset, or if the upstream call times out, errors, or fails validation, `llmClient.js` automatically falls back to `buildRuleBasedPlanNarrative()` and `buildRuleBasedAskAnswer()` (keyword-matched against the ranked recommendations and catalog).
  - The API returns `ai: { mode: "rule_based_fallback", usedFallback: true, fallbackReason: "..." }` so the UI displays a clear notice while keeping all verified actions and impact figures intact.

---

## 4. Impact Figures & Their Limits

- **Fixed Conservative Lookup Catalog (`src/data/actions.js`):** Every action carries a curated `impact` object with `effectType`, `conservativeRange` (e.g., `"20–35% lower peak PM2.5 inhalation"`, `"70–85% reduction in inhaled PM2.5 when properly sealed"`, `"Avoids ~15–25 g direct PM2.5 per kg of dry leaves/waste not burned"`), `why`, and `confidenceNote`.
- **Zero LLM-Invented Numbers:** The UI renders `action.impact` directly from the deterministic engine response, and the LLM validator blocks invented quantitative claims in generated summaries/answers.
- **Limits:** Ranges are indicative conservative estimates drawn from urban air-quality and indoor-exposure guidance—actual reductions depend on room sealing, filter CADR, mask facial fit, commute distance, and local meteorology.

---

## 5. Architecture & Folder Structure

Zero third-party runtime dependencies—built with Node.js built-ins (`http`, `fs/promises`, `path`, `crypto`, `node:test`) and vanilla ES modules.

```text
.
├── .env.example                 # Documents PORT, LLM_API_KEY, LLM_MODEL
├── .gitignore                   # Ignores .env, node_modules/, logs, OS files
├── .prettierrc.json             # Lightweight Prettier formatting config
├── eslint.config.mjs            # Lightweight ESLint flat config
├── package.json                 # Zero-dependency scripts: start, test, lint
├── server.js                    # HTTP server entry point
├── src/
│   ├── config/
│   │   └── appConfig.js         # Centralized defaults, limits, safety notices, env reader
│   ├── data/
│   │   └── actions.js           # Curated 20-action catalog + O(1) lookup + impact table
│   ├── server/
│   │   ├── app.js               # HTTP server factory (DI for tests)
│   │   ├── aqiService.js        # Open-Meteo geocoding + PM2.5/PM10 proxy & 15-min cache
│   │   ├── router.js            # Static asset cache (ETag/304) & /api/* routing
│   │   ├── security.js          # CSP/headers, CORS, rate limiter, body cap, symptom check
│   │   ├── requestValidator.js  # Strict request schemas for /api/plan & /api/ask
│   │   └── llmClient.js         # Server-side LLM proxy, injection guards & fallback
│   ├── logic/
│   │   ├── aqiBands.js          # India CPCB AQI constants & getBand(aqi)
│   │   ├── cpcbAqi.js           # Official CPCB PM2.5/PM10 linear-interpolation converter
│   │   ├── validator.js         # Context validation, sanitization & conflict rules
│   │   └── recommend.js         # Eligibility gates & deterministic ranking engine
│   └── ui/
│       ├── index.html           # Accessible semantic 3-step UI & Q&A panel
│       ├── styles.css           # Mobile-first CSS variables, WCAG AA contrast, reduced motion
│       ├── i18n.js              # English ('en') & Hindi ('hi') UI strings
│       ├── render.js            # XSS-safe DOM builders (textContent only)
│       └── app.js               # Cached DOM refs, debounced validation, API client
└── tests/
    ├── init.test.js             # Repository structure check
    ├── aqiBands.test.js         # CPCB boundary & invalid AQI tests
    ├── actions.test.js          # Catalog schema & O(1) lookup tests
    ├── recommend.test.js        # Persona ranking, conflicts, sanitization & impact checks
    ├── llmClient.test.js        # Prompt-injection, retries, timeout & fallback tests
    ├── server.test.js           # API handlers, security headers, CORS, rate limit & ETag tests
    └── ui.test.js               # Static serving, XSS safety, accessibility & i18n tests
```

---

## 6. Setup, Run & Test Instructions

**Prerequisites:** Node.js `v20+` (tested on `v24.19.0`). No `npm install` step is needed.

### Run Without an API Key (Rule-Based Fallback Mode)
```bash
npm start
```
Open `http://localhost:3000`. All CPCB classifications, action rankings, impact cards, symptom escalations, and follow-up Q&A work out of the box using the deterministic fallback.

### Run With a Gemini API Key (Optional GenAI Mode)
1. Copy `.env.example` to `.env` and set `LLM_API_KEY`:
   ```bash
   cp .env.example .env
   ```
2. Start Node loading `.env`:
   ```bash
   node --env-file=.env server.js
   ```
   *(Or export `LLM_API_KEY` in your shell before running `npm start`.)*

### Run Tests & Syntax Checks
```bash
npm test
npm run lint
```

---

## 7. Accessibility Features

- **Semantic Structure:** `<header>`, `<main>`, `<footer>`, `<nav>`, `<fieldset>`/`<legend>`, and explicit `<label for="...">` on every control.
- **Keyboard & Skip Navigation:** Skip-to-main link, full keyboard step navigation, and `3px` high-contrast `:focus-visible` outlines.
- **Screen Reader Support:** `aria-live="polite"` and `aria-busy` on plan/Q&A regions, `role="status"` loading messages, `role="alert"` validation & medical escalation banners, and `aria-describedby` hints/errors.
- **Never Colour Alone:** Every CPCB AQI banner pairs a distinct WCAG AA/AAA-verified colour palette with an inline SVG icon and explicit category + AQI text.
- **Inclusive Ergonomics:** Mobile-first layout, `44px` minimum touch targets, `@media (prefers-reduced-motion: reduce)`, plain-language copy, and an **English / Hindi (`EN / हिं`)** toggle.

---

## 8. Security Measures

- **Hardened Headers:** `Content-Security-Policy` (`default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'self'; object-src 'none'; frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `Permissions-Policy`.
- **Restricted CORS:** Never uses wildcard `*`; permits same-host or explicitly configured `ALLOWED_ORIGIN` entries only.
- **Abuse & Payload Guards:** `16 KB` request body byte cap (`413`), `application/json` enforcement (`415`), prototype-pollution key rejection (`__proto__`, `constructor`, `prototype`), per-IP in-memory rate limiting (`30 req/min`, `429`), and static path-traversal blocking (`403`).
- **XSS & Prompt-Injection Defense:** Client DOM updates use `textContent` and `createElement` exclusively (zero `innerHTML`). Untrusted text is sanitized for control characters, delimiter-escaped, and isolated inside `<USER_DATA>` blocks under fixed system prompts with strict JSON schema verification.
- **Privacy & Secret Hygiene:** Zero logging of user locations, questions, or API keys; `.env` is excluded via `.gitignore`.

---

## 9. Assumptions & Safety

- **User-Entered or Modeled City AQI:** Users can enter AQI manually or auto-fill via Open-Meteo (`GET /api/aqi`). Open-Meteo provides modeled global air-quality estimates that may differ from the nearest ground monitoring station.
- **PM2.5 & PM10 Basis Only:** When fetched from Open-Meteo, CPCB AQI is derived solely from `PM2.5` and `PM10` concentrations (using the higher sub-index) rather than all 8 CPCB pollutants (`NO2`, `SO2`, `CO`, `O3`, `NH3`, `Pb`).
- **India CPCB Scale:** Thresholds follow India's CPCB NAQI categories; values `501–999` remain in `Severe` with an explicit scale-exceeded indicator.
- **Indicative Estimates Only:** Exposure and emissions ranges are educational approximations, not clinical or sensor-measured guarantees.
- **Not Medical Advice:** Persistent *"not medical advice"* disclaimers appear in the UI and API responses. Severe symptom flags or keywords (e.g., chest pain, severe breathlessness, bluish lips, inhaler not helping) trigger an urgent **Consult a doctor / seek emergency care** alert.

---

## 10. Future Improvements

- **Optional Live AQI Lookup:** Add an opt-in server-side CPCB/Open-Meteo station lookup by city/PIN code with automatic fallback to manual entry.
- **Multi-Language Expansion:** Extend `src/ui/i18n.js` to Punjabi, Bengali, Marathi, and Urdu for wider regional reach.
- **PWA Offline Mode:** Add a service worker and manifest so families can check CPCB bands and offline actions during connectivity drops.
- **Community Action Sharing:** Export printable one-page advisories for schools and housing society notice boards.
