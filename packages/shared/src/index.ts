export const DEFAULT_CONSENT_POLICY_VERSION = '2026-01';
export const MAX_AVATARS_PER_USER = 3;

export interface HealthResponse {
  ok: boolean;
  redis: boolean;
  db: boolean;
}

export interface AuthUser {
  id: string;
  email: string | null;
}

export interface Profile {
  user_id: string;
  consent_accepted_at: string | null;
  consent_policy_version: string | null;
  created_at: string;
}

export interface MeResponse {
  user: AuthUser;
  profile: Profile;
  consentRequired: boolean;
  requiredPolicyVersion: string;
}

export interface AcceptConsentRequest {
  accepted: true;
  policyVersion: string;
}

export type AvatarGender = 'male' | 'female';
export type AvatarFallbackTier = 'exact' | 'default_hair' | 'body_type' | 'gender_default';

export interface CatalogOption {
  value: string;
  label: string;
  swatchColor?: string;
}

export interface AvatarCatalog {
  genders: CatalogOption[];
  bodyTypes: CatalogOption[];
  skinTones: CatalogOption[];
  hairStyles: CatalogOption[];
  hairColors: CatalogOption[];
  defaults: {
    gender: AvatarGender;
    bodyType: string;
    skinTone: string;
    hairStyle: string;
    hairColor: string;
  };
}

export interface AvatarRecord {
  id: string;
  user_id: string;
  gender: AvatarGender;
  height_cm: number;
  weight_kg: number;
  chest_cm: number | null;
  waist_cm: number | null;
  hips_cm: number | null;
  body_type: string;
  skin_tone: string;
  hair_style: string;
  hair_color: string;
  base_asset_key: string;
  base_image_path: string;
  created_at: string;
}

export interface AvatarWithPreview extends AvatarRecord {
  preview_image_path: string;
  imageUrl: string | null;
  isPlaceholder: boolean;
}

export interface AvatarPreviewResponse {
  assetKey: string;
  baseImagePath: string;
  previewImagePath: string;
  imageUrl: string | null;
  isPlaceholder: boolean;
  fallbackTier: AvatarFallbackTier;
  suggestedBodyType?: string;
}

export interface AvatarCreateInput {
  gender: AvatarGender;
  heightCm: number;
  weightKg: number;
  chestCm?: number | null;
  waistCm?: number | null;
  hipsCm?: number | null;
  bodyType: string;
  skinTone: string;
  hairStyle?: string;
  hairColor?: string;
}

export type AvatarUpdateInput = Partial<AvatarCreateInput>;

export type ClothingSlotName = 'top' | 'bottom' | 'dress' | 'outer';
export type AccessorySlotName = 'feet' | 'eyes' | 'ears';
export type SlotName = ClothingSlotName | AccessorySlotName;
export type ProductCategory = SlotName;
export type Slots = Partial<Record<SlotName, string | null>>;
export type OutfitStepKind = 'ai' | 'overlay';
export type TryOnCategory = 'upper_body' | 'lower_body' | 'dress';

export interface OutfitStep {
  index: number;
  slot: SlotName;
  kind: OutfitStepKind;
  productId: string;
  cacheKey: string;
}

export interface ProductSummary {
  id: string;
  title: string | null;
  category: ProductCategory;
  source_url: string;
  image_path: string;
  image_hash: string;
  imageUrl: string | null;
  created_at: string;
}

export interface OutfitRecord {
  id: string;
  user_id: string;
  avatar_id: string;
  slots: Slots;
  created_at: string;
  updated_at: string;
}

export interface RenderJobResponse {
  jobId: string;
  deduped: boolean;
}

export type RenderJobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

export interface RenderStepSnapshot {
  index: number;
  slot: SlotName;
  kind: OutfitStepKind;
  productId: string;
  cacheKey: string;
  status: 'pending' | 'running' | 'done' | 'failed';
  cached: boolean;
  skipped?: boolean;
  message?: string;
  imageUrl: string | null;
  error?: string;
}

export interface RenderJobSnapshot {
  jobId: string;
  outfitId: string;
  status: RenderJobStatus;
  totalSteps: number;
  steps: RenderStepSnapshot[];
  finalImageUrl: string | null;
  error?: string;
  lastSeq: number;
  createdAt: string;
  updatedAt: string;
}

export type RenderEvent =
  | { seq: number; type: 'job_started'; total: number }
  | { seq: number; type: 'step_started'; index: number; slot: SlotName }
  | {
      seq: number;
      type: 'step_done';
      index: number;
      slot: SlotName;
      imageUrl: string | null;
      cached: boolean;
      skipped?: boolean;
      message?: string;
    }
  | {
      seq: number;
      type: 'step_failed';
      index: number;
      slot: SlotName;
      code: string;
      retryable: boolean;
      message: string;
    }
  | { seq: number; type: 'job_done'; imageUrl: string | null }
  | { seq: number; type: 'job_cancelled'; message: string };

export interface UsageSummary {
  usedToday: number;
  dailyLimit: number;
  remaining: number;
  resetsAt: string;
}
