import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { AvatarCatalog, AvatarFallbackTier, AvatarGender } from '@tryon/shared';
import { logger } from '../../lib/logger.js';

const AnchorBoxSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().positive().max(1),
  rotation: z.number().min(-180).max(180).default(0),
});

const EarAnchorSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  hangOffset: z.number().min(-0.2).max(0.2).optional(),
});

const CatalogOptionSchema = z.object({
  value: z.string().min(1),
  label: z.string().min(1),
  swatchColor: z.string().min(1).optional(),
});

export const AvatarAssetEntrySchema = z.object({
  key: z.string().min(1),
  gender: z.enum(['male', 'female']),
  bodyType: z.string().min(1),
  skinTone: z.string().min(1),
  hairStyle: z.string().min(1),
  hairColor: z.string().min(1),
  file: z.string().min(1),
  isPlaceholder: z.boolean().default(false),
  earsVisible: z.boolean(),
  anchorsVerified: z.boolean().default(false),
  anchors: z.object({
    eyes: AnchorBoxSchema,
    earL: EarAnchorSchema,
    earR: EarAnchorSchema,
    feetL: AnchorBoxSchema,
    feetR: AnchorBoxSchema,
  }),
});

export const AvatarManifestSchema = z
  .object({
    version: z.number().int().positive(),
    defaults: z.object({
      gender: z.enum(['male', 'female']),
      bodyType: z.string().min(1),
      skinTone: z.string().min(1),
      hairStyle: z.string().min(1),
      hairColor: z.string().min(1),
    }),
    options: z.object({
      genders: z.array(CatalogOptionSchema).min(1),
      bodyTypes: z.array(CatalogOptionSchema).min(1),
      skinTones: z.array(CatalogOptionSchema).min(1),
      hairStyles: z.array(CatalogOptionSchema).min(1),
      hairColors: z.array(CatalogOptionSchema).min(1),
    }),
    assets: z.array(AvatarAssetEntrySchema).min(1),
  })
  .superRefine((manifest, ctx) => {
    const keys = new Set<string>();
    const files = new Set<string>();
    const gendersPresent = new Set<AvatarGender>();
    const bodyTypeOptions = new Set(manifest.options.bodyTypes.map((o) => o.value));
    const skinToneOptions = new Set(manifest.options.skinTones.map((o) => o.value));
    const hairStyleOptions = new Set(manifest.options.hairStyles.map((o) => o.value));
    const hairColorOptions = new Set(manifest.options.hairColors.map((o) => o.value));

    for (const [idx, asset] of manifest.assets.entries()) {
      if (keys.has(asset.key)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['assets', idx, 'key'],
          message: `Duplicate asset key: ${asset.key}`,
        });
      }
      keys.add(asset.key);

      if (files.has(asset.file)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['assets', idx, 'file'],
          message: `Duplicate asset file: ${asset.file}`,
        });
      }
      files.add(asset.file);
      gendersPresent.add(asset.gender);

      if (!bodyTypeOptions.has(asset.bodyType)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['assets', idx, 'bodyType'],
          message: `Unknown bodyType option: ${asset.bodyType}`,
        });
      }
      if (!skinToneOptions.has(asset.skinTone)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['assets', idx, 'skinTone'],
          message: `Unknown skinTone option: ${asset.skinTone}`,
        });
      }
      if (!hairStyleOptions.has(asset.hairStyle)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['assets', idx, 'hairStyle'],
          message: `Unknown hairStyle option: ${asset.hairStyle}`,
        });
      }
      if (!hairColorOptions.has(asset.hairColor)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['assets', idx, 'hairColor'],
          message: `Unknown hairColor option: ${asset.hairColor}`,
        });
      }
    }

    if (!gendersPresent.has('male') || !gendersPresent.has('female')) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['assets'],
        message: 'Manifest must include at least one male and one female asset',
      });
    }
  });

export type AvatarAssetEntry = z.infer<typeof AvatarAssetEntrySchema>;
export type AvatarManifest = z.infer<typeof AvatarManifestSchema>;

export function getDefaultManifestPath(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(currentDir, '../../../assets/avatars/manifest.json');
}

export function loadAvatarManifest(manifestPath = getDefaultManifestPath()): AvatarManifest {
  const raw = fs.readFileSync(manifestPath, 'utf-8');
  const parsedJson: unknown = JSON.parse(raw);
  return AvatarManifestSchema.parse(parsedJson);
}

export function getPreviewPath(assetKey: string): string {
  return `previews/${assetKey}.webp`;
}

export function getCatalog(manifest: AvatarManifest): AvatarCatalog {
  const activeGenders = new Set(manifest.assets.map((a) => a.gender));
  const activeBodyTypes = new Set(manifest.assets.map((a) => a.bodyType));
  const activeSkinTones = new Set(manifest.assets.map((a) => a.skinTone));
  const activeHairStyles = new Set(manifest.assets.map((a) => a.hairStyle));
  const activeHairColors = new Set(manifest.assets.map((a) => a.hairColor));

  return {
    genders: manifest.options.genders.filter((g) => activeGenders.has(g.value as AvatarGender)),
    bodyTypes: manifest.options.bodyTypes.filter((b) => activeBodyTypes.has(b.value)),
    skinTones: manifest.options.skinTones.filter((s) => activeSkinTones.has(s.value)),
    hairStyles: manifest.options.hairStyles.filter((h) => activeHairStyles.has(h.value)),
    hairColors: manifest.options.hairColors.filter((c) => activeHairColors.has(c.value)),
    defaults: { ...manifest.defaults },
  };
}

export interface AssetResolutionInput {
  gender: AvatarGender;
  bodyType: string;
  skinTone: string;
  hairStyle?: string;
  hairColor?: string;
}

export interface ResolvedAsset {
  asset: AvatarAssetEntry;
  fallbackTier: AvatarFallbackTier;
}

export function resolveBaseAsset(
  manifest: AvatarManifest,
  input: AssetResolutionInput,
): ResolvedAsset {
  const hairStyle = input.hairStyle ?? manifest.defaults.hairStyle;
  const hairColor = input.hairColor ?? manifest.defaults.hairColor;

  // 1. Exact match
  const exact = manifest.assets.find(
    (a) =>
      a.gender === input.gender &&
      a.bodyType === input.bodyType &&
      a.skinTone === input.skinTone &&
      a.hairStyle === hairStyle &&
      a.hairColor === hairColor,
  );
  if (exact) {
    return { asset: exact, fallbackTier: 'exact' };
  }

  // 2. Same gender + bodyType + skinTone with default hair (or any hair)
  const defaultHair =
    manifest.assets.find(
      (a) =>
        a.gender === input.gender &&
        a.bodyType === input.bodyType &&
        a.skinTone === input.skinTone &&
        a.hairStyle === manifest.defaults.hairStyle &&
        a.hairColor === manifest.defaults.hairColor,
    ) ??
    manifest.assets.find(
      (a) =>
        a.gender === input.gender && a.bodyType === input.bodyType && a.skinTone === input.skinTone,
    );
  if (defaultHair) {
    logger.info(
      { resolvedKey: defaultHair.key, fallbackTier: 'default_hair' },
      'Avatar asset fallback applied',
    );
    return { asset: defaultHair, fallbackTier: 'default_hair' };
  }

  // 3. Same gender + bodyType with default skinTone (or any skinTone)
  const bodyTypeMatch =
    manifest.assets.find(
      (a) =>
        a.gender === input.gender &&
        a.bodyType === input.bodyType &&
        a.skinTone === manifest.defaults.skinTone,
    ) ?? manifest.assets.find((a) => a.gender === input.gender && a.bodyType === input.bodyType);
  if (bodyTypeMatch) {
    logger.info(
      { resolvedKey: bodyTypeMatch.key, fallbackTier: 'body_type' },
      'Avatar asset fallback applied',
    );
    return { asset: bodyTypeMatch, fallbackTier: 'body_type' };
  }

  // 4. Same gender default
  const genderDefault =
    manifest.assets.find(
      (a) =>
        a.gender === input.gender &&
        a.bodyType === manifest.defaults.bodyType &&
        a.skinTone === manifest.defaults.skinTone,
    ) ?? manifest.assets.find((a) => a.gender === input.gender);
  if (!genderDefault) {
    throw new Error(`No avatar asset available for gender: ${input.gender}`);
  }

  logger.info(
    { resolvedKey: genderDefault.key, fallbackTier: 'gender_default' },
    'Avatar asset fallback applied',
  );
  return { asset: genderDefault, fallbackTier: 'gender_default' };
}
