// components/entitlements/types.ts
// Mirrors API.md "LIC API changes" shared types. Keep in step with that section.

import type { LimitKey, ModuleKey } from "./module-keys";

export type AccessState = "active" | "grace" | "readOnly" | "blocked";
export type Edition = "saas" | "single-firm";
export type EnforcementMode = "on" | "shadow" | "off";

export interface Entitlements {
  edition: Edition;
  /** Absent for master admin, customers and service centers. */
  firmId?: string;
  version: string;
  source: "plan" | "legacy-default" | "license";
  plan?: { templateKey: string; name: string; overridden: boolean };
  modules: Record<ModuleKey, boolean>;
  limits: Record<LimitKey, number | null>;
  access: { state: AccessState; expiresOn?: string; graceEndsOn?: string; readOnlyEndsOn?: string };
  setupNeeded: ModuleKey[];
  license?: { lid: string; seq: number; updatesUntil: string; whiteLabel: boolean; problem?: { code: string; lockoutOn?: string } };
  branding: { firmName: string; logoUrl: string | null; poweredBy: boolean };
  /** How the server applies modules and limits/lifecycle. Missing => { modules: "shadow", limits: "on" }. */
  enforcement: { modules: EnforcementMode; limits: EnforcementMode };
  /** Founder impersonation session: never write-blocked by lifecycle or limits. Missing => false. */
  masterOverride: boolean;
  /** Current-period monthly service requests used, when the server sends it (employees cannot read /api/me/usage). null = unknown. */
  monthlyRequestsUsed: number | null;
  /**
   * NOT in API.md L1 yet (contract question): where the provider contact comes from.
   * Read defensively; when absent the UI shows only "Contact your provider" (no made-up details).
   */
  provider?: { name?: string | null; email?: string | null; phone?: string | null };
}

export interface Usage {
  resource: LimitKey;
  limit: number | null;
  used: number;
  period?: string;
  percent: number | null;
}

/** The provider contact the Founder saved. Every field is optional: nothing is ever invented. */
export interface ProviderContact {
  name: string | null;
  email: string | null;
  phone: string | null;
}

export const NO_PROVIDER_CONTACT: ProviderContact = { name: null, email: null, phone: null };
