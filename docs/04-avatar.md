# 04 — Avatar Customization

> Read `PROJECT.md` first. Phase 1. Depends on `02-auth.md` and `03-database.md`.

## Goal
Let a user create a character that resembles their body, using **pre-made 2D
avatar images** (decision D2). No 3D in this phase.

## Concept
There is a library of base avatar images. The user's choices (gender, body type,
skin tone, hair) select the closest base image. Height, weight, and
measurements are stored for **size recommendation** and do not need to change
the image.

## Asset matrix
Start small, then grow.

| Axis | Values (MVP) |
|------|--------------|
| Gender | male, female |
| Body type | slim, average, athletic, heavy |
| Skin tone | 4–5 tones |
| Hair style | 3–4 per gender |
| Hair color | 3–4 |

Full matrix is large (2 × 4 × 5 × 4 × 4 = 640). Do **not** generate all at once.

MVP shortcut:
- Generate base images for gender × body type × skin tone (about 40 images),
  with one default hairstyle.
- Add hair style/color as a later step (recolor, or generate extra variants).

### How to create assets
- Generate with an image model or use properly licensed stock mannequins/models.
- **Check the license of every asset.** Do not use images you cannot legally ship.
- Requirements for every base image:
  - Front-facing, full body, neutral standing pose, arms slightly away from body
  - Plain light background, same framing and aspect ratio (e.g. 768×1024)
  - Fitted neutral base clothing (so try-on models can replace it cleanly)
  - **Ears visible** for avatars that should support earrings (flag in metadata)
  - Feet visible and unobstructed for shoes
- Keep one **consistent resolution** across all assets.

### Asset metadata (`server/assets/avatars/manifest.json`)
```json
{
  "key": "f_athletic_tone3_hair1",
  "gender": "female",
  "bodyType": "athletic",
  "skinTone": "tone3",
  "hairStyle": "hair1",
  "hairColor": "black",
  "file": "f_athletic_tone3_hair1.png",
  "earsVisible": true,
  "anchors": {
    "eyes":  { "x": 0.50, "y": 0.095, "width": 0.14, "rotation": 0 },
    "earL":  { "x": 0.43, "y": 0.11 },
    "earR":  { "x": 0.57, "y": 0.11 },
    "feetL": { "x": 0.43, "y": 0.96, "width": 0.12 },
    "feetR": { "x": 0.57, "y": 0.96, "width": 0.12 }
  }
}
```
Anchors are **relative coordinates (0–1)** so they survive resizing. They are
marked once per asset and used by `08-accessories.md`.

## Backend (`modules/avatar`)

- `POST /api/avatars` — create avatar from user choices
- `GET /api/avatars` — list the user's avatars
- `GET /api/avatars/:id` — get one (with signed image URL)
- `PATCH /api/avatars/:id` — update choices (re-resolve base asset)
- `DELETE /api/avatars/:id`

Validation with zod. Sensible ranges:
height 120–220 cm, weight 30–200 kg, optional chest/waist/hips 50–200 cm.

### Asset resolution
`resolveBaseAsset({gender, bodyType, skinTone, hairStyle, hairColor})`
returns the best matching manifest entry. If no exact match, fall back in this
order: same gender + body type + skin tone with default hair, then same gender
+ body type, then same gender default. Log fallbacks.

### Body type suggestion
Optionally suggest a body type from height and weight (BMI-style bands) as a
default the user can change. Do not show health judgments. Keep wording neutral.

## Frontend
- Customizer page with: gender toggle, body type cards, skin tone swatches,
  hair style/color pickers, sliders for height and weight, optional
  chest/waist/hips inputs.
- Live preview of the resolved base avatar.
- Save button -> `POST /api/avatars`.
- Support multiple avatars per user (e.g. "me", "friend") but cap at 3 for MVP.
- Mobile-friendly layout.

## Out of scope
Real 3D, photo-based avatar, face matching, custom body mesh.
(Possible future: Three.js customizer that renders a 2D snapshot, see
`11-saas-roadmap.md`.)

## Definition of done
- [ ] Asset manifest and at least the MVP image set in place
- [ ] Create, list, update, delete avatar endpoints with validation and RLS
- [ ] Customizer UI with live preview and save
- [ ] Asset fallback logic tested
- [ ] Measurements stored for later sizing
