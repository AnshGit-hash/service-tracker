// lib/entitlements/templates.ts
// Built-in plan templates (docs/ARCHITECTURE.md P2.2.1, P2.2.3). They are the fallback when the `planTemplates`
// collection has no document for a key (so Legacy works before the R1 migration) and the seed source for it.

import { MODULES, MODULE_KEYS, type ModuleKey } from "@/lib/modules/registry";
import type { FirmEntitlementSource } from "./resolver";
import type { PlanTemplateSeed } from "@/lib/models/plan.model";

export const LEGACY_BASIC = "legacy-basic";
export const LEGACY_ADVANCED = "legacy-advanced";

/** 5 days grace, then 30 days read-only (Founder decisions 2026-12-10 and 2026-12-11). */
const LEGACY_LIFECYCLE = { graceDays: 5, readOnlyDays: 30 };

export function allModules(on: boolean): Record<ModuleKey, boolean> {
    return Object.fromEntries(MODULE_KEYS.map((key) => [key, on])) as Record<ModuleKey, boolean>;
}

/** Every module on except the opt-in ones, which a plan or a firm switches on by name. */
export function standardModules(): Record<ModuleKey, boolean> {
    return Object.fromEntries(MODULE_KEYS.map((key) => [key, !MODULES[key].optIn])) as Record<ModuleKey, boolean>;
}

/** Placeholder plans: every module on, nothing limited, until the Founder sets numbers from the usage report (Q3). */
function draftPlan(key: string, name: string): PlanTemplateSeed {
    return {
        key,
        name,
        description: "Draft: set by Founder later (Q3). All modules on and no limits until then.",
        system: false,
        archived: false,
        modules: standardModules(),
        limits: { employees: null, engineers: null, monthlyServiceRequests: null, products: null, storageGb: null, branches: null },
        lifecycle: { ...LEGACY_LIFECYCLE },
        version: 1,
    };
}

export const SEED_TEMPLATES: PlanTemplateSeed[] = [
    {
        key: LEGACY_BASIC,
        name: "Legacy (Basic)",
        description: "What Basic firms have today: every module, 100 service requests a month, 2 employees. WhatsApp follows the firm's own switch.",
        system: true,
        archived: false,
        modules: standardModules(),
        limits: { employees: 2, engineers: null, monthlyServiceRequests: 100, products: null, storageGb: null, branches: null },
        lifecycle: { ...LEGACY_LIFECYCLE },
        version: 1,
    },
    {
        key: LEGACY_ADVANCED,
        name: "Legacy (Advanced)",
        description: "What Advanced firms have today: every module, 200 service requests a month. WhatsApp follows the firm's own switch.",
        system: true,
        archived: false,
        modules: standardModules(),
        limits: { employees: null, engineers: null, monthlyServiceRequests: 200, products: null, storageGb: null, branches: null },
        lifecycle: { ...LEGACY_LIFECYCLE },
        version: 1,
    },
    draftPlan("basic", "Basic"),
    draftPlan("pro", "Pro"),
    draftPlan("enterprise", "Enterprise"),
];

export function isLegacyKey(key: string): boolean {
    return key === LEGACY_BASIC || key === LEGACY_ADVANCED;
}

/** The Legacy template a firm without `plan` resolves to. */
export function legacyKeyFor(firm: Pick<FirmEntitlementSource, "subscriptionTier">): string {
    return firm.subscriptionTier === "advanced" ? LEGACY_ADVANCED : LEGACY_BASIC;
}

export function builtInTemplate(key: string): PlanTemplateSeed | undefined {
    return SEED_TEMPLATES.find((template) => template.key === key);
}
