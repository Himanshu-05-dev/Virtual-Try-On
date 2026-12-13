export {
  acceptConsent,
  createSupabaseProfileClient,
  ensureProfile,
  getProfile,
  hasValidConsent,
  type ProfileClient,
  type ProfileQueryResult,
  type ProfileUpsertPayload,
} from './users.service.js';
export { createRequireConsent, type RequireConsentOptions } from './consent.middleware.js';
