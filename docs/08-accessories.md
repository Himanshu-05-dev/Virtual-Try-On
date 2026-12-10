# 08 — Accessories (Sunglasses, Earrings, Shoes)

> Read `PROJECT.md` first. Phases 6 and 7. Depends on `04-avatar.md` and `06-outfit-chain-queue.md`.

## Goal
Add sunglasses, earrings and shoes to the avatar image **after** clothing,
without calling the AI try-on model (decision D3). Rings and watches are out of
scope for now.

## Why overlay
Clothing try-on models do not handle these items. Overlays are cheap, fast and
predictable. Because they run after clothing and need no GPU, changing an
accessory never regenerates the clothing steps.

## Chain position
```
... -> outer -> feet (shoes) -> eyes (sunglasses) -> ears (earrings)
```
Each overlay step is cached like any other step (see cache key in `06`).

## Inputs
- Current image (output of the previous step)
- Avatar anchors from the manifest (`04-avatar.md`): eyes, earL, earR, feetL, feetR
- Cleaned accessory image with transparent background (from `07-product-links.md`)

## Tooling
- Image compositing: `sharp` (Node) for resize, rotate, composite.
- Background removal happens at product ingestion, not at render time.
- Landmark detection (MediaPipe) is **not required** while avatars are pre-made
  with fixed anchors. Add it only for the future photo mode.

## Common overlay algorithm
```
1. Load current image and accessory (RGBA).
2. Compute target size: anchor.width * imageWidth for the item's width,
   keeping the accessory's aspect ratio.
3. Resize the accessory. Apply anchor rotation if any.
4. Compute top-left from the anchor center and the resized size.
5. Add a subtle contact shadow for realism (optional, step 2 of polish).
6. Composite onto the image. Return PNG.
```
All positions come from relative anchors, so changing avatar resolution does not
break anything.

## Sunglasses
- Anchor: `eyes` (center x, y, width, rotation).
- Trim transparent padding on the product image first so width is meaningful.
- Scale so the frame width spans the face (about the anchor width).
- Product photos are often front-facing already. If a photo is angled or
  has an arm sticking out, flag it as low quality.
- Slight transparency on lenses is preserved from the product image alpha.
- **Zoom trick** (for small faces): crop the face region, composite at higher
  resolution, then paste back.

## Earrings
- Anchors: `earL`, `earR`. Place one earring on each ear (mirror the image for
  the second ear if the product shows a single earring or a pair side by side;
  if it shows a pair, split it).
- **Ears must be visible.** If the avatar's `earsVisible` is false (hair covers
  ears), skip the step and tell the user ("This hairstyle covers the ears,
  choose another hairstyle to try earrings").
- Hang point: align the earring's top (hook) to the anchor so it dangles
  correctly. Keep a configurable `hangOffset` per avatar asset.
- Scale relative to head size so earrings do not look huge or tiny. Clamp size.
- Use the same zoom trick as sunglasses.

## Shoes (hardest, expect lower quality)
Problem: product photos are usually side-angle, while the avatar's feet face
the camera.

Phase 7 approach, in order of effort:
1. **Simple overlay** at `feetL` / `feetR` using a front or 3/4 product image if
   available, otherwise a side image rotated/scaled. Accept "sticker" look for MVP.
2. **Avatar pose:** use avatars with feet turned slightly outward so a 3/4 shoe
   fits better.
3. **Image-editing model** behind the provider interface (e.g. a general
   reference-based image editor), used only for `feet` step if overlay quality is
   unacceptable. This is paid and needs a license/cost check.

Rules:
- Pairs: if the product image shows a pair, use it as is; if one shoe, mirror for
  the second foot.
- Cover the original shoes/feet region with the base image's feet area correctly
  (base avatars should have neutral socks or simple shoes so overlay covers them).
- Always keep the shoe within image bounds.
- If quality is poor, mark shoes as "beta" in the UI. Do not block the rest of the app.

## Gender and compatibility
- Men and women avatars have separate anchor sets in the manifest.
- Earrings are available for both. Filter recommendations by product
  `genderTarget` only as a soft hint, never a hard block.

## Quality checks
- Accessory must lie fully inside the image.
- Reject accessory images with no transparency after background removal
  (means removal failed) and ask the user to upload a better image.
- Save a small debug overlay (anchor markers) in development mode to tune anchors.

## Module layout
```
modules/outfit/overlays/
  overlay.ts        # common algorithm
  sunglasses.ts
  earrings.ts
  shoes.ts
```
Each exports `apply(image, accessory, anchors, options): Promise<Buffer>`.

## Tests
- Overlay places an item at the expected pixel box for a given anchor (snapshot
  or geometry test on a synthetic image).
- Earrings step is skipped when `earsVisible` is false.
- Mirroring works for single earring/shoe.
- Output dimensions equal input dimensions.

## Definition of done
- [ ] Common overlay function with sharp
- [ ] Sunglasses working on all avatar assets
- [ ] Earrings working with `earsVisible` handling
- [ ] Shoes working with simple overlay, marked as beta
- [ ] Overlay steps cached and included in the chain
- [ ] Anchor debug mode available in development
