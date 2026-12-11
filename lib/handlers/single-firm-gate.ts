// lib/handlers/single-firm-gate.ts
// The single-firm gates (docs/ARCHITECTURE.md P2.3.1 step 5b): "set up yet?" and "valid license?", plus the per-request host
// check. Shared by `withAuth` and `guardPublic`, so public routes (sign-up, inquiries, public pages) are gated too (review L11).
// Inert in the SaaS edition. Every check that cannot run fails closed.

import { NextResponse } from "next/server";
import { isFirmAdminRole } from "@/lib/auth/roles";
import { edition } from "@/lib/edition";
import { EntitlementError } from "@/lib/entitlements/errors";
import { logEntitlementError } from "@/lib/entitlements/fail-open";
import { hostBindingRefusal } from "@/lib/handlers/host-binding";
import { licenseState } from "@/lib/license/state";

type Role = string;

/** Paths that work before setup is complete (and, for `/api/instance` and `/api/health`, whatever the license says). */
const SETUP_OPEN_PATHS = ["/api/setup", "/api/instance", "/api/health"];
/** Paths the owner can still use while the license is invalid, so the problem can be fixed. */
const LICENSE_RECOVERY_PATHS = ["/api/license", "/api/auth"];

export const isUnder = (route: string, prefixes: string[]) => prefixes.some((prefix) => route === prefix || route.startsWith(`${prefix}/`));

type SetupCheck = () => Promise<boolean>;

// The check lives on a globalThis Symbol, like `licenseState`: Next bundles instrumentation and each route separately, so a
// module-level variable set at boot would not reach the routes. By default the real check (`isSetupComplete`, which caches:
// complete is permanent, not-complete is re-read every few seconds) is imported lazily, which also avoids an import cycle.
const SETUP_CHECK_KEY = Symbol.for("smartcare.setup.check");
type SetupHolder = { check?: SetupCheck };
const setupHolder = (): SetupHolder => ((globalThis as Record<symbol, SetupHolder>)[SETUP_CHECK_KEY] ??= {});

async function defaultSetupCheck(): Promise<boolean> {
    const { isSetupComplete } = await import("@/lib/services/setup.service");
    return isSetupComplete();
}

/** Overrides the "setup is complete" check (tests only; the gate does not need it). Returns the previous override, if any. */
export function setSetupCompleteCheck(check: SetupCheck | undefined): SetupCheck | undefined {
    const holder = setupHolder();
    const previous = holder.check;
    holder.check = check;
    return previous;
}

/** Fails closed: before setup there is no owner, so a check that cannot run must not open the API. */
async function setupIsComplete(): Promise<boolean> {
    try {
        return await (setupHolder().check ?? defaultSetupCheck)();
    } catch (error) {
        logEntitlementError("setupCheck", error);
        return false;
    }
}

export function refuse(error: EntitlementError) {
    return NextResponse.json(error.toBody(), { status: error.status });
}

/**
 * Before setup completes every API except setup, instance and health answers 503 SETUP_REQUIRED, the public ones included
 * (API.md L4). For sign-in, password reset and recovery: they must stay reachable with a bad license (the owner fixes it), so only
 * the setup gate applies. Inert in SaaS; fails closed.
 */
export async function setupGateRefusal(route: string): Promise<NextResponse | null> {
    if (edition() !== "single-firm" || isUnder(route, SETUP_OPEN_PATHS)) return null;
    return (await setupIsComplete()) ? null : refuse(new EntitlementError(503, "SETUP_REQUIRED", "This server has not been set up yet."));
}

/** `SETUP_REQUIRED` / `LICENSE_INVALID` for a single-firm request, or null. Every check that cannot run fails closed. */
export async function singleFirmGateRefusal(route: string, role: Role, headers: { get(name: string): string | null }): Promise<NextResponse | null> {
    if (edition() !== "single-firm") return null;
    try {
        if (!isUnder(route, SETUP_OPEN_PATHS) && !(await setupIsComplete())) {
            return refuse(new EntitlementError(503, "SETUP_REQUIRED", "This server has not been set up yet."));
        }
        const license = licenseState();
        if (license.kind === "unlicensed" && !isUnder(route, ["/api/instance", "/api/health"]) && !(role === "owner" && isUnder(route, LICENSE_RECOVERY_PATHS))) {
            const reason = isFirmAdminRole(role) ? { reason: license.reason } : {};
            return refuse(new EntitlementError(503, "LICENSE_INVALID", "License problem. Please contact your administrator.", reason));
        }
        const wrongHost = hostBindingRefusal(headers, route, role);
        if (wrongHost) return refuse(wrongHost);
    } catch (error) {
        // Single-firm fails closed: a gate that cannot run must not open the API (review C2).
        logEntitlementError("singleFirmGate", error, `route=${route}`);
        return refuse(licenseInvalid());
    }
    return null;
}

export function licenseInvalid(): EntitlementError {
    return new EntitlementError(503, "LICENSE_INVALID", "License problem. Please contact your administrator.");
}

