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

export const ON_SITE_STATUS_LABELS: Record<string, string> = {
    open: "Open",
    assigned: "Assigned",
    engineer_en_route: "Engineer En Route",
    work_in_progress: "Work In Progress",
    on_hold: "On Hold",
    awaiting_part: "Awaiting Part",
    doa: "DOA",
    closed: "Closed",
    cancelled: "Cancelled",
};

export const FIRM_GROUP_KEY = "firm";
export const UNROUTED_GROUP_KEY = "unrouted";
export const NO_ENGINEER_KEY = "none";

export interface TicketEngineerGroup {
    key: string;
    engineerName: string;
    tickets: any[];
    open: number;
    closed: number;
}

export interface TicketCenterGroup {
    key: string;
    name: string;
    kind: "center" | "firm" | "unrouted";
    engineers: TicketEngineerGroup[];
    total: number;
    open: number;
    closed: number;
}

const isDone = (status: string) => status === "closed" || status === "cancelled";

/**
 * Who a ticket belongs to for grouping. A closed ticket stays with whoever fulfilled it (the
 * `fulfilledBy` snapshot), even if the engineer or center was later removed; otherwise it
 * follows its current center and engineer.
 */
export function ticketOwner(req: any): { branchId: string | null; branchName: string | null; engineerId: string | null; engineerName: string | null } {
    const f = req?.fulfilledBy;
    if (req?.status === "closed" && f) {
        return {
            branchId: f.branchId ? String(f.branchId) : null,
            branchName: f.branchName ?? req.branchName ?? null,
            engineerId: f.engineerId ? String(f.engineerId) : null,
            engineerName: f.engineerName ?? null,
        };
    }
    const name = req?.assignedEngineerName;
    return {
        branchId: req?.branchId ? String(req.branchId) : null,
        branchName: req?.branchName ?? null,
        engineerId: req?.assignedEngineerId ? String(req.assignedEngineerId) : null,
        engineerName: name && name !== "Unassigned" ? name : null,
    };
}

/**
 * Service center -> engineer grouping of on-site tickets. Centers come first (A-Z), then the
 * firm's own engineers, then tickets that have not been routed anywhere yet. Inside a group the
 * incoming order is kept, so sort before calling.
 */
export function groupTicketsByCenterAndEngineer(requests: any[]): TicketCenterGroup[] {
    const centers = new Map<string, TicketCenterGroup>();

    for (const req of requests) {
        const owner = ticketOwner(req);
        let key: string;
        let name: string;
        let kind: TicketCenterGroup["kind"];
        if (owner.branchId) {
            key = owner.branchId;
            name = owner.branchName || "Service center";
            kind = "center";
        } else if (owner.engineerId || owner.engineerName || req.status === "closed" || req.status === "cancelled") {
            key = FIRM_GROUP_KEY;
            name = "Firm (own engineers)";
            kind = "firm";
        } else {
            key = UNROUTED_GROUP_KEY;
            name = "Not assigned yet";
            kind = "unrouted";
        }

        let center = centers.get(key);
        if (!center) {
            center = { key, name, kind, engineers: [], total: 0, open: 0, closed: 0 };
            centers.set(key, center);
        }

        const engineerKey = owner.engineerId || (owner.engineerName ? `name:${owner.engineerName}` : NO_ENGINEER_KEY);
        let engineer = center.engineers.find((e) => e.key === engineerKey);
        if (!engineer) {
            engineer = { key: engineerKey, engineerName: owner.engineerName || "No engineer yet", tickets: [], open: 0, closed: 0 };
            center.engineers.push(engineer);
        }
        engineer.tickets.push(req);
        center.total++;
        if (req.status === "closed") { engineer.closed++; center.closed++; }
        else if (!isDone(req.status)) { engineer.open++; center.open++; }
    }

    const rank = (g: TicketCenterGroup) => (g.kind === "center" ? 0 : g.kind === "firm" ? 1 : 2);
    const groups = Array.from(centers.values()).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
    for (const g of groups) {
        g.engineers.sort((a, b) => {
            if ((a.key === NO_ENGINEER_KEY) !== (b.key === NO_ENGINEER_KEY)) return a.key === NO_ENGINEER_KEY ? 1 : -1;
            return a.engineerName.localeCompare(b.engineerName);
        });
    }
    return groups;
}
