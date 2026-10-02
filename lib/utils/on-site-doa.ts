import type { DoaStatus } from "@/lib/models/onSiteRequest.model";

/**
 * DOA ("dead on arrival") helpers for on-site jobs. Pure functions, shared by the
 * server and the web screens.
 *
 *   engineer: asks for a replacement unit ─▶ ticket goes to "doa"
 *   office:   approves (picks the unit) or rejects
 *   engineer: hands the unit over and closes the job with the customer's OTP
 */

export const ACTIVE_DOA_STATUSES: DoaStatus[] = ["requested", "approved"];

export const DOA_STATUS_LABELS: Record<DoaStatus, string> = {
    requested: "Waiting for approval",
    approved: "Approved",
    rejected: "Rejected",
    cancelled: "Cancelled",
    delivered: "Replacement handed over",
};

type DoaLike = { status: DoaStatus };

/** The DOA request that is still open (waiting for approval, or approved and not yet handed over). */
export function activeDoa<T extends DoaLike>(request: { doaRequests?: T[] | null }): T | undefined {
    return (request.doaRequests ?? []).find((d) => ACTIVE_DOA_STATUSES.includes(d.status));
}

/** The approved DOA request whose replacement unit the engineer is about to hand over. */
export function approvedDoa<T extends DoaLike>(request: { doaRequests?: T[] | null }): T | undefined {
    return (request.doaRequests ?? []).find((d) => d.status === "approved");
}

/** The DOA that finished the job, if any. */
export function deliveredDoa<T extends DoaLike>(request: { doaRequests?: T[] | null }): T | undefined {
    return (request.doaRequests ?? []).find((d) => d.status === "delivered");
}

export const normSerial = (value: unknown): string => String(value ?? "").trim().toLowerCase();
