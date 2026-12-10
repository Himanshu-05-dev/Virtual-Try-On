# 11 — SaaS Roadmap

> Read `PROJECT.md` first. This is a **planning doc for later**. Do NOT build any of this
> during the prototype phases unless explicitly asked.

## Goal
Describe what changes when the personal project becomes a B2B SaaS, so today's
code is not a dead end.

## Business direction
- B2C extension for Amazon/Myntra is hard to monetize and depends on platforms
  that can block it. **B2B is the SaaS path**: sell to fashion/D2C brands and
  online stores.
- Value to a brand: fewer returns, higher conversion, better engagement.
- Customers: Shopify/WooCommerce D2C brands first, mid-size marketplaces later
  (API), large retailers (custom/white-label) much later.
- Possible niche edge: Indian wear (kurta, saree, lehenga), Indian body types
  and skin tones, local pricing and Razorpay/Shopify integration.
- Validate **before** building: talk to 10–15 brands, find 2–3 pilot customers.
  Ask "would you pay for this?", not "do you like it?".

## What changes technically

### 1. Multi-tenancy
- Add `tenant_id` (brand) alongside `user_id` on all data tables.
- New tables: `tenants`, `tenant_members` (roles), `api_keys`, `usage_events`.
- RLS and API checks must consider both tenant and end-user.
- End-shoppers become "end users of a tenant" (anonymous or identified by the
  brand's own customer id).

### 2. Product data comes from the brand
- Instead of scraping links, brands provide catalogs (Shopify integration,
  CSV, or API). This also removes most scraping and IP risk.
- Product records get `tenant_id`, SKU, variants, and official size charts.
- Official size charts make the sizing module far more accurate (`09-sizing.md`).

### 3. Delivery surfaces
- **Embeddable JS widget** (script tag) that opens the try-on in a modal on the
  brand's product page.
- **Shopify app** (app block / theme extension) for one-click install.
- **Public API** with API keys for custom integrations.
- Brand **dashboard**: catalog, usage, conversion/returns metrics, branding,
  settings, billing.

### 4. API keys and security
- Hashed API keys (show once), scopes, per-key rate limits, rotation.
- Domain allowlist for the widget (origin checks).
- Webhooks for job completion (signed payloads).
- Audit logs for admin actions.

### 5. Billing and metering
- Provider: Razorpay (India) and/or Stripe.
- Models: monthly plan + included try-ons + overage (usage-based).
- Meter **real provider calls and cached hits separately**. Know your cost per try-on.
- Track unit economics from day one: `cost per try-on` vs `revenue per try-on`.
  The `tryon_results` cost fields already support this.

### 6. Commercial-safe models (blocker)
- Open models like IDM-VTON are non-commercial. For paid use you need one of:
  1. A commercially licensed model or paid try-on API
  2. A permissively licensed model (verify every license yourself)
  3. A model you train or fine-tune (expensive, post-funding)
- The provider interface (`05-tryon-provider.md`) makes this a config-level
  switch. Record every license in the provider license log.

### 7. Scale and reliability
- GPU autoscaling (serverless GPU providers or your own workers).
- Dedicated worker pools per tenant tier, priority queues for paying plans.
- Shared cache across users where safe (same avatar asset + same product)
  without leaking any user-specific image.
- Monitoring: Sentry, metrics (Prometheus/Grafana or hosted), alerting on
  failure rate, latency, queue depth and cost.
- SLOs: e.g. p95 try-on time, success rate, uptime.

### 8. Compliance
- DPDP Act 2023 (India) and GDPR (EU users).
- Data Processing Agreements (DPA) with brands.
- Sub-processor list (hosting, model providers, LLM providers).
- Security practices toward SOC 2-style readiness once enterprise customers ask.
- Clear data retention per tenant and deletion on request.

## When to split the monolith (decision D1 revisited)
Stay a modular monolith until a real signal appears:

| Signal | Action |
|--------|--------|
| Self-hosting a model (Python/GPU) | Separate **inference service** (first natural split) |
| Link/catalog ingestion becomes heavy | Separate ingestion worker/service |
| Widget/public API traffic far above the dashboard | Scale API separately |
| Multiple teams working on separate modules | Consider service boundaries |

Expect **2–3 deployable units** (API, worker, inference service), not 15.

## Product extensions (not now)
- Photo mode (optional, explicit consent) for higher realism
- 3D customizer (Three.js) that renders a 2D snapshot for the try-on pipeline
- Rings, watches, bags, necklaces
- AI stylist chat ("what goes with this shirt?") using tool calling, and an
  agent layer (LangGraph) where reasoning actually adds value
- Analytics for brands: most-tried products, size demand, return reduction

## Suggested stages

| Stage | Goal | Exit criteria |
|-------|------|---------------|
| 0. Validation | Talk to brands, build the demo | 2–3 pilot brands interested |
| 1. Prototype (this repo, Phases 0–9) | Working personal app | Friends/testers use it, quality is acceptable |
| 2. Pilot | Shopify widget for 1–2 brands, free or discounted | Measured impact on conversion/returns |
| 3. Paid beta | Billing, dashboard, commercial-safe model | First paying customers, positive unit economics |
| 4. Scale | More categories, more integrations, hardening | Stable growth and low failure rate |

## Prototype habits that keep SaaS possible
- Provider abstraction (done in `05`)
- `user_id` on every table (done in `03`)
- Config in env, no hardcoding
- Cost and duration logged per try-on
- Modular monolith with clean module boundaries
- Privacy and deletion built early (`10`)

## Open questions to answer with real customers
- Which categories matter most to the first brands?
- Is avatar mode enough, or do shoppers/brands demand photo mode?
- What price per try-on or per month is acceptable?
- Which platforms first: Shopify, WooCommerce, custom?
- What return-rate reduction counts as a win?

## Definition of done (for this planning doc)
- [ ] Reviewed after the prototype phases, with real feedback added
- [ ] Decisions on pricing, first customer segment and model licensing recorded
