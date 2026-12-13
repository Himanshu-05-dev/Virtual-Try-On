export {
  getCatalog,
  getDefaultManifestPath,
  getPreviewPath,
  loadAvatarManifest,
  resolveBaseAsset,
  AvatarManifestSchema,
  type AvatarAssetEntry,
  type AvatarManifest,
} from './manifest.js';
export { createAvatarSchemas, suggestBodyType } from './avatar.schemas.js';
export {
  AVATARS_BASE_BUCKET,
  AvatarLimitError,
  createAvatar,
  createSupabaseAvatarClient,
  deleteAvatar,
  getAvatar,
  listAvatars,
  previewAvatar,
  updateAvatar,
  type AvatarClient,
  type AvatarInsertPayload,
  type AvatarQueryResult,
  type AvatarUpdatePayload,
} from './avatar.service.js';
export { createAvatarRouter, type AvatarRouterOptions } from './avatar.routes.js';
