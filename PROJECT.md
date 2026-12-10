# PROJECT.md — Virtual Try-On Platform

> This is the source of truth for the project. Read this file fully before
> doing any task. If a task conflicts with this file, stop and ask.
> Detailed plans live in `/docs`. See the "Docs index" at the bottom.

---

## 1. What we are building

A web app where a shopper:

1. Creates and customizes a character (avatar) that resembles their body
   (gender, height, weight, body type, skin tone, hair).
2. Pastes product links from any shopping site (Myntra, Amazon, Flipkart,
   Shopify stores, etc.).
3. Sees the avatar wearing those products (AI virtual try-on).
4. Gets a size suggestion based on their measurements.

Why an avatar and not a photo: new users do not trust a new site with their
body photos. Photo mode can be added later as an optional upgrade.

Long-term goal: turn this into a B2B SaaS (embeddable widget / API for fashion
brands). Right now it is a **personal project**, but it must be built so it
can become a SaaS without a rewrite.

---

## 2. Scope

### In scope for the prototype (MVP)
- Auth (login/signup) and per-user data
- Avatar customization using **pre-made 2D avatars** (male and female)
- Product link -> image + category extraction
- Outfit slots with cached, chained try-on
- Clothes: top, bottom, dress, outerwear
- Accessories: sunglasses, earrings, shoes
- Live progress while the queue runs
- Basic size recommendation
- Per-user usage limits

### Out of scope for now (do NOT build unless asked)
- Billing/payments, brand dashboard, API keys, teams, admin panel
- Shopify app / embeddable widget
- Real 3D avatars and 3D clothes (see decision D2)
- Rings and watches
- Mobile app

---

## 3. Key decisions (do not change without asking)

| ID | Decision | Reason |
|----|----------|--------|
| D1 | **Modular monolith**, not microservices | Solo developer. Split later only if needed. |
| D2 | **2D image-based** pipeline. Avatars are 2D images for now. | Marketplace products only have 2D photos, no 3D models. A 3D customizer may be added later and rendered to a 2D snapshot. |
| D3 | Clothes use **AI try-on**; accessories use **overlay on anchor points** | Clothing try-on models do not handle sunglasses, earrings or shoes. |
| D4 | Try-on provider hidden behind one interface in `services/tryon.ts` | Free -> paid -> commercial model switch must be a config change. |
| D5 | **Order of layers is fixed**, results are cached per step | Changing one item must not regenerate everything. |
| D6 | LangGraph/agents only for "understanding" tasks (link parsing, category detect, quality check). Not for the try-on pipeline. | The try-on chain is deterministic. Queue + plain code is cheaper and more reliable. Start with simple LLM calls, add LangGraph only when needed. |

---

## 4. Tech stack

| Part | Choice |
|------|--------|
| Frontend | React (Vite) + TypeScript + Tailwind |
| Backend | Node.js + Express + TypeScript |
| Queue | BullMQ + Redis (use Upstash Redis free tier if local Redis is heavy) |
| Database / Auth / Storage | Supabase (Postgres + Auth + Storage) |
| Try-on (dev) | `mock` provider, then Hugging Face Space via Gradio client |
| Try-on (later) | Replicate / fal.ai / a commercial try-on API |
| Face/ear landmarks | MediaPipe (only if landmarks are needed, avatars may use pre-marked anchors) |
| Background removal | rembg (or equivalent) for accessory images |
| Hosting | Frontend: Vercel. API + worker: Render or Railway |

### Dev machine constraints
The developer laptop has Intel Iris Xe graphics and 12 GB RAM. **No local GPU
inference.** All model inference runs in the cloud or a mock. Keep local
services light.

---

## 5. Architecture

```
client/ (React)
   |  REST + SSE
   v
server/ API process (Express)
   |  adds jobs
   v
Redis (BullMQ)
   |
   v
server/ Worker process  -->  services/tryon.ts  -->  provider (mock | huggingface | paid)
   |
   v
Supabase (Postgres, Storage)
```

- One repo, one codebase, **two processes**: `api` and `worker`.
- Slow work (try-on) only happens in the worker, never in an API request.

### Folder structure

```
repo/
├── PROJECT.md
├── docs/                  # detailed plans, one file per topic
├── client/                # React app
│   └── src/
│       ├── components/
│       ├── pages/
│       └── lib/
├── server/
│   └── src/
│       ├── modules/
│       │   ├── avatar/    # customization, measurements
│       │   ├── products/  # link parsing, category detection
│       │   ├── outfit/    # slots, chain building
│       │   ├── tryon/     # provider interface + cache
│       │   ├── sizing/    # size recommendation
│       │   └── users/     # auth glue, limits, deletion
│       ├── queue/         # BullMQ queues and workers
│       ├── api.ts         # entry for API process
│       └── worker.ts      # entry for worker process
└── packages/shared/       # shared types and validation (optional)
```

### Module rules
- Each module owns its logic and its DB tables.
- A module exposes a small public interface in its `index.ts`. Other modules
  import only from that `index.ts`, never from internal files.
- Business logic lives in modules, not in route handlers.

---

## 6. Core domain: outfit slots and the try-on chain

### Slots

```ts
type Slots = {
  top:    Item | null;   // shirt, t-shirt, kurta
  bottom: Item | null;   // jeans, trousers
  dress:  Item | null;   // dress, saree (replaces top + bottom)
  outer:  Item | null;   // jacket
  feet:   Item | null;   // shoes
  eyes:   Item | null;   // sunglasses
  ears:   Item | null;   // earrings
};
```

Rules:
- A new item replaces only its own slot. Other slots stay untouched.
- Adding a `dress` clears `top` and `bottom`. Adding `top` or `bottom` clears `dress`.
- If two links map to the same slot, the latest one wins.
- Max **3 clothing items** per outfit (`top`, `bottom`, `dress`, `outer`;
  accessories `feet`, `eyes`, `ears` are not counted).

### Chain order (fixed)

```
base avatar -> bottom -> top -> outer -> feet -> eyes -> ears
```
(If `dress` is set, replace `bottom -> top` with `dress`.)

- `bottom`, `top`, `dress`, `outer` use the **AI try-on provider**.
- `feet`, `eyes`, `ears` are **overlays** on anchor points (no AI call).
  If overlay quality is poor for shoes, a separate `ImageEditProvider`
  interface may be added later (do not extend `TryOnCategory`).

### Caching

Every step's output image is cached.

```
cacheKey(step) = sha256(
  avatarAssetKey + '|' + providerName + '|' +
  every (slot:productImageHash) applied up to and including this step
  [+ '|' + overlayVersion for overlay steps]
)
```

- Changing the top: reuse the cached "bottom applied" image, run 1 AI call.
- Changing the bottom: regenerate from the bottom step onward.
- Same avatar + same product again: no AI call, return the cached image.

### Queue behaviour
- One outfit request = one parent job with sequential steps.
- Return a `jobId` to the client immediately.
- Push progress to the client over SSE ("Applying jeans 1/2", "Applying shirt 2/2").
- Show each step's image as soon as it is ready.
- A failed step is retried on its own. Do not throw away completed steps.

---

## 7. Try-on provider interface

All try-on calls go through `server/src/modules/tryon/`.

```ts
type TryOnCategory = 'upper_body' | 'lower_body' | 'dress';

interface TryOnInput {
  personImageUrl: string;
  garmentImageUrl: string;
  category: TryOnCategory;
  garmentDescription?: string;
  seed?: number;
}

interface TryOnOutput {
  imageBuffer: Buffer;
  mimeType: string;
  durationMs: number;
  costUsd?: number;
  providerMeta?: Record<string, unknown>;
}

interface TryOnProvider {
  name: string;
  tryOn(input: TryOnInput): Promise<TryOnOutput>;
}
```

Providers (selected by env var `TRYON_PROVIDER`):

| Name | Use |
|------|-----|
| `mock` | Development. Returns a fixed image. No quota used. **Default.** |
| `huggingface` | Testing. Calls a public Gradio Space. Free but rate limited. |
| `replicate` / `fal` / other | Later, paid. |

**License warning:** IDM-VTON (and similar open models) are licensed
**CC BY-NC-SA 4.0 (non-commercial)**. They are allowed for the personal
project and demos only. Before charging money, switch to a commercially
licensed model or API. Always verify a model's license before using it in
anything commercial.

**Privacy warning:** Public Hugging Face Spaces are public infrastructure.
Only send dummy or own images during testing, never real users' images.

---

## 8. Auth, limits, privacy (required from day 1)

- Auth via Supabase Auth (Google sign-in first). Do not hand-roll password auth.
- Optional guest mode: 2-3 try-ons without login, then ask to sign up.
- Every table has `user_id`. (A `tenant_id` will be added in SaaS stage.)
- Enable Supabase Row Level Security. Users can only read/write their own rows.
- Daily try-on limit per user (configurable via env). Max 4 clothing items
  per outfit.
- "Delete my data" button must delete avatar, outfits and generated images.
- Signup shows a consent checkbox (terms + privacy). India's DPDP Act applies.
- Images go to **private** storage buckets. Use signed URLs.
- Log every try-on: provider, duration, cost, success/failure.

---

## 9. Data model (initial)

```
users              (managed by Supabase Auth)
profiles           user_id, consent_accepted_at, consent_policy_version, created_at
avatars            id, user_id, gender, height_cm, weight_kg, chest_cm, waist_cm,
                   hips_cm, body_type, skin_tone, hair_style, hair_color,
                   base_asset_key, base_image_path, created_at
products           id, user_id, source_url, title, category, image_path,
                   image_hash, size_chart (added in Phase 8), created_at
outfits            id, user_id, avatar_id, slots, created_at, updated_at
tryon_results      id, user_id, outfit_id, step, cache_key, image_path, provider,
                   duration_ms, cost_usd, status, error, created_at
usage_logs         id, user_id, action, created_at
```

Full SQL and RLS live in `docs/03-database.md` (and `docs/00-decisions.md` X2). Keep numbered migrations in `supabase/migrations/`.

---

## 10. Product link handling

Pipeline for each pasted link:

1. Fetch page metadata (title, description, main product image).
   Prefer public structured sources (e.g. Shopify `.json`, Open Graph tags).
2. Detect category: `top | bottom | dress | outer | feet | eyes | ears`.
3. Check that the image is usable for try-on (clean product shot, not a
   cluttered scene). If not usable, return a clear error for that link only.
4. Remove background for accessory images.

Rules:
- A failing link must not fail the other links.
- Respect robots/ToS. Do not build aggressive scrapers.
- Start with a simple LLM call that returns structured JSON for category
  detection. Use a small, cheap model.

---

## 11. Coding rules for agents

- TypeScript everywhere. No `any` unless justified in a comment.
- No secrets in code. Everything via `.env`. Maintain `.env.example`.
- Validate all API input (zod or similar).
- Handle errors explicitly. No silent catches.
- Small, focused commits. One logical change per commit.
- Write a short test for core logic: slot rules, cache key, size recommendation.
- Do not add dependencies without saying why. Prefer well-maintained,
  permissively licensed packages.
- Do not refactor unrelated code while doing a task.

---

## 12. How agents must work

1. Read this file and the relevant file in `/docs` before starting.
2. **Write a short plan first:** which files will change and why. Wait for
   approval on big changes.
3. Work on **one task at a time**, matching the numbered docs/phases.
4. After each task: explain what changed, how to run it, and how to test it.
5. Never implement items from the "Out of scope" list.
6. If something is ambiguous or conflicts with this file, ask. Do not guess.
7. Never change a decision in section 3 without explicit approval.

---

## 13. Build phases

| Phase | Goal | Done when |
|-------|------|-----------|
| 0 | Repo setup, env, Supabase, auth | A user can sign in and see an empty dashboard |
| 1 | Avatar customization (pre-made 2D avatars) | User can create and save an avatar |
| 2 | Tryon module with `mock` provider, slots, DB schema | Outfit slots logic works with tests |
| 3 | Queue + chained steps + cache + SSE progress | Pasting items shows live progress (using mock) |
| 4 | Link parsing + category detection | Real product links turn into slot items |
| 5 | Hugging Face provider | Real try-on works end to end (dev only) |
| 6 | Sunglasses + earrings overlay | Face accessories render on avatar |
| 7 | Shoes | Shoes render acceptably, or fallback chosen |
| 8 | Size recommendation | Measurements + size chart -> suggested size |
| 9 | Limits, deletion, polish, demo video | Ready to show friends and test users |

SaaS stage (later): commercial-safe provider, billing, brand dashboard,
API keys, embeddable widget / Shopify app, monitoring.

---

## 14. Docs index

Detailed plans go in `/docs`. Add files as they are created:

| File | Topic |
|------|-------|
| `docs/00-decisions.md` | Decisions log (overrides conflicting text elsewhere) |
| `docs/01-setup.md` | Repo, tooling, env, Supabase, Redis |
| `docs/02-auth.md` | Auth, guest mode, RLS |
| `docs/03-database.md` | Schema and migrations |
| `docs/04-avatar.md` | Avatar customization and assets |
| `docs/05-tryon-provider.md` | Provider interface, mock, Hugging Face |
| `docs/06-outfit-chain-queue.md` | Slots, chain, cache, BullMQ, SSE |
| `docs/07-product-links.md` | Link parsing and category detection |
| `docs/08-accessories.md` | Sunglasses, earrings, shoes overlays |
| `docs/09-sizing.md` | Size recommendation |
| `docs/10-limits-privacy.md` | Rate limits, deletion, consent |
| `docs/11-saas-roadmap.md` | What changes when this becomes a SaaS |
