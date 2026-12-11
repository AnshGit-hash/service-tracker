// lib/license/state.ts
// The in-memory license state (docs/ARCHITECTURE.md P2.10.3, P2.10.5). The resolver and the guard read ONLY `licenseState()`.
// The database copy of the key is just text that is re-verified every time it is loaded: it is never trusted on its own.
//
//   boot (instrumentation.ts) ──► startLicenseMonitor(source) ──► refreshLicenseState() now and every 6 hours
//   licenseState()  ◄── in-memory result of the last verification
//
// In the SaaS edition this module is inert: `licenseState()` is `not-applicable`, the monitor never starts and nothing can
// fail at boot. In single-firm nothing here ever throws or locks the process: a bad key only changes the state, and the
// callers (guard, pages) decide what to show. Clock-rollback detection logs and flags, it never locks.

import { edition } from "@/lib/edition";
import { reportTamper } from "./tamper";
import { checkRevocation, REVOCATION_INTERVAL_MS } from "./revocation";
import { verifyLicenseText, type LicenseFailureReason, type VerifiedLicense } from "./verify";

/** Boot and re-verify period (P2.10.3). */
export const REVERIFY_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** Retry delay while the source cannot be read (for example the database is not up yet). */
export const RETRY_INTERVAL_MS = 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;

/** What the loader knows about the install. All of it is untrusted text or numbers except what verification proves. */
export interface LicenseInputs {
    /** Candidate license files (two-block text). The valid one with the highest `seq` wins. Empty = no key installed. */
    texts: string[];
    /** `installState.licenseJws`'s lid, once a license has been installed. */
    installedLid?: string | null;
    /** `installState.highestSeq`. */
    highestSeq?: number | null;
    /** `installState.lastSeenAt`, for clock sanity. */
    lastSeenAt?: Date | null;
    /** `installState.problem`: when the current problem started, so the warning window survives a restart. */
    problem?: { code: string; since: Date; seq?: number; lastMismatchAt?: Date } | null;
    /** `installState.revocation`: the last accepted answer of the monthly revocation check (P2.10.8). */
    revocation?: { lid: string; seq: number; status: "active" | "revoked" | "superseded" | "unknown"; checkedAt: Date } | null;
}

/** Where inputs come from. The default (file / `installState`) lives in `./source`; tests pass their own. */
export interface LicenseSource {
    load(): Promise<LicenseInputs>;
    /** Persist `lastSeenAt = max(old, now)`. Called only when the clock looks sane. Optional. */
    touch?(now: Date): Promise<void>;
    /** Persist (or clear, with `null`) `installState.problem`. Optional. */
    recordProblem?(problem: { code: LicenseProblem["code"]; since: Date; seq?: number } | null): Promise<void>;
    /** Raises `installState.highestSeq` (never lowers it), so a license file has a floor too (M1). Optional. */
    raiseHighestSeq?(lid: string, seq: number): Promise<void>;
    /** Remembers the last request from a wrong host (`problem.lastMismatchAt`, only moves forward). Optional. */
    noteMismatch?(at: Date): Promise<void>;
    /** First writer wins: stores `problem` unless a problem with the same code is already stored. Returns the stored `since`. */
    recordProblemOnce?(problem: { code: LicenseProblem["code"]; since: Date; seq: number }): Promise<Date>;
    /** Persist an accepted revocation answer. Optional. */
    saveRevocation?(revocation: NonNullable<LicenseInputs["revocation"]>): Promise<void>;
}

export type ClockCheck = { suspect: false } | { suspect: true; reason: "BEHIND_LAST_SEEN" | "BEFORE_ISSUED" };

/** A problem on a license that is otherwise genuine. T-173 turns it into warning-then-lockout using `problemPhase`. */
export interface LicenseProblem {
    code: "WRONG_DOMAIN" | "REVOKED" | "SUPERSEDED";
}

export interface RejectedKey {
    reason: LicenseFailureReason;
    detail?: string;
}

export type LicenseState =
    /** SaaS edition: the license code is inert. */
    | { kind: "not-applicable" }
    /** Single-firm, the first verification has not finished yet. Treat as "no entitlements". */
    | { kind: "pending" }
    /** Single-firm, a verified key. `problem` is set for a wrong domain (the key still names the entitlements during the warning window). */
    | {
          kind: "active";
          license: VerifiedLicense;
          problem: LicenseProblem | null;
          /** When `problem` started (persisted in `installState.problem`). `null` without a problem. */
          problemSince: Date | null;
          /** A request-host mismatch (WRONG_DOMAIN) stored for this license while the boot check passes: it keeps that window running across restarts. */
          hostProblemSince: Date | null;
          /** When the revocation service last answered (`null` = never), for the monthly check. */
          revocationCheckedAt: Date | null;
          /** Other keys that were loaded but refused (for the audit log and the license page). */
          rejected: RejectedKey[];
          clock: ClockCheck;
          checkedAt: Date;
      }
    /** Single-firm, no usable key: `MISSING` (none installed) or the reason the stored key(s) failed. */
    | { kind: "unlicensed"; reason: LicenseFailureReason | "MISSING"; rejected: RejectedKey[]; checkedAt: Date };

/** `now < lastSeenAt - 24 h` or `now < issuedAt - 1 day` (P2.10.3). Never locks anyone out. */
export function checkClock(now: Date, lastSeenAt: Date | null | undefined, issuedAt: string | null | undefined): ClockCheck {
    if (lastSeenAt && now.getTime() < lastSeenAt.getTime() - DAY_MS) return { suspect: true, reason: "BEHIND_LAST_SEEN" };
    if (issuedAt && now.getTime() < Date.parse(`${issuedAt}T00:00:00Z`) - DAY_MS) return { suspect: true, reason: "BEFORE_ISSUED" };
    return { suspect: false };
}

/**
 * Pure: verifies every candidate text and picks the state. Among usable keys (genuine, right firm, not older than installed;
 * a wrong domain still counts, as `problem`) the highest `seq` wins. It only chooses among the texts the source gives it, and
 * today every source (the stored key, or the license file) gives exactly one: a damaged key is therefore "unlicensed" (License
 * problem page), never a fall back to an older key. A source that returned several texts would get the highest valid one.
 */
export function computeLicenseState(inputs: LicenseInputs, now: Date, appPublicUrl: string | null | undefined): LicenseState {
    const options = { expectedEdition: "single-firm" as const, installedLid: inputs.installedLid, installedHighestSeq: inputs.highestSeq, appPublicUrl };
    const usable: { license: VerifiedLicense; problem: LicenseProblem | null }[] = [];
    const rejected: RejectedKey[] = [];
    for (const text of inputs.texts) {
        const result = verifyLicenseText(text, options);
        if (result.ok) usable.push({ license: result.license, problem: null });
        else if (result.reason === "WRONG_DOMAIN" && result.verified) usable.push({ license: result.verified, problem: { code: "WRONG_DOMAIN" } });
        else rejected.push({ reason: result.reason, detail: result.detail });
    }
    if (usable.length === 0) {
        return { kind: "unlicensed", reason: rejected[0]?.reason ?? "MISSING", rejected, checkedAt: now };
    }
    usable.sort((a, b) => b.license.payload.seq - a.license.payload.seq || Number(a.problem !== null) - Number(b.problem !== null));
    const best = usable[0];
    const answer = inputs.revocation;
    const asked = best.license.payload.revocationCheck && !!answer && answer.lid === best.license.payload.lid && answer.seq === best.license.payload.seq;
    // Only "revoked" locks. "superseded" (a newer seq exists) is a notice: install the newer key. No lockout (review N5).
    const revoked = asked && answer!.status === "revoked";
    const superseded = asked && answer!.status === "superseded";
    const problem: LicenseProblem | null = best.problem ?? (revoked ? { code: "REVOKED" } : superseded ? { code: "SUPERSEDED" } : null);
    const keepsSince = !!problem && inputs.problem?.code === problem.code;
    const lastMismatch = inputs.problem?.lastMismatchAt ?? inputs.problem?.since;
    // A request-host window clears itself after HOST_QUIET_MS without a mismatching request, once the boot check passes (review L1).
    const quiet = !!lastMismatch && now.getTime() - lastMismatch.getTime() >= HOST_QUIET_MS;
    const storedHost = !problem && inputs.problem?.code === "WRONG_DOMAIN" && inputs.problem.seq === best.license.payload.seq && !quiet ? inputs.problem.since : null;
    return {
        kind: "active",
        license: best.license,
        problem,
        problemSince: problem ? (keepsSince ? inputs.problem!.since : now) : null,
        hostProblemSince: storedHost,
        revocationCheckedAt: inputs.revocation?.lid === best.license.payload.lid ? inputs.revocation.checkedAt : null,
        rejected,
        clock: checkClock(now, inputs.lastSeenAt, best.license.payload.issuedAt),
        checkedAt: now,
    };
}

/** No mismatching request for this long clears a stored request-host problem. */
export const HOST_QUIET_MS = 72 * 60 * 60 * 1000;
const NOTE_THROTTLE_MS = 10 * 60 * 1000;

export type ProblemPhase =
    | { phase: "ok" }
    | { phase: "warning"; lockoutOn: Date }
    | { phase: "locked"; lockoutOn: Date };

/**
 * Warning-then-lockout for a license problem that started at `since` (P2.10.5): a banner for `warnDays`, then the License
 * problem page. `since` is stored by the caller (`installState.problem.since`).
 */
export function problemPhase(problem: LicenseProblem | null, since: Date | null | undefined, warnDays: number, now: Date): ProblemPhase {
    if (!problem || problem.code === "SUPERSEDED") return { phase: "ok" }; // a notice, never a lockout
    const lockoutOn = new Date((since ?? now).getTime() + warnDays * DAY_MS);
    return now.getTime() < lockoutOn.getTime() ? { phase: "warning", lockoutOn } : { phase: "locked", lockoutOn };
}

/** `updatesUntil` is informational only: the software keeps running after it (US-018). `today` is `YYYY-MM-DD`. */
export function updatesActive(license: VerifiedLicense, now: Date): boolean {
    return now.toISOString().slice(0, 10) <= license.payload.updatesUntil;
}

// ---- process-wide holder -------------------------------------------------------------------------------------------------
// Next.js bundles instrumentation and route handlers separately, so a plain module variable would exist twice. Keep the
// state on globalThis (the same approach as the cached MongoDB client).

interface Holder {
    state: LicenseState | null;
    timer: ReturnType<typeof setTimeout> | null;
    running: boolean;
}

const HOLDER_KEY = Symbol.for("smartcare.license.state");

function holder(): Holder {
    const g = globalThis as unknown as Record<symbol, Holder | undefined>;
    return (g[HOLDER_KEY] ??= { state: null, timer: null, running: false });
}

/** The current license state. SaaS: always `not-applicable`. Single-firm: `pending` until the first verification completes. */
export function licenseState(): LicenseState {
    if (edition() === "saas") return { kind: "not-applicable" };
    return holder().state ?? { kind: "pending" };
}

/** Replaces the in-memory state (tests, and an install that wants to apply a key at once). `licenseState()` ignores it in SaaS. */
export function setLicenseState(state: LicenseState): void {
    holder().state = state;
}

function logState(state: LicenseState): void {
    if (state.kind === "active") {
        const note = state.problem ? ` problem=${state.problem.code}` : "";
        console.info(`[license] active lid=${state.license.payload.lid} seq=${state.license.payload.seq}${note}`);
        if (state.clock.suspect) console.warn(`[license] tamper.detected (clock): ${state.clock.reason}`);
    } else if (state.kind === "unlicensed") {
        console.warn(`[license] unlicensed reason=${state.reason}`);
    }
}

/** Keeps `installState.problem` in step with the state, so a restart does not restart the warning window. Best effort. */
async function persistProblem(source: LicenseSource, inputs: LicenseInputs, state: LicenseState): Promise<void> {
    if (!source.recordProblem || state.kind !== "active") return;
    const stored = inputs.problem?.code ?? null;
    if (state.problem && stored !== state.problem.code) await source.recordProblem({ code: state.problem.code, since: state.problemSince!, seq: state.license.payload.seq }).catch(() => undefined);
    else if (!state.problem && stored && !state.hostProblemSince) await source.recordProblem(null).catch(() => undefined);
}

let lastNoted = 0;

/**
 * A request came from a host the license does not name: if a request-host problem is stored, remember when (throttled to one write
 * per 10 minutes), so the window can clear itself after 72 hours without a mismatch. Never throws.
 */
export async function noteHostMismatch(now: Date = new Date(), source?: LicenseSource): Promise<void> {
    const state = licenseState();
    if (state.kind !== "active" || !state.hostProblemSince || now.getTime() - lastNoted < NOTE_THROTTLE_MS) return;
    lastNoted = now.getTime();
    try {
        await (source ?? (await import("./source")).defaultLicenseSource()).noteMismatch?.(now);
    } catch {
        // best effort
    }
}

/** Test hook: forget the throttle. */
export function resetMismatchThrottle(): void {
    lastNoted = 0;
}

/**
 * Records that a request came from a host the license does not name (WRONG_DOMAIN), so the warning window survives a restart.
 * The first writer wins: `since` is never moved later, and only a newer license or a resolved problem clears it. Returns the
 * effective `since`. Also updates the in-memory state. The window is per installed license (`seq`).
 */
export async function recordProblem(code: LicenseProblem["code"], since: Date, source?: LicenseSource): Promise<Date> {
    const state = licenseState();
    if (state.kind !== "active") return since;
    const src = source ?? (await import("./source")).defaultLicenseSource();
    let effective = since;
    try {
        effective = (await src.recordProblemOnce?.({ code, since, seq: state.license.payload.seq })) ?? since;
    } catch {
        // best effort: the in-memory window still runs
    }
    const current = licenseState();
    // A boot check that ran while the database write was in flight has read the stored window itself (and may have cleared it as
    // quiet for 72 h). Writing this older answer over that newer state would bring a cleared window back, so leave it alone: the
    // next wrong-host request starts the record again if it is still needed.
    if (current === state && current.kind === "active") {
        if (current.problem?.code === code) return current.problemSince ?? effective;
        holder().state = { ...current, hostProblemSince: current.hostProblemSince && current.hostProblemSince < effective ? current.hostProblemSince : effective };
    }
    return effective;
}

/**
 * Loads and verifies once and stores the result. Single-firm only (SaaS: returns `not-applicable`, loads nothing).
 * Never throws: when the source cannot be read the previous state is kept and `null` is returned.
 */
export async function refreshLicenseState(source: LicenseSource, now: Date = new Date()): Promise<LicenseState | null> {
    if (edition() === "saas") return licenseState();
    let inputs: LicenseInputs;
    try {
        inputs = await source.load();
    } catch (error) {
        console.error(`[license] could not read the installed license: ${error instanceof Error ? error.message : "unknown error"}`);
        return null;
    }
    const state = computeLicenseState(inputs, now, process.env.APP_PUBLIC_URL);
    holder().state = state;
    logState(state);
    await persistProblem(source, inputs, state);
    if (state.kind === "active" && state.clock.suspect) await reportTamper("install", "clock", [state.clock.reason], now);
    if (state.kind === "active" && source.raiseHighestSeq) await source.raiseHighestSeq(state.license.payload.lid, state.license.payload.seq).catch(() => undefined);
    if (!(state.kind === "active" && state.clock.suspect) && source.touch) {
        await source.touch(now).catch(() => undefined); // lastSeenAt is best effort
    }
    return state;
}

/**
 * Boot hook: verifies now, then every 6 hours (retrying every minute while the source is unreadable). Idempotent and never
 * throws. The timer is unref'd so it never keeps the process alive. A no-op in the SaaS edition.
 */
export async function startLicenseMonitor(source: LicenseSource): Promise<void> {
    if (edition() === "saas") return;
    const h = holder();
    if (h.timer) clearTimeout(h.timer);
    const tick = async (): Promise<void> => {
        if (h.running) return;
        h.running = true;
        let ok = false;
        try {
            const state = await refreshLicenseState(source);
            ok = state !== null;
            if (state) await runDueRevocationCheck(source, state);
        } catch (error) {
            console.error(`[license] re-verify failed: ${error instanceof Error ? error.message : "unknown error"}`);
        } finally {
            h.running = false;
        }
        h.timer = setTimeout(() => void tick(), ok ? REVERIFY_INTERVAL_MS : RETRY_INTERVAL_MS);
        h.timer.unref?.();
    };
    await tick();
}

/** Monthly revocation check (P2.10.8), only for keys with `revocationCheck`. Any failure changes nothing. */
async function runDueRevocationCheck(source: LicenseSource, state: LicenseState): Promise<void> {
    if (state.kind !== "active" || !state.license.payload.revocationCheck || !source.saveRevocation) return;
    const now = new Date();
    if (state.revocationCheckedAt && now.getTime() - state.revocationCheckedAt.getTime() < REVOCATION_INTERVAL_MS) return;
    const answer = await checkRevocation(state.license, now);
    if (!answer) return;
    await source.saveRevocation({ lid: answer.lid, seq: answer.seq, status: answer.status, checkedAt: now });
    await refreshLicenseState(source, now);
}

/** Stops the timer and forgets the state. For tests and graceful shutdown. */
export function stopLicenseMonitor(): void {
    const h = holder();
    if (h.timer) clearTimeout(h.timer);
    h.timer = null;
    h.state = null;
    h.running = false;
}

