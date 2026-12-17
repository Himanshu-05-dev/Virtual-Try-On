# 05 — Try-On Provider

> Read `PROJECT.md` first. Phases 2 and 5. Depends on `01-setup.md`.

## Goal
One interface for all AI try-on calls, with swappable providers selected by
config. Switching from free to paid must be an env change, not a rewrite
(decision D4).

## Interface
Location: `server/src/modules/tryon/`

```ts
export type TryOnCategory = 'upper_body' | 'lower_body' | 'dress';

export interface TryOnInput {
  personImage: Buffer;        // avatar or previous step result (bytes, not signed URLs per 00-decisions.md X10)
  personMimeType: string;
  garmentImage: Buffer;
  garmentMimeType: string;
  category: TryOnCategory;
  garmentDescription?: string;
  seed?: number;
}

export interface TryOnOutput {
  imageBuffer: Buffer;        // provider output normalized to a buffer
  mimeType: string;
  durationMs: number;
  costUsd?: number;
  providerMeta?: Record<string, unknown>;
}

export interface TryOnProvider {
  name: string;
  tryOn(input: TryOnInput): Promise<TryOnOutput>;
}
```
A factory `getProvider()` reads `TRYON_PROVIDER` and returns the right one.
**Nothing else in the codebase may call a model API directly.**

## Providers

### 1. `mock` (default in development)
- Returns a fixed image (or the person image with a small label drawn on it)
  after a short artificial delay (1–3 s).
- Can simulate failures with `MOCK_FAIL_RATE` env for testing retries.
- Uses zero quota. All queue/UI work should be built against this first.

### 2. `huggingface` (testing only)
- Calls a public Gradio Space (default `HF_SPACE_ID=yisol/IDM-VTON`) using the
  Gradio client for Node (`@gradio/client`).
- Check the Space's **"Use via API"** page for the exact endpoint name and
  parameters. These can change, so do not hardcode from memory.
- Expect: queueing, daily GPU quota limits, cold starts, occasional downtime.
- Implement a timeout (e.g. 120 s), and map errors to our error types.
- **Privacy:** public Space = public infrastructure. Use only dummy or own
  images. Never send real users' images here.
- Optional: allow an `HF_TOKEN` to raise limits.

### 3. `replicate` / `fal` (later, paid)
- Same interface. Use the official Node SDKs.
- Read cost from the provider response if available and fill `costUsd`.
- Set a **monthly spending cap** in the provider dashboard.

## License warning
IDM-VTON and many similar models are **CC BY-NC-SA 4.0 (non-commercial)**.
Allowed for the personal project and demos. **Before charging money**, switch to
a commercially licensed model or API and re-verify its license. Record the
license of every model/provider in `docs/05-tryon-provider.md` (this file) under
"Provider license log".

### Provider license log
| Provider/model | License | Commercial use? | Verified on |
|----------------|---------|-----------------|-------------|
| mock | n/a | n/a | n/a |
| IDM-VTON (HF Space) | CC BY-NC-SA 4.0 | No | (fill date) |

## Errors
Normalize provider failures into:

```ts
class TryOnError extends Error {
  code: 'TIMEOUT' | 'RATE_LIMITED' | 'BAD_INPUT' | 'PROVIDER_DOWN' | 'UNKNOWN';
  retryable: boolean;
}
```
- `RATE_LIMITED`, `TIMEOUT`, `PROVIDER_DOWN`: retryable with backoff.
- `BAD_INPUT` (unusable image): not retryable. Report to the user clearly.

## Input handling
- Resize and normalize images before sending (e.g. 768×1024), keep aspect
  ratio, convert to PNG/JPEG.
- Garment images should be clean product shots. Reject images that clearly are
  not (see `07-product-links.md`).
- Map our slot to `category`: top/outer -> `upper_body`, bottom -> `lower_body`,
  dress -> `dress`.

## Logging
Every call logs: provider, duration, cost (if known), status, error code.
These rows feed `tryon_results` and cost analysis for pricing later.

## Tests
- Factory returns the right provider per env value.
- Mock provider returns deterministic output and can simulate failure.
- Error mapping works (timeouts become retryable errors).

## Definition of done
- [ ] `TryOnProvider` interface and factory
- [ ] `mock` provider working and used by default
- [ ] `huggingface` provider working against the public Space (dev only)
- [ ] Error normalization and retry flags
- [ ] Provider license log filled in
- [ ] Switching provider needs only `TRYON_PROVIDER` change
