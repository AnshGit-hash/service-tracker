// lib/entitlements/errors.ts
// Error contract of docs/ARCHITECTURE.md P2.3.8. `withAuth` and the route handlers turn these into
// `NextResponse.json(error.toBody(), { status: error.status })`.

import { LIMITS, type LimitKey, type ModuleKey } from "@/lib/modules/registry";
import type { Dependant, MissingRequirement } from "@/lib/modules/access";

export type EntitlementErrorCode =
    | "FEATURE_DISABLED"
    | "LIMIT_REACHED"
    | "ACCESS_READ_ONLY"
    | "ACCESS_BLOCKED"
    | "MODULE_DEPENDENCY"
    | "MODULE_NOT_ENABLED"
    | "EDITION_NOT_AVAILABLE"
    | "SETUP_REQUIRED"
    | "LICENSE_INVALID";

export class EntitlementError extends Error {
    constructor(
        readonly status: number,
        readonly code: EntitlementErrorCode,
        message: string,
        readonly extra: Record<string, unknown> = {},
    ) {
        super(message);
        this.name = new.target.name;
    }

    /** `{ error, code, ...details }`: the existing `{ error }` plus the stable code. */
    toBody(): { error: string; code: EntitlementErrorCode } & Record<string, unknown> {
        return { error: this.message, code: this.code, ...this.extra };
    }
}

export function isEntitlementError(value: unknown): value is EntitlementError {
    return value instanceof EntitlementError;
}

export class FeatureDisabledError extends EntitlementError {
    constructor(readonly module: ModuleKey) {
        super(403, "FEATURE_DISABLED", "This feature is not available for your organization. Please contact your administrator.", { module });
    }
}

export class LimitReachedError extends EntitlementError {
    constructor(resource: LimitKey, limit: number, usage: number) {
        super(
            403,
            "LIMIT_REACHED",
            `Your organization has reached its limit of ${limit} ${LIMITS[resource].unit}. Ask your administrator to contact the provider.`,
            { resource, limit, usage },
        );
    }
}

export class AccessReadOnlyError extends EntitlementError {
    constructor(readOnlyEndsOn?: string) {
        super(
            403,
            "ACCESS_READ_ONLY",
            "Your organization's access is read-only. You can view and export records. Please contact your administrator.",
            { readOnlyEndsOn },
        );
    }
}

export class AccessBlockedError extends EntitlementError {
    constructor() {
        super(403, "ACCESS_BLOCKED", "Your organization's access has ended. Please contact support.");
    }
}

export class ModuleDependencyError extends EntitlementError {
    constructor(missing: MissingRequirement[], dependants: Dependant[]) {
        super(422, "MODULE_DEPENDENCY", "These modules depend on each other.", { missing, dependants });
    }
}

export class ModuleNotEnabledError extends EntitlementError {
    constructor(keys: string[]) {
        super(400, "MODULE_NOT_ENABLED", "Permission for a module that is not enabled cannot be granted.", { keys });
    }
}

export class EditionNotAvailableError extends EntitlementError {
    constructor() {
        super(404, "EDITION_NOT_AVAILABLE", "Not found.");
    }
}
