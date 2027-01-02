// tests/unit/helpers/legacy-charges.ts
// The charge calculation as it was before the status forms changed (step 3):
// `git show HEAD:lib/utils/service-charges.ts` at f4aa9c4, unchanged below this note.
// The tests run old RMAs through this and through the current calculation and
// require the same amounts. Do not edit it.

// lib/utils/service-charges.ts
// What the customer owes on an RMA. Nothing is stored as a bill: the amounts are
// read from the status history every time, by the one calculation in this file.
// The balance on screen, the delivery challan, the Excel export and the mobile app
// all use it, so they cannot show different totals.

import { TERMINAL_STATUSES } from "@/lib/utils/service-status-rules";

export type PaymentMode =
  | "cash"
  | "upi"
  | "card"
  | "bank_transfer"
  | "cheque"
  | "other";

export interface ServicePaymentRecord {
  _id?: any;
  amount: number;
  paymentMode: PaymentMode;
  paymentReference?: string;
  notes?: string;
  collectedAt: Date | string;
  collectedByUserId?: any;
  collectedByName?: string;
}

/** Reads an amount from a stored value. Anything that is not a plain amount is 0. */
export function parseAmount(value: unknown): number {
  if (value == null || value === "") return 0;
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const str = String(value).trim();
  // A value with any letter in it is a note or an identifier (e.g. a serial
  // number typed into the wrong field), never a real amount — stripping
  // non-digit characters from it and parsing what's left would silently
  // turn that text into a huge fake charge. Treat it as 0 instead.
  if (/[a-zA-Z]/.test(str)) return 0;
  const parsed = Number(str.replace(/[^\d.-]/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

const toNumber = parseAmount;

/** Split `total` across `count` rows in paise so shares always sum exactly. */
export function allocateEvenly(total: number, count: number): number[] {
  if (count <= 0) return [];
  const cents = Math.round(Math.max(0, toNumber(total)) * 100);
  const base = Math.floor(cents / count);
  const remainder = cents % count;
  return Array.from({ length: count }, (_, i) => (base + (i < remainder ? 1 : 0)) / 100);
}

// --- Which history rows count ------------------------------------------------

/** The history form saves flags back as text, so "true" means true as well. */
function isFlagSet(value: unknown): boolean {
  return value === true || (typeof value === "string" && value.trim().toLowerCase() === "true");
}

/** A row that was reversed or voided no longer counts for anything. */
export function isLiveUpdate(update: any): boolean {
  const details = update?.details || {};
  return !isFlagSet(details.reversed) && !isFlagSet(details.voided);
}

function timeOf(value: unknown): number {
  const time = new Date(value as any).getTime();
  return Number.isFinite(time) ? time : 0;
}

/**
 * History rows, newest first. Rows saved together share one timestamp, so on a
 * tie the row written later (further down the stored list) is the newer one.
 */
function newestFirst(statusUpdates: any[]): Array<{ update: any; index: number }> {
  return statusUpdates
    .map((update, index) => ({ update, index, time: timeOf(update?.updatedAt) }))
    .sort((a, b) => b.time - a.time || b.index - a.index)
    .map(({ update, index }) => ({ update, index }));
}

/**
 * Rows are grouped by the unit they name; a row that names no unit stands alone.
 * Units, row ids and list positions get separate key spaces so they can never collide.
 */
function unitKeyOf(update: any, index: number): string {
  const item = update?.details?.item;
  if (item) return `unit:${String(item)}`;
  return update?._id ? `id:${String(update._id)}` : `index:${index}`;
}

/** The newest live row per unit among the rows that `matches`, newest first. */
function latestLivePerUnit(statusUpdates: any[] | undefined, matches: (update: any) => boolean): any[] {
  if (!Array.isArray(statusUpdates)) return [];
  const byUnit = new Map<string, any>();
  for (const { update, index } of newestFirst(statusUpdates)) {
    if (!update || !isLiveUpdate(update) || !matches(update)) continue;
    const key = unitKeyOf(update, index);
    if (!byUnit.has(key)) byUnit.set(key, update);
  }
  return Array.from(byUnit.values());
}

/**
 * Reversing a transport challan receive puts the unit back to "gone for service"
 * with a new history row that only records the reversal. It says nothing about the
 * dispatch, so it must not stand in for the row that does.
 */
function isReceiveReversalRow(update: any): boolean {
  const details = update?.details;
  if (!details || typeof details !== "object") return false;
  return "reversalOfReceiveAt" in details || "reversalReason" in details;
}

function isDispatchRow(update: any): boolean {
  return update?.status === "gone_for_service" && !isReceiveReversalRow(update);
}

/**
 * Outbound (dispatch) courier charge, latest entry per item — never summed across
 * entries. An item can pick up more than one `gone_for_service` entry over its life
 * (staff re-recording the same status — e.g. correcting a mistake, or the app's only
 * form of "revert" for an item's status, which is just picking the earlier status
 * again), and each one carries forward the last-known charge as an editable default.
 * If that were summed instead of taking the latest, every re-record would inflate the
 * customer's bill. A terminal/replaced item's dispatch charge is instead recorded via
 * an `informationUpdated` entry (see transportChallan.service.ts) since it never
 * passes through `gone_for_service` — that's included here too, same latest-wins rule.
 */
function isOutboundChargeRow(update: any): boolean {
  if (isDispatchRow(update)) return true;
  return (
    update?.status === "informationUpdated" &&
    toNumber(update?.details?.outboundCourierCharge) > 0
  );
}

/**
 * A unit that is already closed or replaced never goes to "back from service":
 * the transport challan posts its return charges as an `informationUpdated` row.
 */
function isTerminalReceiveChargeRow(update: any): boolean {
  if (update?.status !== "informationUpdated") return false;
  const details = update.details || {};
  return (
    toNumber(details.inboundCourierCharge ?? details.courierCharge) > 0 ||
    toNumber(details.serviceChargeOnReturn ?? details.repairCost) > 0
  );
}

function inboundCourierOf(details: Record<string, any>): number {
  return toNumber(details.inboundCourierCharge ?? details.courierCharge);
}

// finalEstimate is a free-text notes field ("Final Estimate Notes" in the UI) —
// it must never be read as a charge amount, even via parseAmount's own safety net.
function returnServiceChargeOf(details: Record<string, any>): number {
  return toNumber(details.serviceChargeOnReturn ?? details.repairCost);
}

// --- The calculation ---------------------------------------------------------

export type ChargeGroup = "service" | "courier" | "other";

export type ChargeKind =
  | "outbound_courier"
  | "return_courier"
  | "return_service"
  | "closing_payable"
  | "closing_parts"
  | "closing_other"
  | "intake_estimate"
  | "intake_overall";

/** One amount on the customer's bill and the history row it came from. */
export interface ChargeLine {
  /** Serial of the unit, or "" when the amount is for the whole RMA or the row names no unit. */
  serial: string;
  kind: ChargeKind;
  group: ChargeGroup;
  amount: number;
  /** Status of the history row the amount was read from; absent for intake estimates. */
  sourceStatus?: string;
  sourceUpdateId?: string;
}

export interface ChargeSummary {
  /** Every non-zero amount that makes up the totals below. */
  lines: ChargeLine[];
  serviceCharge: number;
  courierCharge: number;
  otherCharges: number;
  amountDue: number;
  /** True when no service charge is recorded yet and the intake estimate is billed instead. */
  usedIntakeEstimate: boolean;
  /** The history rows the amounts were read from (details objects, newest first). */
  sources: {
    outbound: Record<string, any>[];
    returned: Record<string, any>[];
    terminalReceive: Record<string, any>[];
    closing: Record<string, any>[];
  };
}

/**
 * Works out what the customer owes for an RMA from its history.
 * - Courier: the dispatch charge and the return charge of each unit.
 * - Service: the service center's charge on return plus the charges typed at close.
 *   While none of those is recorded, the intake estimate (per unit + overall) is billed.
 * Per unit and per kind of row, only the newest live row counts.
 */
export function computeCharges(serviceRequest: any): ChargeSummary {
  const statusUpdates: any[] = Array.isArray(serviceRequest?.statusUpdates)
    ? serviceRequest.statusUpdates
    : [];

  const outboundRows = latestLivePerUnit(statusUpdates, isOutboundChargeRow);
  const backRows = latestLivePerUnit(statusUpdates, (u) => u.status === "back_from_service");
  const unitsBack = new Set(backRows.map((u) => String(u.details?.item || "")));
  // Avoid double-counting if the same serial already has a live back_from_service row.
  const terminalReceiveRows = latestLivePerUnit(statusUpdates, isTerminalReceiveChargeRow).filter(
    (u) => !unitsBack.has(String(u.details?.item || ""))
  );
  const closingRows = [
    ...latestLivePerUnit(statusUpdates, (u) => u.status === "closed"),
    ...latestLivePerUnit(statusUpdates, (u) => u.status === "same_day_replacement"),
  ];

  let lines: ChargeLine[] = [];
  let serviceCharge = 0;
  let courierCharge = 0;
  let otherCharges = 0;

  const add = (update: any, kind: ChargeKind, group: ChargeGroup, amount: number) => {
    if (group === "service") serviceCharge += amount;
    else if (group === "courier") courierCharge += amount;
    else otherCharges += amount;
    if (amount === 0) return;
    lines.push({
      serial: String(update?.details?.item || ""),
      kind,
      group,
      amount,
      sourceStatus: update?.status,
      sourceUpdateId: update?._id != null ? String(update._id) : undefined,
    });
  };

  // Outbound courier is collectible from the customer — one charge per item
  // (the latest recorded amount), never summed across re-recorded entries.
  for (const update of outboundRows) {
    add(update, "outbound_courier", "courier", toNumber(update.details?.outboundCourierCharge));
  }

  for (const update of [...backRows, ...terminalReceiveRows]) {
    const details = update.details || {};
    add(update, "return_courier", "courier", inboundCourierOf(details));
    add(update, "return_service", "service", returnServiceChargeOf(details));
  }

  for (const update of closingRows) {
    const details = update.details || {};
    add(update, "closing_payable", "service", toNumber(details.customerPayableCharge));
    add(update, "closing_parts", "service", toNumber(details.totalAmount));
    add(update, "closing_other", "other", toNumber(details.otherCharges));
  }

  // Fallback to intake estimates if no return/close charges were recorded yet
  let usedIntakeEstimate = false;
  if (serviceCharge <= 0) {
    usedIntakeEstimate = true;
    lines = lines.filter((line) => line.group !== "service");
    let itemCharges = 0;
    for (const product of serviceRequest?.servicedProducts || []) {
      // Added product by product: the order of additions decides the last decimal
      // place, and a balance paid exactly in full must still come to exactly zero.
      let productCharges = 0;
      for (const item of product?.items || []) {
        const estimate = toNumber(item?.serviceCharge);
        productCharges += estimate;
        if (estimate !== 0) {
          lines.push({
            serial: String(item?.serialNumber || ""),
            kind: "intake_estimate",
            group: "service",
            amount: estimate,
          });
        }
      }
      itemCharges += productCharges;
    }
    const overall = toNumber(serviceRequest?.overallServiceCharge);
    if (overall !== 0) {
      lines.push({ serial: "", kind: "intake_overall", group: "service", amount: overall });
    }
    serviceCharge = itemCharges + overall;
  }

  return {
    lines,
    serviceCharge,
    courierCharge,
    otherCharges,
    amountDue: Math.max(0, serviceCharge + courierCharge + otherCharges),
    usedIntakeEstimate,
    sources: {
      outbound: outboundRows.map((u) => u.details || {}),
      returned: backRows.map((u) => u.details || {}),
      terminalReceive: terminalReceiveRows.map((u) => u.details || {}),
      closing: closingRows.map((u) => u.details || {}),
    },
  };
}

export interface CollectibleBreakdown {
  serviceCharge: number;
  courierCharge: number;
  otherCharges: number;
  amountDue: number;
  amountCollected: number;
  balanceDue: number;
  docketOutbound: Array<{
    serial?: string;
    docketNumber?: string;
    courierName?: string;
    outboundCourierCharge?: number;
  }>;
  returnDetails: Array<{
    serial?: string;
    inboundDocketNumber?: string;
    courierName?: string;
    inboundCourierCharge?: number;
    serviceChargeOnReturn?: number;
  }>;
}

/**
 * Computes how much the firm should collect from the customer for an RMA.
 * - Service charge: return/close charges, falling back to item + overall charges
 * - Courier charge: outbound (send-to-SC) + inbound (return-from-SC) courier charges
 */
export function getCollectibleBreakdown(serviceRequest: any): CollectibleBreakdown {
  const charges = computeCharges(serviceRequest);
  const payments: ServicePaymentRecord[] = Array.isArray(serviceRequest?.payments)
    ? serviceRequest.payments
    : [];

  const docketOutbound = charges.sources.outbound.map((d) => ({
    serial: d.item,
    docketNumber: d.docketNumber || d.trackingNumber || "",
    courierName: d.courierName || d.personName || "",
    outboundCourierCharge: toNumber(d.outboundCourierCharge),
  }));

  const returnDetails = [...charges.sources.returned, ...charges.sources.terminalReceive].map((d) => ({
    serial: d.item,
    inboundDocketNumber: d.inboundDocketNumber || d.docketNumber || "",
    courierName: d.courierName || d.personName || "",
    inboundCourierCharge: inboundCourierOf(d),
    serviceChargeOnReturn: returnServiceChargeOf(d),
  }));

  const amountCollected = payments.reduce((sum, p) => sum + toNumber(p.amount), 0);
  const balanceDue = Math.max(0, charges.amountDue - amountCollected);

  return {
    serviceCharge: charges.serviceCharge,
    courierCharge: charges.courierCharge,
    otherCharges: charges.otherCharges,
    amountDue: charges.amountDue,
    amountCollected,
    balanceDue,
    docketOutbound,
    returnDetails,
  };
}

// --- Rows the delivery challan prints for one unit ---------------------------

export interface UnitHistoryRows {
  /** The live row that sent the unit out, or null. */
  dispatch: any | null;
  /** The live row that brought it back, or null. */
  returned: any | null;
  /** The live row that closed, replaced or refused the unit; else its newest row; else null. */
  closing: any | null;
}

/** The history rows the delivery challan describes a unit with. */
export function unitHistoryRows(statusUpdates: any[] | undefined, serial: string): UnitHistoryRows {
  if (!Array.isArray(statusUpdates)) return { dispatch: null, returned: null, closing: null };
  const ofUnit = newestFirst(statusUpdates)
    .map(({ update }) => update)
    .filter((update) => update?.details?.item === serial);
  const live = ofUnit.filter(isLiveUpdate);
  return {
    dispatch: live.find(isDispatchRow) ?? null,
    returned: live.find((u) => u.status === "back_from_service") ?? null,
    closing:
      live.find((u) => (TERMINAL_STATUSES as readonly string[]).includes(u.status)) ?? ofUnit[0] ?? null,
  };
}
