// lib/entitlements/config.ts
// Build and rollout switches, read on every call so tests and a restart with a new value take effect (docs/ARCHITECTURE.md P2.3.1).

import { edition } from "@/lib/edition";
import type { Edition } from "@/lib/modules/registry";

export type EnforcementMode = "off" | "shadow" | "on";

/** `ENTITLEMENTS_ENFORCEMENT=off|shadow|on`. Unset or unknown = `shadow`: log what would be refused, refuse nothing. */
export function enforcementMode(): EnforcementMode {
    const value = process.env.ENTITLEMENTS_ENFORCEMENT?.trim().toLowerCase();
    return value === "on" || value === "off" ? value : "shadow";
}

/**
 * `LIMITS_ENFORCEMENT=on|shadow|off`. Unset or unknown = `on`. Governs the rules production already enforces today: the six plan
 * limits and the subscription lifecycle (read-only, blocked). Kept apart from `ENTITLEMENTS_ENFORCEMENT`, which only governs the
 * new module and feature gating, so the shadow week never relaxes an existing rule (review H1).
 */
export function limitsEnforcementMode(): EnforcementMode {
    const value = process.env.LIMITS_ENFORCEMENT?.trim().toLowerCase();
    return value === "shadow" || value === "off" ? value : "on";
}

/** Both switches are `off`: nothing is resolved or checked. */
export function checksDisabled(): boolean {
    return enforcementMode() === "off" && limitsEnforcementMode() === "off";
}

/** `SMARTCARE_EDITION=saas|single-firm`. Unset = `saas`. Kept under this name for existing callers; the logic lives in lib/edition.ts. */
export function currentEdition(): Edition {
    return edition();
}
