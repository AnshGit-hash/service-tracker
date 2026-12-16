// components/master-admin/types.ts
// Wire types for docs/API.md "LIC API changes" L2 (master admin). Keep in step with that section.

import type { LimitKey, ModuleKey } from "@/lib/modules/registry";

export type { LimitKey, ModuleKey };
export type AccessState = "active" | "grace" | "readOnly" | "blocked";

export type ModuleFlagMap = Record<ModuleKey, boolean>;
export type LimitMap = Record<LimitKey, number | null>;
export interface Lifecycle {
  graceDays: number;
  readOnlyDays: number;
}

export interface AccessInfo {
  state: AccessState;
  expiresOn?: string;
  graceEndsOn?: string;
  readOnlyEndsOn?: string;
}

export interface PlanTemplate {
  id: string;
  key: string;
  name: string;
  description?: string;
  system: boolean;
  archived: boolean;
  version: number;
  modules: ModuleFlagMap;
  limits: LimitMap;
  lifecycle: Lifecycle;
  firmCount: number;
  firmsWithOverrides: number;
}

export interface PlanInput {
  key: string;
  name: string;
  description?: string;
  modules: ModuleFlagMap;
  limits: LimitMap;
  lifecycle: Lifecycle;
}

export type PlanApplyTo = "new-only" | "firms-on-template";

export interface PlanUpdateInput {
  name?: string;
  description?: string;
  modules?: ModuleFlagMap;
  limits?: LimitMap;
  lifecycle?: Lifecycle;
  applyTo: PlanApplyTo;
  note?: string;
}

export interface PlanImpact {
  firmCount: number;
  firmsAffected: number;
  firmsSkippedItems: { firmId: string; name: string; items: string[] }[];
}

/** One row of GET /api/master-admin/firms: existing fields plus the L2 additive ones. */
export interface FirmSummary {
  id: string;
  name: string;
  address?: string;
  phone?: string;
  email?: string;
  website?: string;
  type?: string;
  registrationDate?: string;
  employeeCount?: number;
  adminName?: string;
  subscriptionTier: "basic" | "advanced";
  subscriptionStatus: "active" | "inactive" | "trialing" | "past_due" | "pending";
  subscriptionExpiryDate?: string;
  enableWhatsApp?: boolean;
  accessibleTallyCollections?: string[];
  // L2 additions (defaulted by the client when an older server omits them)
  plan: { templateKey: string; name: string };
  modulesOn: number;
  modulesTotal: number;
  overridden: boolean;
  access: AccessInfo;
  limitAlerts: number;
}

export interface UsageRow {
  resource: LimitKey;
  limit: number | null;
  used: number;
  percent: number | null;
}

export interface FirmEntitlements {
  firmId: string;
  plan: { templateId: string; templateKey: string; name: string; templateVersion: number };
  modules: ModuleFlagMap;
  limits: LimitMap;
  lifecycle: Lifecycle;
  overrides: { modules: ModuleKey[]; limits: LimitKey[]; lifecycle: boolean };
  /** Template values of the overridden items only. */
  templateValues: { modules?: Partial<Record<ModuleKey, boolean>>; limits?: Partial<Record<LimitKey, number | null>>; lifecycle?: Lifecycle };
  usage: UsageRow[];
  access: AccessInfo;
  version: number;
}

export interface EntitlementsPatch {
  modules?: Partial<Record<ModuleKey, boolean>>;
  limits?: Partial<Record<LimitKey, number | null>>;
  lifecycle?: Lifecycle;
  clearOverrides?: { modules?: ModuleKey[]; limits?: LimitKey[]; lifecycle?: boolean };
  note?: string;
  internalNote?: string;
  expectedVersion?: number;
}

export interface LegacyExpiryUser {
  id: string;
  name: string;
  role: string;
  email: string | null;
}

export interface FirmAccess {
  access: AccessInfo;
  legacyExpiryDeactivation: { detectedAt: string | null; users: LegacyExpiryUser[] } | null;
}

/** A service-center user who is switched off (GET /api/master-admin/service-centers/[id]/users). */
export interface ServiceCenterUser {
  id: string;
  name: string;
  role: string;
  email: string | null;
  phone: string | null;
}

export interface RenewalInput {
  expiryDate: string | null;
  note?: string;
  reactivateUserIds?: string[];
}

/** System actors (migration, license) have `id: null`, `role: "system"` and a name like "system:migration". */
export type AuditActor = { id: string | null; name: string; role: string };

/** Mirrors `AuditEntry` of lib/services/entitlementAudit.service.ts. */
export interface AuditEntry {
  id: string;
  at: string;
  actor: AuditActor;
  firmId: string | null;
  firmName: string | null;
  /** Backend `AuditAction`: module.set, limit.set, lifecycle.set, template.*, expiry.set, provider.set, ... */
  action: string;
  /** module.set / limit.set: the key; lifecycle.set: "lifecycle"; template.*: the template key; expiry.set: "subscriptionExpiryDate". */
  item: string;
  before: unknown;
  after: unknown;
  note: string | null;
  internalNote?: string | null;
  source: string;
}

export interface AuditQuery {
  firmId?: string;
  actorId?: string;
  action?: string;
  from?: string;
  to?: string;
  limit?: number;
  cursor?: string;
}

export interface LimitAlert {
  firmId: string;
  firmName: string;
  resource: LimitKey;
  threshold: number;
  period?: string;
  at: string;
  read: boolean;
}

export interface ProviderContact {
  name: string;
  email: string | null;
  phone: string | null;
}

/** GET returns `provider: null` until the Founder has saved one. */
export interface ProviderSetting {
  provider: ProviderContact | null;
  updatedAt: string | null;
}

/** Body of a 422 MODULE_DEPENDENCY response (API.md L2). `requires`/`requiredBy` are read defensively. */
export interface DependencyErrorBody {
  error?: string;
  code: "MODULE_DEPENDENCY";
  /** `requires` is a module key or `{ anyOf: [...] }` (lib/modules Requirement). */
  missing: { module: string; requires: unknown }[];
  dependants: { module?: string; requiredBy?: string[]; dependants?: string[] }[];
}

/** Sent to the /subscription adapter; omitted fields are left alone by the server. */
export interface TallySettingsInput {
  accessibleTallyCollections: string[];
}
