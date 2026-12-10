// lib/entitlements/guard.ts
// The decision behind `withAuth` step 6 and `guardPublic` (docs/ARCHITECTURE.md P2.3.1): which refusal, if any, applies
// to a request. The decision is a pure function; `applyEnforcement` turns it into a response according to the rollout mode.

import { NextResponse } from "next/server";
import type { EffectiveEntitlements } from "@/lib/models/entitlement.model";
import { isModuleOn } from "@/lib/modules/access";
import { MODULES, MODULE_KEYS, REGISTRY_VERSION, type ModuleKey, type Requirement, type Role } from "@/lib/modules/registry";
import { enforcementMode, limitsEnforcementMode, type EnforcementMode } from "./config";
import { AccessBlockedError, AccessReadOnlyError, FeatureDisabledError, type EntitlementError } from "./errors";

export const ENTITLEMENTS_VERSION_HEADER = "X-SC-Entitlements-Version";

/** Version string for callers that have no firm (master admin, customers, service centers): changes only with the registry. */
export const NO_FIRM_VERSION = `0.${REGISTRY_VERSION}`;

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export interface GuardInput {
    ent: EffectiveEntitlements;
    /** The role whose login roles are checked (employee, engineer, branchManager). */
    role?: Role;
    requirement?: Requirement | null;
    /** A second module the route needs on top of `requirement` (`/api/on-site/transfers/firm-stock`: branches AND stock). */
    alsoRequires?: ModuleKey | null;
    method: string;
    readOnlySafe?: boolean;
    /** Request came with a Bearer token or `X-SC-Client: mobile`. */
    mobileClient?: boolean;
    /** Impersonation session of the Founder: lifecycle is skipped, modules still apply. */
    masterOverride?: boolean;
    /** Never refuse (`/api/me/**`). */
    exempt?: boolean;
}

/** The module named in a FEATURE_DISABLED answer: the requirement itself, or the first member of an any-of. */
function moduleOfRequirement(requirement: Requirement): ModuleKey {
    return typeof requirement === "string" ? requirement : requirement.anyOf[0];
}

/** First refusal in the order of P2.3.1, or `null` to let the request through. */
export function evaluateGuard(input: GuardInput): EntitlementError | null {
    if (input.exempt) return null;
    const { ent } = input;
    if (ent.access.state === "blocked" && !input.masterOverride) return new AccessBlockedError();

    const loginModule = MODULE_KEYS.find((key) => input.role && MODULES[key].loginRoles?.includes(input.role));
    if (loginModule && !ent.modules[loginModule]) return new FeatureDisabledError(loginModule);

    if (input.requirement != null && !isModuleOn(ent, input.requirement)) {
        return new FeatureDisabledError(moduleOfRequirement(input.requirement));
    }
    if (input.alsoRequires && !ent.modules[input.alsoRequires]) return new FeatureDisabledError(input.alsoRequires);
    if (input.mobileClient && !ent.modules["mobile-app"]) return new FeatureDisabledError("mobile-app");

    if (ent.access.state === "readOnly" && !SAFE_METHODS.has(input.method.toUpperCase()) && !input.readOnlySafe && !input.masterOverride) {
        return new AccessReadOnlyError(ent.access.readOnlyEndsOn);
    }
    return null;
}

export interface GuardContext {
    firmId?: string | null;
    route: string;
    method: string;
    role?: string;
}

/** Lifecycle refusals replace the lockout production enforces today, so they follow LIMITS_ENFORCEMENT; the rest follow ENTITLEMENTS_ENFORCEMENT. */
export function modeFor(error: EntitlementError): EnforcementMode {
    return error instanceof AccessBlockedError || error instanceof AccessReadOnlyError ? limitsEnforcementMode() : enforcementMode();
}

/**
 * Applies the rollout mode to a refusal. `on`: the response to return. `shadow`: log one greppable line and return `null`
 * so the request proceeds. `off`: nothing. Grep the logs for `[entitlements] would-deny`.
 */
export function applyEnforcement(error: EntitlementError | null, context: GuardContext): NextResponse | null {
    if (!error) return null;
    const mode = modeFor(error);
    if (mode === "off") return null;
    if (mode === "shadow") {
        logWouldDeny(error, context);
        return null;
    }
    return NextResponse.json(error.toBody(), { status: error.status });
}

/** The line to grep for in the 7-day shadow review. */
export function logWouldDeny(error: EntitlementError, context: GuardContext): void {
    console.warn(
        `[entitlements] would-deny code=${error.code} firm=${context.firmId ?? "none"} route=${context.route} method=${context.method} role=${context.role ?? "none"}`,
    );
}

/** Adds `X-SC-Entitlements-Version` (opaque, equal to `entitlements.version`). Tolerates immutable responses. */
export function withVersionHeader<T extends Response>(response: T, version: string): T {
    try {
        response.headers.set(ENTITLEMENTS_VERSION_HEADER, version);
    } catch {
        // Immutable headers (a redirect or a fetch response): leave the response as it is.
    }
    return response;
}
