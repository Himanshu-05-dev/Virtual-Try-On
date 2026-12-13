export const DEFAULT_CONSENT_POLICY_VERSION = '2026-01';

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
