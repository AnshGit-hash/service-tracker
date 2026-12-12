// lib/entitlements/guard-public.ts
// Entitlement check for the routes that are not behind `withAuth` (docs/ARCHITECTURE.md P2.3.3): sign-in, sign-up,
// public tracking, inquiries and the webhook. Call it once the firm is known.

import type { NextResponse } from "next/server";
import { checksDisabled, currentEdition } from "./config";
import { logEntitlementError } from "./fail-open";
import { EditionNotAvailableError } from "./errors";
import { applyEnforcement, evaluateGuard } from "./guard";
import { getEntitlements } from "./resolver";
import type { Edition, Requirement, Role } from "@/lib/modules/registry";

export interface GuardPublicOptions {
    /** Firm the request is about. Absent or unknown = nothing to check. */
    firmId?: string | null;
    route: string;
    method?: string;
    module?: Requirement | null;
    editions?: Edition[];
    /** The account that is signing in: its login-role module (employees, engineers, branches) must be on. */
    loginRole?: Role;
    /** The request came from the mobile app (`X-SC-Client: mobile/*`). */
    mobileClient?: boolean;
    /** The request changes data (refused in read-only). */
    write?: boolean;
}

/** `X-SC-Client: mobile/<version>` sent by the new app. */
export function isMobileClientHeader(value: string | null | undefined): boolean {
    return !!value && value.toLowerCase().startsWith("mobile");
}

/**
 * Returns the response to send (`403/404` with the P2.3.8 body) or `null` to carry on. Never changes any data.
 * In `shadow` mode a refusal is only logged, in `off` mode nothing is checked.
 */
export async function guardPublic(options: GuardPublicOptions): Promise<NextResponse | null> {
    if (checksDisabled()) return null;
    const method = options.method ?? (options.write ? "POST" : "GET");
    const context = { firmId: options.firmId, route: options.route, method, role: options.loginRole };
    if (options.editions && !options.editions.includes(currentEdition())) {
        return applyEnforcement(new EditionNotAvailableError(), context);
    }
    if (!options.firmId) return null;
    let ent;
    try {
        ent = await getEntitlements(options.firmId);
    } catch (error) {
        if (!(error instanceof Error && error.message === "Firm not found.")) logEntitlementError("guardPublic", error, `firm=${options.firmId} route=${options.route}`);
        return null;
    }
    return applyEnforcement(
        evaluateGuard({
            ent,
            role: options.loginRole,
            requirement: options.module,
            method,
            mobileClient: options.mobileClient,
        }),
        context,
    );
}
