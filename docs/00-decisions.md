# 00 — Decisions Log (overrides conflicting text elsewhere)

> This file resolves contradictions and gaps found during the first documentation
> review. **If any other file conflicts with this one, this file wins.**
> Locked decisions D1–D6 in `PROJECT.md` are unchanged.
> Add new decisions at the bottom with an ID (`X7`, `X8`, ...).

## X1 — Phase 0 is split in two
- **0A:** `01-setup.md` only (skeleton, config, `GET /api/health`). No auth, no DB tables.
- **0B:** `02-auth.md` + `profiles` migration + consent gate + empty dashboard.
- Stop after 0A for my approval. Then do 0B.
- The rule "no auth or DB tables" in `01-setup.md` applies to 0A only.

## X2 — Source of truth for interfaces and schema
- Try-on provider interface: use `05-tryon-provider.md` (`imageBuffer: Buffer`, `mimeType`).
  Location: `server/src/modules/tryon/`. Ignore `services/tryon.ts` and the `imageUrl`
  return type in `PROJECT.md` §7.
- Database schema: use `03-database.md` (`*_path` columns, `slots`, `tryon_results.user_id`).
  Ignore the older schema in `PROJECT.md` §9.
- Add `consent_policy_version text` to `profiles`.
- `tryon_results.step` may be: `bottom | top | dress | outer | feet | eyes | ears`.
- Add `products.size_chart jsonb` (from `09-sizing.md`) in its own migration at Phase 8.
- Migrations live in `supabase/migrations/` (Supabase CLI standard), numbered SQL files.
  Ignore `server/migrations/` in the docs.
- The agent may update `PROJECT.md` §6, §7, §9 to match this file.

## X3 — Cache key
Use the formula in `06-outfit-chain-queue.md` §3:
`sha256(avatarAssetKey | providerName | slot:productImageHash ... up to this step)`.
Additionally, for overlay steps, include `overlayVersion` (a constant in code,
bumped when anchors or overlay logic change) so tweaks invalidate old overlay results.

## X4 — Clothing item cap
Clothing slots are top, bottom, dress, outer. Because dress clears top and bottom,
the maximum is **3**. Set `MAX_CLOTHING_ITEMS_PER_OUTFIT=3`. It counts clothing
slots only. Accessories (feet, eyes, ears) are not counted.

## X5 — Redis for development
Upstash free-tier command limits are likely too low for BullMQ, which polls even
when idle. For development use a **local Redis** (WSL2, Memurai or Docker, whichever
is lightest on the laptop). Only `REDIS_URL` changes between environments.
Upstash is optional and only if BullMQ options are tuned (`drainDelay`,
`stalledInterval`) and the command usage is monitored. Verify current Upstash
limits before relying on it.

## X6 — Hosting is a Phase 9 concern
Do not design around Render/Railway free-tier limits now. Develop and demo
locally. In Phase 9, choose hosting that can run **two processes** (API and
worker) and keep long-lived SSE connections. Verify current free-tier terms then.

## X7 — LLM helper
- One small helper `server/src/lib/llm.ts` behind env vars:
  `LLM_PROVIDER` (default `gemini`), `LLM_API_KEY`, `LLM_MODEL`.
  Use a small, cheap model. Check the provider's current model names and free-tier
  terms when implementing (Phase 4).
- Used only for category fallback, optional image usability check, and size-chart parsing.
- **Never send user measurements or any personal data to the LLM.** Free tiers
  may use inputs to improve products. Only product titles, product text and
  size-chart text are allowed.
- Add `LLM_PROVIDER`, `LLM_API_KEY`, `LLM_MODEL` to `.env.example` in Phase 4.

## X8 — Background removal behind an adapter (Phase 6)
- Interface: `removeBackground(buffer: Buffer): Promise<Buffer>` in
  `server/src/modules/products/`.
- Adapters: `passthrough` (default, assumes transparent PNG), `cloud` (a hosted
  background-removal API or Hugging Face Space for dev). Pick the first real
  adapter in Phase 6 after checking current free-tier terms.
- Do **not** bundle Python or rembg inside the Node server.
- Always allow the user to upload a transparent PNG for accessories as a fallback.

## X9 — SSE authentication
Use **fetch-based SSE streaming** on the client with
`Authorization: Bearer <jwt>`. No tokens in URLs. (`EventSource` cannot set headers.)
Use a small library or a manual stream reader on the client.

## X10 — Real try-on provider checks (Phase 5)
- Before coding the Hugging Face provider, inspect the live Space's API
  ("Use via API") and report what inputs and categories it supports.
- The public IDM-VTON Space may only support upper-body well. If lower-body and
  dress are not supported, report options (another Space such as an
  OOTDiffusion one, or a paid API). **Verify each option's license** and log it.
- Send images to Gradio as Blob/Buffer, never as signed Supabase URLs.
- The mock provider stays the default so Phases 2–4 are not blocked.

## X11 — Avatar assets and manifest
- `manifest.json` lives in the repo at `server/assets/avatars/manifest.json`
  (shared by API and worker).
- Base PNGs are stored in the Supabase `avatars-base` bucket, synced by a script
  (`npm run assets:sync`). API and worker may run in different containers, so
  do not rely on local files at runtime.
- Add optional `hangOffset` to anchors in the manifest schema.
- Validate the manifest with zod at startup.

## X12 — Skipped steps in SSE
`step_done` gets two optional fields: `skipped?: boolean` and `message?: string`.
Example: earrings skipped because `earsVisible` is false. A skipped step is not
a failure and does not count toward limits.

## X13 — Shoes and future image editing
Do not extend `TryOnCategory` for shoes. If an image-editing model is ever used,
define a separate `ImageEditProvider` interface at that time.

## X14 — Guest mode and seed data
- Guest mode is deferred to Phase 9. When built, the retention job must also
  delete abandoned anonymous users after a TTL (e.g. 7 days).
- In Phase 2 add a dev seed script with 4–5 dummy products (top, bottom, dress,
  outer, and an accessory) so Phases 2–3 can be tested before link parsing exists.
  Use dummy images only.

## X15 — Upload validation
Image uploads and downloads must validate by **magic bytes**, not just MIME type or
file extension, and enforce size limits (`07-product-links.md`).
