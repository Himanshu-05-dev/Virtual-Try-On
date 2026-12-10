# 07 — Product Link Handling

> Read `PROJECT.md` first. Phase 4. Depends on `03-database.md` and `06-outfit-chain-queue.md`.

## Goal
Turn a pasted product URL into a clean `product` record:
`{ title, category, imagePath, imageHash }`, ready to drop into an outfit slot.

## Pipeline per link

```
URL -> validate -> fetch page -> extract metadata + image
    -> detect category -> check image usability
    -> download + clean image -> save product
```

Each link is processed **independently**. One failing link must never fail the others.

## 1. Validate (security first)
This feature makes the server fetch arbitrary URLs, so it is an SSRF risk.

- Allow only `http` and `https`.
- Resolve the hostname and **block private/internal IP ranges** (127.0.0.0/8,
  10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16, ::1, link-local, etc.),
  including after redirects.
- Limit redirects (max 3), response size (e.g. 5 MB for HTML, 10 MB for images),
  and timeout (e.g. 10 s).
- Only accept `image/*` content types for image downloads.
- Optional: start with an allowlist of known shopping domains and widen later.

## 2. Extract metadata (in this priority order)
1. **Structured sources:** Shopify `/products/<handle>.json`, JSON-LD `Product`
   schema, Open Graph tags (`og:title`, `og:image`).
2. **HTML fallback:** `<title>`, main product `<img>` heuristics.
3. If nothing works: return an error asking the user to **upload the product
   image directly**. Always provide this manual fallback in the UI.

Rules:
- Respect `robots.txt` and each site's terms. No aggressive crawling, no
  bypassing bot protection, no logins.
- Many big marketplaces block bots or render via JavaScript. Expect failures and
  design for them (manual image upload is the safety net).
- Cache parsed results by normalized URL for a short time to avoid refetching.

## 3. Category detection
Categories: `top | bottom | dress | outer | feet | eyes | ears | unknown`.

Step 1: cheap keyword rules on title and URL
(e.g. "jeans", "trouser", "kurta", "t-shirt", "sunglasses", "earring", "sneaker").
Step 2: if still ambiguous, one **small LLM call** with structured output.

Prompt contract (return JSON only):

```json
{
  "category": "top | bottom | dress | outer | feet | eyes | ears | unknown",
  "confidence": 0.0,
  "genderTarget": "male | female | unisex | unknown",
  "reason": "short"
}
```
- Validate the response with zod. If invalid or `unknown`, ask the user to pick
  the category manually in the UI.
- Use a small, cheap model. Do not use LangGraph yet (decision D6). Consider it
  only if multi-step fallbacks become complex.
- Indian garments: map kurta/kurti/shirt -> `top`, salwar/palazzo/churidar -> `bottom`,
  saree/lehenga/gown/dress -> `dress`, sherwani/jacket/blazer -> `outer`.

## 4. Image usability check
A try-on works best on a clean, front-facing, flat-lay or ghost-mannequin shot.

Checks (start simple):
- Minimum resolution (e.g. 400×500).
- Reject obvious non-garment images (logos, size charts, banners).
- Optional vision-model check: "Is this a single garment on a plain background,
  or a person wearing it?" Return `flat | on_model | unusable`.
  - `on_model` images may still work but quality can be lower. Warn the user.
  - `unusable`: skip this link with a clear message.
- Pick the best image from the available product images (prefer the first
  front-facing one).

## 5. Clean and store
- Download the image, convert to PNG/JPEG, resize to a sane max.
- For **accessories** (`feet`, `eyes`, `ears`): remove background (rembg or
  equivalent) and trim transparent padding.
- Compute `image_hash` (sha256 of the final image). This is used in cache keys.
- Upload to the private `products` bucket at `{user_id}/{uuid}.png`.
- Insert into `products`.

## API
- `POST /api/products/from-links` body `{ urls: string[] }` (max 5)
  - Response: per-link results
    `{ url, status: 'ok' | 'error', product?, errorCode?, message? }`
- `POST /api/products/from-image` multipart upload + chosen category
  (manual fallback)
- `PATCH /api/products/:id` change category manually
- `GET /api/products` list the user's products

Counts toward limits: link parses are logged in `usage_logs` and rate limited.

## Error codes
`INVALID_URL`, `BLOCKED_HOST`, `FETCH_FAILED`, `NO_IMAGE_FOUND`,
`CATEGORY_UNKNOWN`, `IMAGE_UNUSABLE`, `TOO_LARGE`, `TIMEOUT`.
Each has a friendly message for the UI.

## Frontend
- A textarea or multiple inputs for up to 5 links.
- Per-link status chips (parsing, ok, error) with retry and "upload image
  instead".
- Show the detected category with a dropdown to correct it.
- After parsing, place each product in its slot automatically (see slot rules in
  `06-outfit-chain-queue.md`).

## Tests
- SSRF guard blocks localhost and private IPs, including via redirect.
- Shopify JSON and Open Graph extraction on saved HTML fixtures (no live network in tests).
- Keyword category rules on Indian and Western garment titles.
- One failing link does not affect the others.

## Definition of done
- [ ] SSRF-safe fetcher with size/time/redirect limits
- [ ] Extraction from Shopify JSON, JSON-LD and Open Graph
- [ ] Category detection (rules + small LLM fallback) with manual override
- [ ] Image check, cleaning, hashing, private storage
- [ ] Manual image upload fallback
- [ ] Per-link results API and UI
