// components/entitlements/types.ts
// Mirrors API.md "LIC API changes" shared types. Keep in step with that section.

import type { LimitKey, ModuleKey } from "./module-keys";

export type AccessState = "active" | "grace" | "readOnly" | "blocked";
export type Edition = "saas" | "single-firm";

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
  /**
   * NOT in API.md L1 yet (contract question): where the provider contact comes from.
   * Read defensively; when absent the UI shows PROVIDER_CONTACT_PLACEHOLDER.
   */
  provider?: { name?: string; email?: string; phone?: string };
}

export interface Usage {
  resource: LimitKey;
  limit: number | null;
  used: number;
  period?: string;
  percent: number | null;
}

export interface ProviderContact {
  name: string;
  email: string;
  phone: string;
}

/** Placeholder until the payload carries the provider (see Entitlements.provider). */
export const PROVIDER_CONTACT_PLACEHOLDER: ProviderContact = {
  name: "SmartCare support",
  email: "support@smarttcare.com",
  phone: "+91 99999 00000",
};
