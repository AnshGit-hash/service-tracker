"use client";

// components/owner/license-notices.tsx
// Two banners from GET /api/license for the owner (docs/API.md L4):
//  - hostProblemSince: the app is being opened at a web address the license does not name. Shows when the warning started and when
//    the app will lock (start + warnDays, default 7).
//  - recoveryNotice: the owner sign-in was reset with a recovery code. Dismissible for this browser session.

import { useEffect, useState, useSyncExternalStore } from "react";
import { AlertTriangle, ShieldAlert, X } from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { licenseApi, type LicenseView } from "@/components/license/api";

export const DEFAULT_WARN_DAYS = 7;
const DAY_MS = 86_400_000;

function dateText(d: Date): string {
    return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}
function dateTimeText(d: Date): string {
    return `${dateText(d)} at ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
}

export interface HostWarning { startedText: string; lockText: string; lockDate: Date; locked: boolean }

/** The warning's wording inputs, or null when there is no host problem (or the date is unreadable). */
export function hostWarning(since: string | null | undefined, warnDays: number | null | undefined, now: Date = new Date()): HostWarning | null {
    if (!since) return null;
    const start = new Date(since);
    if (Number.isNaN(start.getTime())) return null;
    const days = typeof warnDays === "number" && warnDays > 0 ? warnDays : DEFAULT_WARN_DAYS;
    const lockDate = new Date(start.getTime() + days * DAY_MS);
    return { startedText: dateText(start), lockText: dateText(lockDate), lockDate, locked: lockDate.getTime() <= now.getTime() };
}

export function recoveryText(at: string | null | undefined): string | null {
    if (!at) return null;
    const d = new Date(at);
    return Number.isNaN(d.getTime()) ? null : dateTimeText(d);
}

export const SUPERSEDED_TEXT = "A newer license key exists for this install. Paste it on the License page.";
export const CLOCK_TEXT = "The server's clock looks wrong, so please check the server time. Nothing is locked because of this.";

/** Which of the always-on notices apply to this view (the recovery banner is separate: it can be dismissed). */
export function noticeFlags(view: Pick<LicenseView, "problem" | "clock"> | null | undefined): { superseded: boolean; clock: boolean } {
    return { superseded: view?.problem?.code === "SUPERSEDED", clock: view?.clock?.suspect === true };
}

const dismissKey = (at: string) => `sc_recovery_notice_dismissed:${at}`;

/** The banners for an already-loaded license view. */
export function LicenseNotices({ view, inline = false, role = "owner" }: { view: Pick<LicenseView, "hostProblemSince" | "recoveryNotice" | "warnDays" | "problem" | "clock"> | null; inline?: boolean; role?: string }) {
    // Session storage is read through useSyncExternalStore: the server snapshot is "not dismissed", the client reads storage.
    const [justDismissed, setDismissed] = useState<string | null>(null);
    const at = view?.recoveryNotice?.at ?? null;
    const stored = useSyncExternalStore(
        () => () => undefined,
        () => { try { return at && sessionStorage.getItem(dismissKey(at)) ? at : null; } catch { return null; } },
        () => null,
    );
    const dismissed = justDismissed === at && at ? at : stored;
    if (!view) return null;
    const host = hostWarning(view.hostProblemSince, view.warnDays);
    const when = recoveryText(at);
    const isOwner = role === "owner";
    const showRecovery = isOwner && !!when && dismissed !== at;
    const flags = noticeFlags(view);
    // The license page already explains a superseded key in its own notice.
    const showSuperseded = flags.superseded && !inline;
    if (!host && !showRecovery && !showSuperseded && !flags.clock) return null;

    return (
        <div className={inline ? "space-y-2" : "space-y-2 px-4 sm:px-6 lg:px-8 pt-4"} data-testid="license-notices">
            {host && (
                <div role="alert" className="flex items-start gap-3 rounded-md border border-yellow-700 bg-yellow-950/40 p-3 text-sm text-yellow-100" data-testid="host-warning">
                    <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
                    <p>
                        SmartCare is being opened at a web address that is not on your license. This started on {host.startedText}.{" "}
                        {host.locked
                            ? "The app is due to lock now unless this is fixed."
                            : `If it is not fixed, the app will lock on ${host.lockText}.`}{" "}
                        Open it at the licensed address, or contact your provider.
                    </p>
                </div>
            )}
            {showSuperseded && (
                <div role="status" className="flex items-start gap-3 rounded-md border border-blue-800 bg-blue-950/40 p-3 text-sm text-blue-100" data-testid="superseded-notice">
                    <ShieldAlert className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
                    <p>{isOwner ? SUPERSEDED_TEXT : "A newer license key exists for this install. Ask the owner to paste it on the License page."}</p>
                </div>
            )}
            {flags.clock && (
                <div role="alert" className="flex items-start gap-3 rounded-md border border-yellow-700 bg-yellow-950/40 p-3 text-sm text-yellow-100" data-testid="clock-warning">
                    <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
                    <p>{CLOCK_TEXT}</p>
                </div>
            )}
            {showRecovery && at && (
                <div role="status" className="flex items-start gap-3 rounded-md border border-blue-800 bg-blue-950/40 p-3 text-sm text-blue-100" data-testid="recovery-notice">
                    <ShieldAlert className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
                    <p className="flex-1">
                        The owner sign-in was reset with a recovery code on {when}. If you did not expect this, contact your provider.
                    </p>
                    <button
                        type="button" aria-label="Dismiss this notice" className="shrink-0 rounded p-1 hover:bg-blue-900/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-300"
                        onClick={() => { try { sessionStorage.setItem(dismissKey(at), "1"); } catch { /* private mode */ } setDismissed(at); }}
                    >
                        <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                </div>
            )}
        </div>
    );
}

/** Loads the license by itself (owner dashboard). Stays silent when the call fails: the banners are extra, not the page. */
export function OwnerLicenseNotices() {
    const { user } = useAuth();
    const [view, setView] = useState<LicenseView | null>(null);
    useEffect(() => {
        let live = true;
        void licenseApi.get().then((r) => { if (live && r.ok) setView(r.data); });
        return () => { live = false; };
    }, []);
    return <LicenseNotices view={view} role={user?.role} />;
}
