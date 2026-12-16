// lib/entitlements/firm-checks.ts
// Service-level module checks (docs/ARCHITECTURE.md P2.3.4): for side effects, cross-module sub-actions and cron.

import { MODULE_KEYS, type ModuleKey } from "@/lib/modules/registry";
import { enforcementMode } from "./config";
import type { EffectiveEntitlements } from "@/lib/models/entitlement.model";
import { FeatureDisabledError } from "./errors";
import { logEntitlementError } from "./fail-open";
import { logWouldDeny } from "./guard";
import { getEntitlements } from "./resolver";

/** Cached. For automatic side effects (notifications, WhatsApp, anchors): skip silently when false. */
export async function isFirmModuleOn(firmId: string, key: ModuleKey): Promise<boolean> {
    return (await getEntitlements(firmId)).modules[key];
}

/** For a sub-action the user asked for: refuse with `403 FEATURE_DISABLED` naming the module. */
export async function assertFirmModule(firmId: string, key: ModuleKey): Promise<void> {
    if (!(await isFirmModuleOn(firmId, key))) throw new FeatureDisabledError(key);
}

/**
 * Module switches of a firm for logic that depends on them (employee permissions). Everything counts as on when the checks
 * are off or the firm cannot be found, so nothing changes for a firm the entitlements do not know.
 */
export async function firmModuleFlags(firmId: string): Promise<Record<ModuleKey, boolean>> {
    const allOn = Object.fromEntries(MODULE_KEYS.map((key) => [key, true])) as Record<ModuleKey, boolean>;
    if (enforcementMode() === "off") return allOn;
    try {
        return (await getEntitlements(firmId)).modules;
    } catch (error) {
        if (!(error instanceof Error && error.message === "Firm not found.")) logEntitlementError("firmModuleFlags", error, `firm=${firmId}`);
        return allOn;
    }
}

/** Entitlements for a service-level check, or `null` when the checks are off or the firm is unknown (then nothing is gated). */
async function entitlementsOrNull(firmId: unknown): Promise<EffectiveEntitlements | null> {
    if (enforcementMode() === "off") return null;
    try {
        return await getEntitlements(String(firmId));
    } catch (error) {
        if (!(error instanceof Error && error.message === "Firm not found.")) logEntitlementError("entitlementsOrNull", error, `firm=${firmId}`);
        return null;
    }
}

/**
 * A sub-action the user asked for that reaches into another module (P2.1.4 rule 1): refused with `403 FEATURE_DISABLED`
 * naming the target. In shadow mode the refusal is only logged. `what` names the action in the log.
 */
export async function requireModuleForAction(firmId: unknown, key: ModuleKey, what: string): Promise<void> {
    const ent = await entitlementsOrNull(firmId);
    if (!ent || ent.modules[key]) return;
    const error = new FeatureDisabledError(key);
    if (enforcementMode() === "on") throw error;
    logWouldDeny(error, { firmId: String(firmId), route: `action:${what}`, method: "WRITE" });
}

/**
 * An automatic side effect (P2.1.4 rule 2): true = go ahead. False when the module is off, so the caller skips it
 * silently. In shadow mode a skip is only logged (`[entitlements] would-skip ...`) and the effect still happens.
 */
export async function moduleAllowsSideEffect(firmId: unknown, key: ModuleKey, what: string): Promise<boolean> {
    const ent = await entitlementsOrNull(firmId);
    if (!ent || ent.modules[key]) return true;
    if (enforcementMode() === "on") return false;
    console.warn(`[entitlements] would-skip module=${key} firm=${String(firmId)} what=${what}`);
    return true;
}

/**
 * May the firm send WhatsApp from `sourceModule`? Needs M18 and the source module on and access active or grace (P2.3.4).
 * `legacyEnabled` is the firm's old `enableWhatsApp` flag: it decides when the checks are off, and in shadow mode (where a
 * difference is only logged), so Legacy firms behave exactly as before.
 */
export async function canSendFirmWhatsApp(firmId: unknown, sourceModule: ModuleKey, legacyEnabled: boolean | undefined): Promise<boolean> {
    const legacy = legacyEnabled === true;
    const ent = await entitlementsOrNull(firmId);
    if (!ent) return legacy;
    const allowed =
        ent.modules["whatsapp-notifications"] && ent.modules[sourceModule] && (ent.access.state === "active" || ent.access.state === "grace");
    if (enforcementMode() === "on") return allowed;
    if (allowed !== legacy) console.warn(`[entitlements] would-skip module=whatsapp-notifications firm=${String(firmId)} what=whatsapp:${sourceModule}`);
    return legacy;
}

/** Notification `kind` -> the module whose alerts it is. Kinds not listed (inquiry, system) belong to no module. */
export const NOTIFICATION_KIND_MODULE: Partial<Record<string, ModuleKey>> = {
    rma: "service-requests",
    onsite: "on-site",
    challan: "transport-challans",
    directStockBill: "stock",
};

/** Notification kinds a firm's users must not see because their module is off. Always empty unless checks are `on`. */
export async function hiddenNotificationKinds(firmId: unknown): Promise<string[]> {
    if (enforcementMode() !== "on") return [];
    const ent = await entitlementsOrNull(firmId);
    if (!ent) return [];
    return Object.entries(NOTIFICATION_KIND_MODULE).filter(([, key]) => !ent.modules[key!]).map(([kind]) => kind);
}
