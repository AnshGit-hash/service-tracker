// lib/entitlements/guard-public.ts
// Entitlement check for the routes that are not behind `withAuth` (docs/ARCHITECTURE.md P2.3.3): sign-in, sign-up,
// public tracking, inquiries and the webhook. Call it once the firm is known.

import type { NextResponse } from "next/server";
import { checksDisabled, currentEdition } from "./config";
import { logEntitlementError } from "./fail-open";
import { EditionNotAvailableError } from "./errors";
import { applyEnforcement, evaluateGuard } from "./guard";
import { getEntitlements } from "./resolver";
import { setupGateRefusal, singleFirmGateRefusal } from "@/lib/handlers/single-firm-gate";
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
    /** Request headers, so the single-firm host check can run too (optional: the setup and license gates need none). */
    headers?: { get(name: string): string | null };
    /**
     * `full` (default): setup and license gates, plus the host check when `headers` are given. `none`: the route already ran the gate. `setup-only`: only "set up yet?", for sign-in, password reset and license
     * recovery, which must stay reachable while the license has a problem.
     */
    gate?: "full" | "setup-only" | "none";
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
    const method = options.method ?? (options.write ? "POST" : "GET");
    const context = { firmId: options.firmId, route: options.route, method, role: options.loginRole };
    // A route that does not exist in this edition is a 404 before anything else.
    if (options.editions && !options.editions.includes(currentEdition())) {
        return applyEnforcement(new EditionNotAvailableError(), context);
    }
    // Single-firm: not set up yet, or no valid license, refuses public routes as well (review L11). Inert in SaaS.
    const apiRoute = `/api/${options.route.replace(/^\/?(api\/)?/, "")}`;
    const gate =
        options.gate === "none" ? null : options.gate === "setup-only" ? await setupGateRefusal(apiRoute) : await singleFirmGateRefusal(apiRoute, "customer", options.headers);
    if (gate) return gate;
    if (checksDisabled()) return null;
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
