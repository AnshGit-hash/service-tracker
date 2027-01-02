// lib/utils/service-status-rules.ts
// One place for the RMA unit statuses: the list, which ones are final, and which
// status may follow which. Pure (no database, no React), so the server, the web
// forms and the tests all read the same rules.

import type { ServiceStatus } from "@/lib/models/serviceRequest.model";

/** Every status a unit on an RMA can be in. */
export const SERVICE_STATUSES: readonly ServiceStatus[] = [
  "in_for_service",
  "in_house_repair",
  "gone_for_service",
  "back_from_service",
  "same_day_replacement",
  "rejected_for_service",
  "closed",
];

/**
 * Final statuses: the unit has left the job (handed back, replaced or refused).
 * Reaching one needs the customer's OTP and puts the unit on the delivery challan.
 */
export const TERMINAL_STATUSES: readonly ServiceStatus[] = [
  "closed",
  "rejected_for_service",
  "same_day_replacement",
];

export function isServiceStatus(value: unknown): value is ServiceStatus {
  return typeof value === "string" && (SERVICE_STATUSES as readonly string[]).includes(value);
}

export function isTerminalStatus(value: unknown): boolean {
  return typeof value === "string" && (TERMINAL_STATUSES as readonly string[]).includes(value);
}

/**
 * Who is asking for the change.
 * - `manual`: staff picking a status in the web or mobile form.
 * - `transport_challan_dispatch`: a transport challan being marked sent.
 * - `transport_challan_receive`: a transport challan line being received.
 */
export type StatusChangeSource =
  | "manual"
  | "transport_challan_dispatch"
  | "transport_challan_receive";

/**
 * What staff may pick next, by current status.
 *
 * A unit out at a service center can only come back. A unit that came back can be
 * handed over, sent again (an unrepaired return), taken in house, replaced or
 * refused. Closing straight from intake is not allowed: the unit goes through an
 * in-house repair or comes back from a service center first. Final statuses have
 * no next status; reopening one is a separate action, not a status pick.
 */
export const STATUS_TRANSITIONS: Readonly<Record<ServiceStatus, readonly ServiceStatus[]>> = {
  in_for_service: ["in_house_repair", "gone_for_service", "same_day_replacement", "rejected_for_service"],
  in_house_repair: ["gone_for_service", "closed", "same_day_replacement", "rejected_for_service"],
  gone_for_service: ["back_from_service"],
  back_from_service: ["closed", "gone_for_service", "in_house_repair", "same_day_replacement", "rejected_for_service"],
  same_day_replacement: [],
  rejected_for_service: [],
  closed: [],
};

/**
 * Receiving a transport challan line brings a unit back even when the RMA does not
 * show it as out: the unit was never moved to "gone for service" (a line added to a
 * challan that was already sent, or a dispatch whose status write failed), or staff
 * already marked it back by hand before the line was received. The receive still
 * has to be recorded, because it carries the repair cost and the courier share.
 * Only the receive itself may do this; staff cannot pick it by hand.
 */
const RECEIVE_ONLY_TRANSITIONS: Readonly<Partial<Record<ServiceStatus, readonly ServiceStatus[]>>> = {
  in_for_service: ["back_from_service"],
  in_house_repair: ["back_from_service"],
  back_from_service: ["back_from_service"],
};

/** The statuses that may follow `current`. An unknown current status has none. */
export function allowedNextStatuses(
  current: unknown,
  source: StatusChangeSource = "manual"
): readonly ServiceStatus[] {
  if (!isServiceStatus(current)) return [];
  const base = STATUS_TRANSITIONS[current];
  if (source === "transport_challan_dispatch") {
    return base.filter((status) => status === "gone_for_service");
  }
  if (source === "transport_challan_receive") {
    const viaReceive = [...base, ...(RECEIVE_ONLY_TRANSITIONS[current] ?? [])];
    return viaReceive.filter((status) => status === "back_from_service");
  }
  return base;
}

export type StatusChangeCheck =
  | { ok: true }
  | { ok: false; code: "unknown_status" | "same_status" | "terminal" | "not_allowed"; reason: string };

const LABELS: Record<ServiceStatus, string> = {
  in_for_service: "In for Service",
  in_house_repair: "In House Repair",
  gone_for_service: "Gone for Service",
  back_from_service: "Back from Service",
  same_day_replacement: "Same Day Replacement",
  rejected_for_service: "Rejected for Service",
  closed: "Closed",
};

export function statusLabel(status: unknown): string {
  return isServiceStatus(status) ? LABELS[status] : String(status ?? "");
}

/** Says whether a unit may move from `from` to `to`, and why not when it may not. */
export function checkStatusChange(
  from: unknown,
  to: unknown,
  source: StatusChangeSource = "manual"
): StatusChangeCheck {
  if (!isServiceStatus(to)) {
    return { ok: false, code: "unknown_status", reason: `"${String(to ?? "")}" is not a status.` };
  }
  if (!isServiceStatus(from)) {
    return { ok: false, code: "unknown_status", reason: `The unit's current status "${String(from ?? "")}" is not a status.` };
  }
  if (allowedNextStatuses(from, source).includes(to)) return { ok: true };
  if (from === to) {
    return { ok: false, code: "same_status", reason: `The unit is already ${statusLabel(to)}. Edit the existing entry to correct it.` };
  }
  if (isTerminalStatus(from)) {
    return { ok: false, code: "terminal", reason: `The unit is ${statusLabel(from)}, which is final.` };
  }
  return { ok: false, code: "not_allowed", reason: `A unit that is ${statusLabel(from)} cannot be moved to ${statusLabel(to)}.` };
}
