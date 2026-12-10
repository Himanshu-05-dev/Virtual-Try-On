# 09 — Size Recommendation

> Read `PROJECT.md` first. Phase 8. Depends on `04-avatar.md` and `07-product-links.md`.

## Goal
Suggest a size from the user's measurements and a product's size chart.
This works **without any photo** and is the most trust-friendly value of the app.

## Important framing
- The AI try-on image shows **style**, not exact fit. It does not prove a size
  fits. Show size advice separately and say so in the UI.
- Never present the result as a guarantee. Use wording like "suggested size".

## Inputs

User (from avatar): `height_cm`, `weight_kg`, optional `chest_cm`, `waist_cm`,
`hips_cm`, gender, plus an optional fit preference: `slim | regular | loose`.

Product: a **size chart**, if we can get it.

## Size chart format

```ts
type SizeChart = {
  unit: 'cm' | 'in';
  category: 'top' | 'bottom' | 'dress' | 'outer';
  sizes: Array<{
    label: string;               // S, M, L, 32, 34, ...
    chest?: [number, number];    // min, max body measurement
    waist?: [number, number];
    hips?: [number, number];
    length?: number;             // garment length, optional
  }>;
  type: 'body' | 'garment';      // body measurements or garment measurements
};
```
Store as JSON on the product (`products.size_chart jsonb`, add via migration).

### Where size charts come from
1. Parsed from the product page when structured data exists (Shopify metafields,
   embedded tables). Success varies a lot by site.
2. **Manual entry / paste** by the user (table or text), parsed with a small LLM
   call into the format above, validated with zod.
3. **Generic fallback charts** per gender and category (standard S/M/L/XL bands)
   labeled clearly as "generic, not brand-specific".

Always show which source was used.

## Algorithm (module `sizing`, pure and testable)

```
1. Normalize units (convert inches to cm).
2. Determine which measurements the user provided.
   - If chest/waist/hips are missing, estimate from height, weight and
     gender with a simple documented formula or lookup table, and mark
     the result as "estimated" with lower confidence.
3. For each size in the chart:
   - Score = sum over relevant measurements of how well the user's value fits
     the size range (inside range = 0 penalty, outside = distance penalty).
   - Tops: chest dominates, then waist. Bottoms: waist and hips. Dresses: chest,
     waist, hips.
   - If chart.type = 'garment', add ease: required garment size =
     body measurement + ease (slim ~ +2–4 cm, regular ~ +6–10 cm,
     loose ~ +12+ cm for chest, adjust per category).
4. Choose the best score. If the user sits between two sizes, return both:
   { primary, alternative, reason } and use fit preference to pick primary
   (slim -> smaller, loose -> larger).
5. Return confidence: high | medium | low (low when measurements were estimated
   or the chart is generic).
```

Output:
```ts
type SizeAdvice = {
  primary: string;
  alternative?: string;
  confidence: 'high' | 'medium' | 'low';
  basis: 'user_measurements' | 'estimated_from_height_weight';
  chartSource: 'product' | 'user_pasted' | 'generic';
  notes: string[];             // e.g. "Chest is between M and L"
};
```

## Edge cases
- Out-of-range measurements (smaller or larger than every size): say "no size
  in this chart fits well" instead of forcing a size.
- Footwear: shoe size needs foot length (cm) and a brand chart. Not in MVP.
  Do not guess shoe size from height.
- Mixed unit systems and size systems (US/UK/EU/IN): store the label as shown,
  do not convert labels between systems unless a table is available.
- Missing chart: show the generic chart result with low confidence and a note.
- Accessories (sunglasses, earrings): no size advice.

## API
- `POST /api/sizing/recommend` body `{ avatarId, productId, fitPreference? }`
  returns `SizeAdvice`
- `PUT /api/products/:id/size-chart` save a chart (validated)
- `POST /api/products/:id/size-chart/parse` parse pasted text into a chart

## Frontend
- On each product card: "Suggested size: M (alternative L)" with confidence
  label and chart source.
- Fit preference toggle (slim/regular/loose).
- Prompt to add chest/waist/hips for better accuracy when estimated.
- Button to paste a size chart if none was found.

## Privacy
Body measurements are sensitive personal data. They are covered by the deletion
and consent rules in `10-limits-privacy.md`. Do not send exact measurements to
third-party LLMs unless required, and do not log them in plain text.

## Tests
- Chest exactly inside a range returns that size with high confidence.
- Between two sizes returns primary + alternative, and fit preference changes the primary.
- Inch charts convert correctly.
- Estimated measurements lower the confidence.
- Out-of-range returns a "no good fit" result.
- Garment-measurement charts apply ease correctly.

## Definition of done
- [ ] Size chart type and storage
- [ ] Pure `recommendSize` function with unit tests
- [ ] Generic fallback charts (clearly labeled)
- [ ] Chart parsing from pasted text with validation
- [ ] API endpoints and product-card UI
- [ ] Confidence and source always shown
