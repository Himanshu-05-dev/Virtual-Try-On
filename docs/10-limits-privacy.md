# 10 — Limits, Privacy, Deletion, Safety

> Read `PROJECT.md` first. Phase 9 (but the basics apply from Phase 0).
> Depends on `02-auth.md` and `03-database.md`.

## Goal
Control cost and abuse, protect user data, and make deletion and consent real.
Body measurements and avatar data are personal data. Treat them carefully from
day one.

## 1. Limits

### Per-user limits (config via env, enforced in the API before enqueueing)
| Limit | Default | Notes |
|-------|---------|-------|
| Try-on provider calls per day | `DAILY_TRYON_LIMIT=10` | Cached steps do not count |
| Clothing items per outfit | `MAX_CLOTHING_ITEMS_PER_OUTFIT=4` | Quality drops on long chains |
| Link parses per hour | e.g. 30 | Protects the fetcher |
| Avatars per user | 3 | |
| Guest try-ons | 2–3 total | Lower limits for guests |

Implementation:
- Count from `usage_logs` (action + time window), or use Redis counters with TTL
  for speed.
- Return clear errors (`429` with a friendly message and when the limit resets).
- Show remaining quota in the UI.

### Global protections
- API rate limiting per IP and per user (e.g. `express-rate-limit` with Redis store).
- Body size limits and strict input validation (zod) on every route.
- Max image upload size and allowed types.
- A global **kill switch** env flag (`TRYON_ENABLED=false`) to stop all provider
  calls instantly if costs or abuse spike.
- Provider dashboards: set a **monthly spending cap** for any paid provider.
- Basic abuse handling: block repeated failures, temporary bans by user or IP.

## 2. Consent
- On first login, require acceptance of Terms and Privacy Policy before any
  data is stored. Save `profiles.consent_accepted_at` and the policy version.
- Re-ask when the policy version changes.
- Explain in plain language what is stored: avatar choices, measurements,
  product links and images, generated images.
- Photo mode (future) needs a **separate, explicit consent** with its own text.
- If the user is under 18, handle accordingly (age gate or parental consent as
  required by applicable law). Get legal advice before launch.

## 3. Data minimization and retention
- Store only what is needed. Measurements are optional.
- Private storage buckets only for user-linked images. Signed URLs with short expiry.
- **Retention defaults** (configurable):
  - Generated try-on images: auto-delete after 30 days unless the user saves them
  - Orphaned product images with no outfit: delete after 30 days
  - `usage_logs`: keep 90 days for limits/analytics, then aggregate or delete
- A scheduled cleanup job (BullMQ repeatable job) enforces retention.
- Never log raw measurements, tokens or signed URLs. Redact in logs.

## 4. Deletion ("Delete my data")
- A button in settings: **Delete my account and all data**.
- Delete flow (run as a job, show progress and confirmation):
  1. Delete rows from `tryon_results`, `outfits`, `products`, `avatars`,
     `usage_logs`, `profiles`.
  2. Delete all storage objects under `{user_id}/` in the `products` and `results` buckets.
  3. Delete the auth user.
  4. Purge related Redis cache keys and pending jobs.
- Also offer **partial deletion**: delete one avatar, one outfit, or all generated images.
- DB cascades must make step 1 mostly automatic (see `03-database.md`).
- Test the full deletion flow, including storage and queued jobs.
- Be honest about third parties: if images went to a third-party provider,
  state that in the privacy policy, and prefer providers with no-retention or
  zero-training terms once on paid providers.

## 5. Third-party data handling
- `huggingface` public Space (dev only): never use real users' images.
- Paid providers: review their data retention and training terms before sending
  user data. Record the findings next to the provider in `05-tryon-provider.md`.
- LLM calls (category detection, size parsing): send the minimum needed, no
  personal identifiers.

## 6. Security checklist
- [ ] RLS on all user tables, tested cross-user
- [ ] Service role key only on the server
- [ ] SSRF protections on link fetching (see `07-product-links.md`)
- [ ] Signed URLs, private buckets
- [ ] Input validation and rate limits on every endpoint
- [ ] Secrets only in env, rotated if leaked
- [ ] Dependency audit (`npm audit`) in CI
- [ ] Error messages do not leak internals
- [ ] CORS limited to the known client origin
- [ ] Logs free of sensitive data

## 7. Legal pages (needed before sharing with real users)
- Privacy Policy and Terms of Service (plain language).
- Mention India's **DPDP Act 2023** and, if you serve EU users, **GDPR**.
- Content/IP note: users supply product links and images they do not own.
  Add a clause and a takedown/contact email. Do not republish third-party
  images publicly.
- Get a lawyer's review before commercial launch. This doc is not legal advice.

## 8. Tests
- Limit enforcement: Nth+1 call is rejected, cached steps do not count.
- Deletion removes DB rows, storage objects and queued jobs.
- Retention job deletes expired results only.
- Kill switch blocks new renders.
- Logs contain no measurements or tokens (spot-check serializers).

## Definition of done
- [ ] Per-user and global limits enforced, with clear UI messages
- [ ] Consent captured and versioned
- [ ] Delete-my-data works end to end, including storage and jobs
- [ ] Retention cleanup job running
- [ ] Kill switch and provider spending caps in place
- [ ] Privacy Policy and Terms drafted
