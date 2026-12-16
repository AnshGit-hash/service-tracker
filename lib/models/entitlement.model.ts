// lib/models/entitlement.model.ts
// Per-firm entitlement data and the effective view every check reads (docs/ARCHITECTURE.md P2.2).
import { ObjectId } from "mongodb";
import type { Edition, LimitKey, ModuleKey } from "@/lib/modules/registry";
import type { LifecycleConfig, LimitValues, ModuleValues } from "./plan.model";

export type AccessState = "active" | "grace" | "readOnly" | "blocked";

/** `firms.plan`: which template the firm's values came from. */
export interface FirmPlanRef {
    templateId: ObjectId;
    templateKey: string;
    templateVersion: number;
    appliedAt: Date;
    appliedBy?: ObjectId;
}

/** `firms.entitlements`: the materialized copy. Items listed in `overrides` are never changed by template edits. */
export interface FirmEntitlements {
    modules: ModuleValues;
    limits: LimitValues;
    lifecycle: LifecycleConfig;
    overrides: { modules: ModuleKey[]; limits: LimitKey[]; lifecycle: boolean };
    version: number;
    updatedAt: Date;
    updatedBy?: ObjectId;
}

export interface Access {
    state: AccessState;
    /** `YYYY-MM-DD` in the business timezone. Absent when the firm has no expiry date. */
    expiresOn?: string;
    graceEndsOn?: string;
    readOnlyEndsOn?: string;
}

/** API.md L1 `Entitlements` (single-firm `license` is added by R2). */
export interface EffectiveEntitlements {
    edition: Edition;
    firmId: string;
    version: string;
    source: "plan" | "legacy-default" | "license";
    plan?: { templateKey: string; name: string; overridden: boolean };
    modules: Record<ModuleKey, boolean>;
    limits: Record<LimitKey, number | null>;
    access: Access;
    setupNeeded: ModuleKey[];
    /** Single-firm only (API.md L1): what the verified license says. Absent in SaaS. */
    license?: { lid: string; seq: number; updatesUntil: string; whiteLabel: boolean; problem?: { code: string; lockoutOn?: string } };
    branding: { firmName: string; logoUrl: string | null; poweredBy: boolean };
}

export interface Usage {
    resource: LimitKey;
    limit: number | null;
    used: number;
    period?: string;
    percent: number | null;
}
