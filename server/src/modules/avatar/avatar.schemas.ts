import { z } from 'zod';
import type { AvatarGender } from '@tryon/shared';
import { getCatalog, type AvatarManifest } from './manifest.js';

export const HEIGHT_MIN_CM = 120;
export const HEIGHT_MAX_CM = 220;
export const WEIGHT_MIN_KG = 30;
export const WEIGHT_MAX_KG = 200;
export const CIRCUMFERENCE_MIN_CM = 50;
export const CIRCUMFERENCE_MAX_CM = 200;

function optionStringSchema(fieldName: string, allowedValues: Set<string>) {
  return z
    .string()
    .min(1)
    .refine((value) => allowedValues.has(value), {
      message: `Invalid ${fieldName}; allowed values: ${Array.from(allowedValues).join(', ')}`,
    });
}

const optionalMeasurementSchema = z
  .number()
  .finite()
  .min(CIRCUMFERENCE_MIN_CM)
  .max(CIRCUMFERENCE_MAX_CM)
  .nullable()
  .optional();

export function createAvatarSchemas(manifest: AvatarManifest) {
  const catalog = getCatalog(manifest);
  const allowedGenders = new Set(catalog.genders.map((g) => g.value));
  const allowedBodyTypes = new Set(catalog.bodyTypes.map((b) => b.value));
  const allowedSkinTones = new Set(catalog.skinTones.map((s) => s.value));
  const allowedHairStyles = new Set(catalog.hairStyles.map((h) => h.value));
  const allowedHairColors = new Set(catalog.hairColors.map((c) => c.value));

  const genderSchema = optionStringSchema('gender', allowedGenders).transform(
    (value) => value as AvatarGender,
  );
  const bodyTypeSchema = optionStringSchema('bodyType', allowedBodyTypes);
  const skinToneSchema = optionStringSchema('skinTone', allowedSkinTones);
  const hairStyleSchema = optionStringSchema('hairStyle', allowedHairStyles);
  const hairColorSchema = optionStringSchema('hairColor', allowedHairColors);

  const heightCmSchema = z.number().finite().min(HEIGHT_MIN_CM).max(HEIGHT_MAX_CM);
  const weightKgSchema = z.number().finite().min(WEIGHT_MIN_KG).max(WEIGHT_MAX_KG);

  const createSchema = z.object({
    gender: genderSchema,
    bodyType: bodyTypeSchema,
    skinTone: skinToneSchema,
    hairStyle: hairStyleSchema.optional().default(manifest.defaults.hairStyle),
    hairColor: hairColorSchema.optional().default(manifest.defaults.hairColor),
    heightCm: heightCmSchema,
    weightKg: weightKgSchema,
    chestCm: optionalMeasurementSchema,
    waistCm: optionalMeasurementSchema,
    hipsCm: optionalMeasurementSchema,
  });

  const updateSchema = z
    .object({
      gender: genderSchema.optional(),
      bodyType: bodyTypeSchema.optional(),
      skinTone: skinToneSchema.optional(),
      hairStyle: hairStyleSchema.optional(),
      hairColor: hairColorSchema.optional(),
      heightCm: heightCmSchema.optional(),
      weightKg: weightKgSchema.optional(),
      chestCm: optionalMeasurementSchema,
      waistCm: optionalMeasurementSchema,
      hipsCm: optionalMeasurementSchema,
    })
    .refine((data) => Object.values(data).some((v) => v !== undefined), {
      message: 'At least one field must be provided',
    });

  const previewQuerySchema = z.object({
    gender: genderSchema,
    bodyType: bodyTypeSchema,
    skinTone: skinToneSchema,
    hairStyle: hairStyleSchema.optional().default(manifest.defaults.hairStyle),
    hairColor: hairColorSchema.optional().default(manifest.defaults.hairColor),
    heightCm: z.coerce.number().finite().min(HEIGHT_MIN_CM).max(HEIGHT_MAX_CM).optional(),
    weightKg: z.coerce.number().finite().min(WEIGHT_MIN_KG).max(WEIGHT_MAX_KG).optional(),
  });

  return {
    createSchema,
    updateSchema,
    previewQuerySchema,
    idParamSchema: z.string().uuid(),
    availableBodyTypes: catalog.bodyTypes.map((b) => b.value),
  };
}

export function suggestBodyType(
  heightCm: number,
  weightKg: number,
  availableBodyTypes: string[],
): string | undefined {
  if (availableBodyTypes.length === 0) {
    return undefined;
  }

  const heightM = heightCm / 100;
  if (heightM <= 0) {
    return undefined;
  }

  const bmi = weightKg / (heightM * heightM);
  let target = 'average';
  if (bmi < 19.5) {
    target = 'slim';
  } else if (bmi >= 26.5) {
    target = 'heavy';
  }

  if (availableBodyTypes.includes(target)) {
    return target;
  }
  return availableBodyTypes[0];
}
