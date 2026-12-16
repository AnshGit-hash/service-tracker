// lib/entitlements/config.ts
// Build and rollout switches, read on every call so tests and a restart with a new value take effect (docs/ARCHITECTURE.md P2.3.1).

import { edition } from "@/lib/edition";
import type { Edition } from "@/lib/modules/registry";

export type EnforcementMode = "off" | "shadow" | "on";

let loggedOverride = false;

/**
 * A single-firm install owns its .env, so enforcement can never be configurable there: the edition is a build fact and both
 * modes are always `on`. The environment variable is ignored; one line is logged if it tried to say otherwise (review C1).
 */
function forcedOn(name: string, value: string | undefined): boolean {
    if (edition() !== "single-firm") return false;
    const given = value?.trim().toLowerCase();
    if (given && given !== "on" && !loggedOverride) {
        loggedOverride = true;
        console.warn(`[license] tamper.detected (env): ${name}=${given} is ignored in a single-firm install; enforcement is always on`);
    }
    return true;
}

/** `ENTITLEMENTS_ENFORCEMENT=off|shadow|on`. Unset or unknown = `shadow`: log what would be refused, refuse nothing. */
export function enforcementMode(): EnforcementMode {
    if (forcedOn("ENTITLEMENTS_ENFORCEMENT", process.env.ENTITLEMENTS_ENFORCEMENT)) return "on";
    const value = process.env.ENTITLEMENTS_ENFORCEMENT?.trim().toLowerCase();
    return value === "on" || value === "off" ? value : "shadow";
}

/**
 * `LIMITS_ENFORCEMENT=on|shadow|off`. Unset or unknown = `on`. Governs the rules production already enforces today: the six plan
 * limits and the subscription lifecycle (read-only, blocked). Kept apart from `ENTITLEMENTS_ENFORCEMENT`, which only governs the
 * new module and feature gating, so the shadow week never relaxes an existing rule (review H1).
 */
export function limitsEnforcementMode(): EnforcementMode {
    if (forcedOn("LIMITS_ENFORCEMENT", process.env.LIMITS_ENFORCEMENT)) return "on";
    const value = process.env.LIMITS_ENFORCEMENT?.trim().toLowerCase();
    return value === "shadow" || value === "off" ? value : "on";
}

/** Both switches are `off`: nothing is resolved or checked. Never true in single-firm. */
export function checksDisabled(): boolean {
    if (edition() === "single-firm") return false;
    return enforcementMode() === "off" && limitsEnforcementMode() === "off";
}

/** `SMARTCARE_EDITION=saas|single-firm`. Unset = `saas`. Kept under this name for existing callers; the logic lives in lib/edition.ts. */
export function currentEdition(): Edition {
    return edition();
}
