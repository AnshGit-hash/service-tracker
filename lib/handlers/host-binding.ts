// lib/handlers/host-binding.ts
// Per-request domain binding (docs/ARCHITECTURE.md P2.10.4, P2.10.5), single-firm only, once a license is active. A request whose
// host is not in `license.domains` (and is not loopback) is a WRONG_DOMAIN problem: a warning window of `warnDays`, then
// 503 LICENSE_INVALID. This is the same warning-then-lockout rule as a wrong domain found at boot (`problemPhase`).
//
// The window starts at the boot-time `problemSince` when the monitor already recorded a WRONG_DOMAIN. Otherwise it starts at the
// first mismatching request. It is persisted by `recordProblem` (first writer wins) only when the request comes from an
// authenticated owner or firm admin, so a forged Host from anyone else cannot start a lasting window (review L1).

import { isFirmAdminRole } from "@/lib/auth/roles";
import { edition } from "@/lib/edition";
import { EntitlementError } from "@/lib/entitlements/errors";
import { ownerMayUseWhenLocked } from "@/lib/handlers/owner-open-paths";
import { requestHostOf } from "@/lib/license/install";
import { licenseState, noteHostMismatch, problemPhase, recordProblem } from "@/lib/license/state";
import { isHostAllowed } from "@/lib/license/verify";

const MAX_TRACKED_HOSTS = 50;
const DEFAULT_WARN_DAYS = 7;
const firstSeen = new Map<string, Date>();

/** Paths that stay reachable on a wrong domain, so the problem can be seen and fixed. */
const ALWAYS_OPEN = ["/api/instance", "/api/health", "/api/setup"];
const isUnder = (route: string, prefixes: string[]) => prefixes.some((prefix) => route === prefix || route.startsWith(`${prefix}/`));

/** Test hook: forget the mismatching hosts seen so far. */
export function resetHostProblems(): void {
    firstSeen.clear();
}

/**
 * The persistent window (`recordProblem`, first writer wins) starts only from an authenticated owner or firm-admin session on the
 * wrong host. A forged Host header from a customer, an employee or an unauthenticated request only runs the in-memory window of
 * that one host and never persists (review L1). A wrong host seen at boot (APP_PUBLIC_URL) is recorded by the monitor.
 */
function maybePersist(role: string, now: Date): void {
    if (isFirmAdminRole(role)) void recordProblem("WRONG_DOMAIN", now);
}

/** The refusal for this request, or null (SaaS, no active license, licensed host, loopback, inside the warning window, exempt path). */
export function hostBindingRefusal(headers: { get(name: string): string | null }, route: string, role: string, now: Date = new Date()): EntitlementError | null {
    if (edition() !== "single-firm") return null;
    const state = licenseState();
    if (state.kind !== "active") return null;
    const host = requestHostOf(headers);
    if (isHostAllowed(state.license.payload.domains, host)) return null;
    void noteHostMismatch(now); // any source: keeps a stored window alive; it clears after 72 h without one
    if (isUnder(route, ALWAYS_OPEN) || ownerMayUseWhenLocked(role, route)) return null;

    const key = (host ?? "").toLowerCase();
    let since = state.problem?.code === "WRONG_DOMAIN" ? state.problemSince : (state.hostProblemSince ?? firstSeen.get(key));
    if (!since) {
        since = now;
        if (firstSeen.size < MAX_TRACKED_HOSTS) firstSeen.set(key, now);
    }
    if (!state.hostProblemSince && state.problem?.code !== "WRONG_DOMAIN") maybePersist(role, now);
    const phase = problemPhase({ code: "WRONG_DOMAIN" }, since, state.license.payload.warnDays ?? DEFAULT_WARN_DAYS, now);
    if (phase.phase !== "locked") return null;
    const detail = isFirmAdminRole(role) ? { reason: "WRONG_DOMAIN" } : {};
    return new EntitlementError(503, "LICENSE_INVALID", "License problem. Please contact your administrator.", detail);
}
