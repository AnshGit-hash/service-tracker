// lib/utils/on-site.ts
// Shared urgency/scheduling helpers for the on-site service module, used by the
// engineer dashboard, admin/employee dashboards, and the details modal so the
// definition of "overdue" stays identical everywhere it's shown.

const STALE_UNASSIGNED_HOURS = 4;

export interface OnSiteUrgency {
    level: "overdue" | "urgent" | "unassigned";
    label: string;
}

/**
 * `null` when nothing needs attention. "overdue" once the scheduled visit time has
 * passed and the engineer hasn't started the visit or later stage yet. "unassigned"
 * once a ticket has sat unassigned for a while — both are dispatcher-facing signals,
 * not something an engineer caused, so this never blames the assignee.
 */
export function getOnSiteUrgency(req: any): OnSiteUrgency | null {
    if (!req) return null;
    const status = req.status;

    // Someone marked it urgent when logging it. A missed visit time is the stronger signal, so it wins below.
    const markedUrgent = req.priority === "urgent" && status !== "closed" && status !== "cancelled";

    const urgent: OnSiteUrgency = { level: "urgent", label: "Urgent" };

    if (status === "open") {
        const createdAt = req.createdAt ? new Date(req.createdAt) : null;
        if (createdAt) {
            const hoursOpen = (Date.now() - createdAt.getTime()) / (1000 * 60 * 60);
            if (hoursOpen >= STALE_UNASSIGNED_HOURS) {
                return markedUrgent ? urgent : { level: "unassigned", label: "Unassigned" };
            }
        }
        return markedUrgent ? urgent : null;
    }

    if (status === "assigned" || status === "engineer_en_route") {
        const expectedVisitAt = req.assignmentDetails?.expectedVisitAt;
        if (expectedVisitAt && new Date(expectedVisitAt).getTime() < Date.now()) {
            return { level: "overdue", label: "Overdue" };
        }
    }

    return markedUrgent ? urgent : null;
}

/**
 * "What needs attention first": overdue/urgent/unassigned first (soonest-overdue first
 * among those), then by scheduled visit time (soonest first, unscheduled last),
 * then newest-created first.
 */
export function compareOnSiteRequests(a: any, b: any): number {
    const urgencyA = getOnSiteUrgency(a);
    const urgencyB = getOnSiteUrgency(b);
    if (!!urgencyA !== !!urgencyB) return urgencyA ? -1 : 1;

    const visitA = a.assignmentDetails?.expectedVisitAt ? new Date(a.assignmentDetails.expectedVisitAt).getTime() : null;
    const visitB = b.assignmentDetails?.expectedVisitAt ? new Date(b.assignmentDetails.expectedVisitAt).getTime() : null;
    if (visitA !== null && visitB !== null) return visitA - visitB;
    if (visitA !== null) return -1;
    if (visitB !== null) return 1;

    const createdA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const createdB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    return createdB - createdA;
}

/** Statuses the office can set by hand. `awaiting_part` is set by the part-request flow, never here. */
const OFFICE_SETTABLE_STATUSES = ["open", "assigned", "engineer_en_route", "work_in_progress", "on_hold", "closed", "cancelled"] as const;

/** What the office may move a ticket to from its current status (nothing once it is closed or cancelled). */
export function getOnSiteEditableStatuses(status: string): string[] {
    if (status === "closed" || status === "cancelled") return [];
    return OFFICE_SETTABLE_STATUSES.filter((s) => s !== status);
}
