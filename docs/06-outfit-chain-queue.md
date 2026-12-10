# 06 — Outfit Slots, Chain, Cache, Queue, Progress

> Read `PROJECT.md` first. Phases 2 and 3. Depends on `03-database.md` and `05-tryon-provider.md`.
> Build and test everything with the **mock provider** first.

## Goal
Turn an avatar + a set of product items into a final outfit image, step by
step, with caching, a queue, retries, and live progress to the client.

## 1. Slots (module `outfit`)

```ts
type SlotName = 'top' | 'bottom' | 'dress' | 'outer' | 'feet' | 'eyes' | 'ears';
type Slots = Partial<Record<SlotName, string /* productId */ | null>>;
```

Pure functions (heavily unit tested):

- `applyItem(slots, product)` returns new slots:
  - Puts the product in the slot matching its category (latest wins).
  - If category is `dress`: clear `top` and `bottom`.
  - If category is `top` or `bottom`: clear `dress`.
- `removeItem(slots, slotName)`
- `validateSlots(slots)`:
  - Max `MAX_CLOTHING_ITEMS_PER_OUTFIT` clothing items (top, bottom, dress, outer).
  - Return clear error messages.

## 2. Chain (fixed order, decision D5)

```
base avatar -> bottom -> top -> outer -> feet -> eyes -> ears
```
If `dress` is set, replace `bottom -> top` with a single `dress` step.

- `bottom`, `top`, `dress`, `outer`: **AI try-on** via `TryOnProvider`.
- `feet`, `eyes`, `ears`: **overlay** (see `08-accessories.md`), no AI call.

`buildChain(slots, avatar)` returns an ordered list of steps:
```ts
type Step = {
  index: number;
  slot: SlotName;
  kind: 'ai' | 'overlay';
  productId: string;
  cacheKey: string;
};
```
Skip empty slots. Order never changes.

## 3. Cache key

```
cacheKey(step) = sha256(
  avatarAssetKey + '|' + providerName + '|' +
  every (slot:productImageHash) applied up to and including this step, in chain order
)
```
- Include the provider name so switching provider does not serve stale results.
- Include the **image hash** of each product, not just the URL.
- Before running a step, look up `tryon_results` with `(user_id, cache_key, status='done')`.
  - Hit: reuse its image and skip the call.
  - Miss: run the step and store the result.
- Result: changing the top reuses the cached "bottom applied" image and costs 1 call.

## 4. Queue (BullMQ)

- Queue name: `outfit-render`.
- One **parent job per outfit render request**, containing the ordered steps.
  The worker processes steps **sequentially** inside the job (each step needs the
  previous step's image).
- Job data: `{ userId, outfitId, avatarId, steps[] }`. Never put image bytes in
  the job. Use storage paths.
- Job options: attempts 1 at the job level. **Retries are handled per step**
  (see below) so finished steps are never redone.
- Concurrency: low (e.g. 2) for free providers. Configure by env.
- Dedupe: if a render for the same `outfitId` + same slots is already running,
  return the existing `jobId`.

### API
- `POST /api/outfits/:id/render` — validates, checks limits, enqueues, returns `{ jobId }`
- `GET /api/jobs/:jobId` — current status snapshot (for reconnects)
- `GET /api/jobs/:jobId/events` — **SSE** stream of progress

### Worker flow
```
for step in steps:
  emit step_started
  if cache hit: use it, emit step_done (cached: true)
  else:
    run provider (ai) or overlay (overlay) with per-step retry/backoff
    upload result to storage, insert tryon_results row
    emit step_done
  current image = step result
emit job_done with final image URL
```

### Per-step retry
- Retry only errors flagged `retryable` (see `05-tryon-provider.md`).
- 3 attempts, exponential backoff (e.g. 2s, 6s, 15s).
- If a step finally fails: emit `step_failed`, stop the job, **keep earlier
  completed steps** in the cache so a retry resumes from the failed step.

## 5. SSE events

```json
{ "type": "job_started",  "total": 3 }
{ "type": "step_started", "index": 1, "slot": "bottom" }
{ "type": "step_done",    "index": 1, "slot": "bottom", "imageUrl": "...", "cached": false }
{ "type": "step_failed",  "index": 2, "slot": "top", "code": "TIMEOUT", "retryable": true }
{ "type": "job_done",     "imageUrl": "..." }
```
- Send a heartbeat comment every ~15 s.
- Authenticate the SSE connection (token via header or short-lived signed query token).
- Pass events from worker to API via Redis pub/sub (worker and API are separate processes).
- Client shows progress text ("Applying jeans 1/2"), and shows each step image
  as soon as it arrives.

## 6. Limits and cost control
- Before enqueueing: check the daily limit from `usage_logs`
  (`DAILY_TRYON_LIMIT`). **Cached steps do not count**, only real provider calls.
- Reject outfits that exceed the clothing item cap.
- Log every provider call to `usage_logs` and `tryon_results`.

## 7. Edge cases
- User changes slots while a render is running: cancel or ignore the old job
  and start a new one (latest request wins).
- Missing product image: fail that step with a clear message, do not crash the job.
- Worker restarts mid-job: BullMQ stalled-job handling must resume or fail
  cleanly. Completed steps are already cached.
- Quality drops with long chains: enforce the item cap, and log the chain length
  on every result so quality can be analyzed later.

## Tests
- Slot rules (dress clears top/bottom, latest wins, cap enforced).
- `buildChain` ordering with and without dress.
- Cache key changes when any earlier item changes, stays the same otherwise.
- Changing only the top reuses the cached bottom step (mock provider call count).
- Failure at step 2 keeps step 1 cached and resumes on retry.

## Definition of done
- [ ] Pure slot and chain functions with unit tests
- [ ] Cache lookup/save working with `tryon_results`
- [ ] BullMQ queue and worker running as a separate process
- [ ] SSE progress reaching the client with step images
- [ ] Per-step retry and resume
- [ ] Daily limit enforced, cached steps free
- [ ] Whole flow demoed end to end using the `mock` provider
