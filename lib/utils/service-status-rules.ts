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
 * A unit out at a service center can only come back, or the customer can be given
 * a replacement while it is away (the faulty unit then returns into replacement
 * stock). A unit that came back can be handed over, sent again (an unrepaired
 * return), taken in house, replaced or refused. Closing straight from intake is not
 * allowed: the unit goes through an in-house repair or comes back from a service
 * center first. Final statuses have no next status; reopening one is a separate
 * action, not a status pick.
 */
export const STATUS_TRANSITIONS: Readonly<Record<ServiceStatus, readonly ServiceStatus[]>> = {
  in_for_service: ["in_house_repair", "gone_for_service", "same_day_replacement", "rejected_for_service"],
  in_house_repair: ["gone_for_service", "closed", "same_day_replacement", "rejected_for_service"],
  gone_for_service: ["back_from_service", "same_day_replacement"],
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
  // Says what the unit can do instead, for the screens that cannot show the allowed statuses themselves.
  const allowed = allowedNextStatuses(from, source).map(statusLabel);
  const next = allowed.length > 0 ? ` It can be moved to: ${allowed.join(", ")}.` : "";
  return { ok: false, code: "not_allowed", reason: `A unit that is ${statusLabel(from)} cannot be moved to ${statusLabel(to)}.${next}` };
}

// --- Planning a change -------------------------------------------------------

/**
 * Closing a unit as "replaced" is recorded as a same day replacement: the faulty
 * unit stays with the firm and can still go to the service center. A close that
 * names a replacement unit from stock is a replacement too, whatever else it says.
 */
export function effectiveStatus(requested: ServiceStatus, details: Record<string, any> | undefined): ServiceStatus {
  if (
    requested === "closed" &&
    (details?.resolution === "replaced" ||
      (Array.isArray(details?.replacements) && details.replacements.length > 0) ||
      !isBlank(details?.replacementStockId))
  ) {
    return "same_day_replacement";
  }
  return requested;
}

/** A unit that is on a transport challan which has not been received back yet. */
export interface ChallanLock {
  challanNumber: string;
  challanId?: string;
  /** False while the challan is still a draft that has not been sent. */
  sent: boolean;
}

/** What staff see when they try to change a unit that is on a transport challan. */
export function challanLockMessage(serialNumber: string, lock: ChallanLock): string {
  return lock.sent
    ? `${serialNumber} is out on transport challan ${lock.challanNumber}. Receive it on the challan first, then update it here.`
    : `${serialNumber} is on transport challan ${lock.challanNumber}, which has not been sent yet. Send the challan, or remove the unit from it, first.`;
}

/**
 * What staff see when they try to correct the serial number of a unit that is on a
 * transport challan, or to take it off the service request: the challan knows the
 * unit by that serial, so it has to let go of it first.
 */
export function challanSerialLockMessage(serialNumber: string, lock: ChallanLock, action: "correct" | "remove" = "correct"): string {
  const then = action === "remove" ? "then remove it from the service request" : "then correct its serial number";
  return lock.sent
    ? `${serialNumber} is out on transport challan ${lock.challanNumber}. Receive it on the challan first, ${then}.`
    : `${serialNumber} is on transport challan ${lock.challanNumber}, which has not been sent yet. Remove it from the challan first, ${then}.`;
}

/**
 * What staff may pick for a unit right now. A unit on a transport challan moves
 * only through the challan; the one thing staff may still do is give the customer
 * a replacement.
 */
export function manualNextStatuses(current: unknown, lock?: ChallanLock | null): readonly ServiceStatus[] {
  const next = allowedNextStatuses(current, "manual");
  return lock ? next.filter((status) => status === "same_day_replacement") : next;
}

const AMOUNT_FIELDS: ReadonlyArray<[string, string]> = [
  ["outboundCourierCharge", "Courier charge"],
  ["inboundCourierCharge", "Return courier charge"],
  ["courierCharge", "Courier charge"],
  ["serviceChargeOnReturn", "Service charge"],
  ["repairCost", "Repair cost"],
  ["repairCharge", "Repair charge"],
  ["customerPayableCharge", "Payable charge"],
  ["totalAmount", "Total amount"],
  ["otherCharges", "Other charges"],
  ["amountCollectedNow", "Amount collected"],
];

function isBlank(value: unknown): boolean {
  return value === undefined || value === null || (typeof value === "string" && value.trim() === "");
}

function isAmount(value: unknown): boolean {
  if (typeof value !== "number" && typeof value !== "string") return false;
  const amount = typeof value === "number" ? value : Number(value.trim());
  return Number.isFinite(amount) && amount >= 0;
}

function hasText(value: unknown): boolean {
  return typeof value === "string" && value.trim() !== "";
}

const CARRIER_MODES: readonly string[] = ["courier", "hand_carry"];
const HANDOVER_MODES: readonly string[] = ["person", "courier"];
const PAYERS: readonly string[] = ["customer", "company"];

/**
 * Checks the values in a set of details, whatever the status: amounts, the parts
 * list, who pays and how the unit travels. A key that is absent or blank is fine;
 * nothing is required here except the name of the person when the unit is hand
 * carried. Amounts may be numbers or numeric text (an edit from the mobile app
 * sends text). Returns what is wrong, or null.
 */
export function checkDetailValues(details: Record<string, any> | undefined): string | null {
  if (details === null || typeof details !== "object" || Array.isArray(details)) {
    return "The details of the update are missing.";
  }
  for (const [field, label] of AMOUNT_FIELDS) {
    if (!isBlank(details[field]) && !isAmount(details[field])) return `${label} must be a number that is zero or more.`;
  }
  if (details.partsAndServices !== undefined && details.partsAndServices !== null) {
    if (!Array.isArray(details.partsAndServices)) return "Parts and service charges must be a list.";
    for (const part of details.partsAndServices) {
      // The mobile app opens every entry of this list as a name and a cost.
      if (part === null || typeof part !== "object" || Array.isArray(part)) return "Each part or service must have a name and a cost.";
      if (!isBlank(part.cost) && !isAmount(part.cost)) return "Each part or service cost must be a number that is zero or more.";
    }
  }
  if (!isBlank(details.chargeTo) && !PAYERS.includes(details.chargeTo)) {
    return "Choose who pays: the customer or the company.";
  }
  if (!isBlank(details.dispatchMode) && !CARRIER_MODES.includes(details.dispatchMode)) {
    return "Choose how the unit is sent: by courier or hand carry.";
  }
  if (!isBlank(details.receiveMode) && !CARRIER_MODES.includes(details.receiveMode)) {
    return "Choose how the unit came back: by courier or hand carry.";
  }
  if ((details.dispatchMode === "hand_carry" || details.receiveMode === "hand_carry") && !hasText(details.personName)) {
    return "Enter the name of the person carrying the unit.";
  }
  if (!isBlank(details.handoverMode) && !HANDOVER_MODES.includes(details.handoverMode)) {
    return "Choose who takes the product: a person or a courier.";
  }
  return null;
}

/**
 * Checks the details typed for a status before anything is saved or an OTP is
 * used. Returns what is wrong, or null. The required fields are ones both the web
 * and the mobile form send. The web form does not let them go empty; the mobile
 * form still can, and is then refused here until it gets the same checks.
 * The newer details (who pays, how the unit travels, who takes it) are checked
 * only when they are there: the mobile form does not send them.
 */
export function checkStatusDetails(
  status: ServiceStatus,
  details: Record<string, any> | undefined,
  serialNumber = ""
): string | null {
  const wrongValue = checkDetailValues(details);
  if (wrongValue) return wrongValue;
  if (!details) return "The details of the update are missing.";
  if (status === "gone_for_service" && !hasText(details.serviceCenterName)) {
    return "Choose the service center the unit is going to.";
  }
  if (status === "rejected_for_service" && !hasText(details.reason) && !hasText(details.notes) && !hasText(details.remarks)) {
    return "Give the reason the unit is rejected.";
  }
  if (status === "same_day_replacement") {
    const newSerial = Array.isArray(details.replacements) ? details.replacements[0]?.newSerial : undefined;
    if (isBlank(details.replacementStockId) && !hasText(newSerial)) {
      return "Choose the replacement unit from stock, or enter its serial number.";
    }
    if (hasText(newSerial) && serialNumber && String(newSerial).trim() === serialNumber.trim()) {
      return "The replacement unit cannot have the same serial number as the unit it replaces.";
    }
  }
  return null;
}

export interface UnitState {
  serialNumber: string;
  status: unknown;
}

export interface RequestedStatusChange {
  serialNumber: string;
  newStatus: unknown;
  details: Record<string, any>;
}

export interface PlannedStatusChange {
  /** The serial as the request asked for it. */
  serialNumber: string;
  from: ServiceStatus;
  requested: ServiceStatus;
  /** The status that is stored: differs from `requested` when a close is a replacement. */
  effective: ServiceStatus;
  details: Record<string, any>;
}

export type StatusPlanErrorCode =
  | "unknown_status"
  | "same_status"
  | "terminal"
  | "not_allowed"
  | "unknown_unit"
  | "duplicate_unit"
  | "ambiguous_unit"
  | "on_challan"
  | "invalid_details"
  | "stock_unavailable";

export interface StatusPlanError {
  serialNumber: string;
  code: StatusPlanErrorCode;
  reason: string;
}

export type StatusPlan =
  | { ok: true; changes: PlannedStatusChange[] }
  | { ok: false; errors: StatusPlanError[] };

const serialKey = (value: unknown) => String(value ?? "").trim();

/**
 * Checks a set of status changes for one RMA against the rules, before anything is
 * written: every unit exists and is named once, the move is allowed from where the
 * unit is now, a unit on a transport challan is left to the challan, and the
 * details are complete. Nothing is applied unless every change passes.
 *
 * `locks` holds the units that are on an open transport challan, by serial number.
 */
export function planStatusChanges(
  units: readonly UnitState[],
  requested: readonly RequestedStatusChange[],
  options: { source?: StatusChangeSource; locks?: ReadonlyMap<string, ChallanLock> } = {}
): StatusPlan {
  const source = options.source ?? "manual";
  const errors: StatusPlanError[] = [];
  const changes: PlannedStatusChange[] = [];
  const seen = new Set<string>();

  for (const change of requested) {
    const serialNumber = String(change?.serialNumber ?? "");
    const key = serialKey(serialNumber);
    const fail = (code: StatusPlanErrorCode, reason: string) => errors.push({ serialNumber, code, reason });

    if (seen.has(key)) {
      fail("duplicate_unit", `${serialNumber} has more than one change in this update. Keep one.`);
      continue;
    }
    seen.add(key);

    const matching = units.filter((unit) => serialKey(unit.serialNumber) === key);
    if (matching.length === 0) {
      fail("unknown_unit", `${serialNumber || "The unit"} is not on this service request.`);
      continue;
    }
    if (!isServiceStatus(change.newStatus)) {
      fail("unknown_status", `"${String(change.newStatus ?? "")}" is not a status.`);
      continue;
    }
    const details = change.details;
    const effective = effectiveStatus(change.newStatus, details);

    // Units that share a placeholder serial all move together, so they must all be in one status.
    if (matching.some((unit) => unit.status !== matching[0].status)) {
      fail(
        "ambiguous_unit",
        `More than one unit on this service request has the serial number ${serialNumber} and they are in different statuses. Correct the serial numbers first.`
      );
      continue;
    }
    let refused = false;
    for (const unit of matching) {
      const check = checkStatusChange(unit.status, effective, source);
      if (check.ok) continue;
      const lock = source === "manual" ? options.locks?.get(key) : undefined;
      if (lock && check.code === "not_allowed") fail("on_challan", challanLockMessage(serialNumber, lock));
      else fail(check.code, `${serialNumber}: ${check.reason}`);
      refused = true;
      break;
    }
    if (refused) continue;

    if (source === "manual") {
      const lock = options.locks?.get(key);
      if (lock && effective !== "same_day_replacement") {
        fail("on_challan", challanLockMessage(serialNumber, lock));
        continue;
      }
      const problem = checkStatusDetails(effective, details, serialNumber);
      if (problem) {
        fail("invalid_details", `${serialNumber}: ${problem}`);
        continue;
      }
    }

    changes.push({
      serialNumber,
      from: matching[0].status as ServiceStatus,
      requested: change.newStatus,
      effective,
      details,
    });
  }

  return errors.length > 0 ? { ok: false, errors } : { ok: true, changes };
}

// --- Undo --------------------------------------------------------------------

/** Where an undone change puts the unit back. Never a final status. */
export function statusBeforeChange(entry: { details?: Record<string, any> } | undefined): ServiceStatus {
  const from = entry?.details?.from;
  return isServiceStatus(from) && !isTerminalStatus(from) ? from : "in_for_service";
}
