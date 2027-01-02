// lib/utils/service-charges.ts
// What the customer owes on an RMA. Nothing is stored as a bill: the amounts are
// read from the status history every time, by the one calculation in this file.
// The balance on screen, the delivery challan, the Excel export and the mobile app
// all use it, so they cannot show different totals.

import { serialKeyOf } from "@/lib/utils/serial-key";
import { TERMINAL_STATUSES } from "@/lib/utils/service-status-rules";
import type { ChargeTo } from "@/lib/utils/status-details";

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
export function isFlagSet(value: unknown): boolean {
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

/**
 * A charge a transport challan posted on a unit for the company's own account, e.g. the
 * trip of a faulty unit whose owner already has a replacement. It is a cost of its own: it
 * never stands in for what the customer was charged before, and it decides nothing for them.
 */
function isCompanyNote(update: any): boolean {
  return update?.status === "informationUpdated" && update?.details?.chargeTo === "company";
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
  | "in_house_repair"
  | "closing_payable"
  | "closing_parts"
  | "closing_other"
  | "intake_estimate"
  | "intake_overall";

/** What each kind of amount is called on the bill. */
const CHARGE_LABELS: Record<ChargeKind, string> = {
  outbound_courier: "Courier to service center",
  return_courier: "Courier from service center",
  return_service: "Service center repair",
  in_house_repair: "In-house repair",
  closing_parts: "Parts and service at close",
  closing_payable: "Replacement charge",
  closing_other: "Other charges",
  intake_estimate: "Estimate at intake",
  intake_overall: "Additional service charge (estimate)",
};

/** One amount on the bill and the history row it came from. */
export interface ChargeLine {
  /** Serial of the unit, or "" when the amount is for the whole RMA or the row names no unit. */
  serial: string;
  kind: ChargeKind;
  group: ChargeGroup;
  amount: number;
  /** Who bears the amount. Only customer lines are in the totals. */
  payer: ChargeTo;
  /** The amount in plain words, e.g. "Courier to service center". */
  label: string;
  /** What the amount was for (the carrier, the parts), when the row says so. */
  detail?: string;
  /** Status of the history row the amount was read from; absent for intake estimates. */
  sourceStatus?: string;
  sourceUpdateId?: string;
}

export interface ChargeSummary {
  /** Every non-zero amount: the customer's, which make up the totals below, and the ones the company bears. */
  lines: ChargeLine[];
  serviceCharge: number;
  courierCharge: number;
  otherCharges: number;
  amountDue: number;
  /** What the company bears (rows marked "company"). Not part of any total above. */
  companyBorne: number;
  /** True while the intake estimate is billed: for the whole RMA, or for the units not charged yet. */
  usedIntakeEstimate: boolean;
  /** The history rows the amounts were read from (details objects, newest first; earlier trips after them). */
  sources: {
    outbound: Record<string, any>[];
    returned: Record<string, any>[];
    terminalReceive: Record<string, any>[];
    inHouse: Record<string, any>[];
    closing: Record<string, any>[];
  };
}

function roundToPaise(amount: number): number {
  return Math.round(amount * 100) / 100;
}

/** The payer a row names. Only the exact words count; anything else is the customer, as before payers existed. */
function payerOf(details: any): ChargeTo {
  return details?.chargeTo === "company" ? "company" : "customer";
}

function namesPayer(details: any): boolean {
  return details?.chargeTo === "customer" || details?.chargeTo === "company";
}

/** Rows written since the status rules became strict carry the status that was asked for. */
function isNewStyleRow(update: any): boolean {
  const requested = update?.details?.requestedStatus;
  return requested !== undefined && requested !== null && requested !== "";
}

/**
 * Earlier trips of a unit that are billed as well as its newest one. Only rows
 * written under the strict status rules count: there a status is never recorded
 * twice to correct it, so a second "gone" or "back" row is a second trip. Older
 * rows keep the newest-only rule, because re-recording was how they were corrected.
 */
function earlierTripRows(statusUpdates: any[]): { outbound: any[]; returned: any[] } {
  const byUnit = new Map<string, any[]>();
  const ordered = newestFirst(statusUpdates);
  for (let i = ordered.length - 1; i >= 0; i -= 1) {
    const update = ordered[i].update;
    const item = update?.details?.item;
    if (!item || !isLiveUpdate(update)) continue;
    const key = String(item);
    const rows = byUnit.get(key);
    if (rows) rows.push(update);
    else byUnit.set(key, [update]);
  }

  const outbound: any[] = [];
  const returned: any[] = [];
  for (const rows of byUnit.values()) {
    for (let i = 0; i < rows.length; i += 1) {
      const update = rows[i];
      if (!isNewStyleRow(update)) continue;
      if (isDispatchRow(update)) {
        // A completed trip: the unit came back before it was sent again.
        let cameBack = false;
        for (let j = i + 1; j < rows.length; j += 1) {
          if (isOutboundChargeRow(rows[j]) && !isCompanyNote(rows[j])) {
            if (cameBack) outbound.push(update);
            break;
          }
          if (rows[j].status === "back_from_service") cameBack = true;
        }
      } else if (update.status === "back_from_service") {
        // The unit went out again after this return and came back once more.
        let wentOut = false;
        for (let j = i + 1; j < rows.length; j += 1) {
          if (rows[j].status === "back_from_service") {
            if (wentOut) returned.push(update);
            break;
          }
          if (isDispatchRow(rows[j])) wentOut = true;
        }
      }
    }
  }
  return { outbound, returned };
}

/** The service amount a repair, return or closing row bills; null for any other row. */
function serviceAmountOf(update: any): number | null {
  const details = update?.details || {};
  switch (update?.status) {
    case "in_house_repair":
      return toNumber(details.repairCharge);
    case "back_from_service":
      return returnServiceChargeOf(details);
    case "closed":
    case "same_day_replacement":
      return toNumber(details.customerPayableCharge) + toNumber(details.totalAmount);
    default:
      return null;
  }
}

/**
 * Units whose charge has been decided: a live repair, return or closing row names the
 * company as the payer, or bills the customer a real service amount. Their intake estimate
 * is no longer billed. "Customer pays" with no amount yet decides nothing: the estimate stays.
 */
function unitsWithChargeDecision(statusUpdates: any[]): Set<string> {
  const decided = new Set<string>();
  for (const update of statusUpdates) {
    const details = update?.details;
    if (!details || typeof details !== "object" || !details.item) continue;
    if (!namesPayer(details) || !isLiveUpdate(update)) continue;
    const amount = serviceAmountOf(update);
    if (amount === null) continue;
    if (payerOf(details) === "company" || amount > 0) decided.add(serialKeyOf(details.item));
  }
  return decided;
}

/**
 * Units that were refused, so no repair is done on them. A unit that was opened again is not one of them:
 * on older RMAs that was done by picking another status, which left the "rejected" row as it was.
 */
function refusedUnits(statusUpdates: any[]): Set<string> {
  const refused = new Set<string>();
  for (const { update } of newestFirst(statusUpdates).reverse()) {
    if (!update?.details?.item || !isLiveUpdate(update)) continue;
    const status = update.status === "informationUpdated" ? update.details.restoredStatus : update.status;
    const serial = serialKeyOf(update.details.item);
    if (status === "rejected_for_service") refused.add(serial);
    else if (status && !(TERMINAL_STATUSES as readonly string[]).includes(status)) refused.delete(serial);
  }
  return refused;
}

function textOf(value: unknown): string {
  if (typeof value === "string") return value.trim();
  return typeof value === "number" && Number.isFinite(value) ? String(value) : "";
}

/** "BlueDart, docket D123" or "Hand carry by Ravi". */
function carrierText(mode: unknown, courierName: unknown, personName: unknown, docket: unknown): string {
  const courier = textOf(courierName);
  const person = textOf(personName);
  const docketNumber = textOf(docket);
  if (mode === "hand_carry" || (mode !== "courier" && !courier && !docketNumber && person)) {
    return person ? `Hand carry by ${person}` : "Hand carry";
  }
  if (courier) return docketNumber ? `${courier}, docket ${docketNumber}` : courier;
  return docketNumber ? `Docket ${docketNumber}` : "";
}

function repairLineNames(value: unknown): string {
  if (!Array.isArray(value)) return "";
  return value
    .map((line) => (line && typeof line === "object" ? textOf((line as any).name) : ""))
    .filter((name) => name !== "")
    .join(", ");
}

/** What a line was for, read from its history row. */
function lineDetail(kind: ChargeKind, details: any): string {
  if (!details || typeof details !== "object") return "";
  switch (kind) {
    case "outbound_courier":
      return [
        textOf(details.serviceCenterName),
        carrierText(details.dispatchMode, details.courierName, details.personName, details.docketNumber || details.trackingNumber),
      ].filter((part) => part !== "").join(", ");
    case "return_courier":
      return carrierText(details.receiveMode, details.courierName, details.personName, details.inboundDocketNumber || details.docketNumber);
    case "return_service": {
      const names = repairLineNames(details.partsAndServices) || textOf(details.serviceCenterRemarks);
      if (names) return names;
      return textOf(details.billDetails) ? `Bill ${textOf(details.billDetails)}` : "";
    }
    case "in_house_repair":
    case "closing_parts":
      return repairLineNames(details.partsAndServices);
    case "closing_payable":
      return textOf(details.chargeNotes);
    default:
      return "";
  }
}

interface BuiltCharges {
  summary: ChargeSummary;
  /** Where each line's history row sits, oldest first; -1 for intake estimates. */
  ageOf: Map<ChargeLine, number>;
}

function buildCharges(serviceRequest: any): BuiltCharges {
  const statusUpdates: any[] = Array.isArray(serviceRequest?.statusUpdates)
    ? serviceRequest.statusUpdates
    : [];

  const outboundRows = latestLivePerUnit(statusUpdates, (u) => isOutboundChargeRow(u) && !isCompanyNote(u));
  const backRows = latestLivePerUnit(statusUpdates, (u) => u.status === "back_from_service");
  const unitsBack = new Set(backRows.map((u) => String(u.details?.item || "")));
  // Avoid double-counting if the same serial already has a live back_from_service row.
  const terminalReceiveRows = latestLivePerUnit(
    statusUpdates,
    (u) => isTerminalReceiveChargeRow(u) && !isCompanyNote(u)
  ).filter((u) => !unitsBack.has(String(u.details?.item || "")));
  // Every trip on the company's own account is a cost, so all of them count, not only the newest.
  const companyNotes = newestFirst(statusUpdates)
    .map(({ update }) => update)
    .filter((u) => isCompanyNote(u) && isLiveUpdate(u));
  const companyOutboundNotes = companyNotes.filter(isOutboundChargeRow);
  const companyReceiveNotes = companyNotes.filter(isTerminalReceiveChargeRow);
  const closingRows = [
    ...latestLivePerUnit(statusUpdates, (u) => u.status === "closed"),
    ...latestLivePerUnit(statusUpdates, (u) => u.status === "same_day_replacement"),
  ];
  const earlierTrips = earlierTripRows(statusUpdates);
  const inHouseRows = newestFirst(statusUpdates)
    .map(({ update }) => update)
    .filter((u) => u?.status === "in_house_repair" && isLiveUpdate(u));

  const ages = new Map<any, number>();
  newestFirst(statusUpdates).forEach(({ update }, position, all) => {
    if (update && typeof update === "object") ages.set(update, all.length - 1 - position);
  });
  const ageOf = new Map<ChargeLine, number>();

  let lines: ChargeLine[] = [];
  let serviceCharge = 0;
  let courierCharge = 0;
  let otherCharges = 0;
  let companyBorne = 0;
  /** The customer's service charges on rows that name no payer: older rows and the mobile app's. */
  let unnamedServiceCharge = 0;

  const add = (update: any, kind: ChargeKind, group: ChargeGroup, amount: number) => {
    const details = update?.details;
    const payer = payerOf(details);
    if (payer === "company") companyBorne += amount;
    else if (group === "service") {
      serviceCharge += amount;
      if (!namesPayer(details)) unnamedServiceCharge += amount;
    } else if (group === "courier") courierCharge += amount;
    else otherCharges += amount;
    if (amount === 0) return;
    const line: ChargeLine = {
      serial: String(details?.item || ""),
      kind,
      group,
      amount,
      payer,
      label: CHARGE_LABELS[kind],
      sourceStatus: update?.status,
      // The server stores `_id`; the browser gets the same row with `id`.
      sourceUpdateId: update?._id != null ? String(update._id) : update?.id != null ? String(update.id) : undefined,
    };
    const detail = lineDetail(kind, details);
    if (detail) line.detail = detail;
    lines.push(line);
    ageOf.set(line, ages.get(update) ?? 0);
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

  // Added after the amounts above so that RMAs without any of these rows add up
  // in the same order, to the last decimal place, as they always did.
  for (const update of earlierTrips.outbound) {
    add(update, "outbound_courier", "courier", toNumber(update.details?.outboundCourierCharge));
  }
  for (const update of earlierTrips.returned) {
    const details = update.details || {};
    add(update, "return_courier", "courier", inboundCourierOf(details));
    add(update, "return_service", "service", returnServiceChargeOf(details));
  }
  // In-house work is billed from `repairCharge`: every live repair entry counts.
  for (const update of inHouseRows) {
    add(update, "in_house_repair", "service", toNumber(update.details?.repairCharge));
  }
  for (const update of companyOutboundNotes) {
    add(update, "outbound_courier", "courier", toNumber(update.details?.outboundCourierCharge));
  }
  for (const update of companyReceiveNotes) {
    const details = update.details || {};
    add(update, "return_courier", "courier", inboundCourierOf(details));
    add(update, "return_service", "service", returnServiceChargeOf(details));
  }

  // The intake estimates are billed until real charges replace them. A charge on a row that
  // names no payer replaces every estimate of the RMA, as it always did. A charge on a row
  // that names one replaces the estimate of its own unit only.
  const noServiceCharge = serviceCharge <= 0;
  let usedIntakeEstimate = noServiceCharge;
  if (noServiceCharge || unnamedServiceCharge <= 0) {
    if (noServiceCharge) {
      serviceCharge = 0;
      lines = lines.filter((line) => line.group !== "service" || line.payer !== "customer");
    }
    // A unit whose charge was decided (someone chose who pays) is past its estimate.
    const decided = unitsWithChargeDecision(statusUpdates);
    // Once the charge of any unit is known, a refused unit's estimate is not asked for beside it. With
    // nothing decided on the whole RMA the estimates are billed as they always were.
    if (!noServiceCharge || decided.size > 0) {
      for (const serial of refusedUnits(statusUpdates)) decided.add(serial);
    }
    let unitCount = 0;
    let undecidedCount = 0;
    let itemCharges = 0;
    for (const product of serviceRequest?.servicedProducts || []) {
      // Added product by product: the order of additions decides the last decimal
      // place, and a balance paid exactly in full must still come to exactly zero.
      let productCharges = 0;
      for (const item of product?.items || []) {
        unitCount += 1;
        if (decided.size > 0 && decided.has(serialKeyOf(item?.serialNumber))) continue;
        undecidedCount += 1;
        const estimate = toNumber(item?.serviceCharge);
        productCharges += estimate;
        if (estimate !== 0) {
          const line: ChargeLine = {
            serial: String(item?.serialNumber || ""),
            kind: "intake_estimate",
            group: "service",
            amount: estimate,
            payer: "customer",
            label: CHARGE_LABELS.intake_estimate,
          };
          lines.push(line);
          ageOf.set(line, -1);
        }
      }
      itemCharges += productCharges;
    }
    // The charge for the whole RMA stays until every unit on it has been decided.
    const everyUnitDecided = unitCount > 0 && undecidedCount === 0;
    const overall = everyUnitDecided ? 0 : toNumber(serviceRequest?.overallServiceCharge);
    if (overall !== 0) {
      const line: ChargeLine = {
        serial: "",
        kind: "intake_overall",
        group: "service",
        amount: overall,
        payer: "customer",
        label: CHARGE_LABELS.intake_overall,
      };
      lines.push(line);
      ageOf.set(line, -1);
    }
    if (noServiceCharge) {
      serviceCharge = itemCharges + overall;
    } else if (itemCharges + overall !== 0) {
      usedIntakeEstimate = true;
      serviceCharge = roundToPaise(serviceCharge + itemCharges + overall);
    }
  }

  const summary: ChargeSummary = {
    lines,
    serviceCharge,
    courierCharge,
    otherCharges,
    amountDue: Math.max(0, serviceCharge + courierCharge + otherCharges),
    companyBorne: roundToPaise(companyBorne),
    usedIntakeEstimate,
    sources: {
      outbound: [...outboundRows, ...earlierTrips.outbound, ...companyOutboundNotes].map((u) => u.details || {}),
      returned: [...backRows, ...earlierTrips.returned].map((u) => u.details || {}),
      terminalReceive: [...terminalReceiveRows, ...companyReceiveNotes].map((u) => u.details || {}),
      inHouse: inHouseRows.map((u) => u.details || {}),
      closing: closingRows.map((u) => u.details || {}),
    },
  };
  return { summary, ageOf };
}

/**
 * Works out what the customer owes for an RMA from its history.
 * - Courier: the dispatch charge and the return charge of each unit.
 * - Service: the service center's charge on return, in-house repairs and the charges typed at close.
 *   While none of those is recorded, the intake estimate (per unit + overall) is billed.
 *   A unit's own charge, or the company bearing it, replaces that unit's estimate; the
 *   overall one goes when every unit is past its estimate. A charge that names no payer
 *   (older rows, the mobile app) replaces all estimates of the RMA at once.
 * - A row marked `chargeTo: "company"` is borne by the company: it is listed, but in no total.
 * Per unit and per kind of row only the newest live row counts, plus completed earlier
 * trips to the service center and every in-house repair.
 */
export function computeCharges(serviceRequest: any): ChargeSummary {
  return buildCharges(serviceRequest).summary;
}

export interface UnitBill {
  /** The unit's lines, oldest entry first. */
  lines: ChargeLine[];
  /** What the customer pays for this unit. */
  customerTotal: number;
  /** What the company bears for this unit. */
  companyBorne: number;
}

/**
 * The bill of one unit, for the close form and the delivery challan: its lines
 * from `computeCharges`, oldest entry first. Amounts for the whole RMA (the
 * overall estimate) and rows that name no unit are not in it.
 */
export function unitBill(serviceRequest: any, serial: unknown): UnitBill {
  const { summary, ageOf } = buildCharges(serviceRequest);
  const key = serialKeyOf(serial);
  const lines = key
    ? summary.lines
        .map((line, position) => ({ line, position }))
        .filter(({ line }) => line.kind !== "intake_overall" && line.serial !== "" && serialKeyOf(line.serial) === key)
        .sort((a, b) => (ageOf.get(a.line) ?? 0) - (ageOf.get(b.line) ?? 0) || a.position - b.position)
        .map(({ line }) => line)
    : [];
  let customerTotal = 0;
  let companyBorne = 0;
  for (const line of lines) {
    if (line.payer === "company") companyBorne += line.amount;
    else customerTotal += line.amount;
  }
  return { lines, customerTotal: roundToPaise(customerTotal), companyBorne: roundToPaise(companyBorne) };
}

export interface CollectibleBreakdown {
  serviceCharge: number;
  courierCharge: number;
  otherCharges: number;
  amountDue: number;
  amountCollected: number;
  balanceDue: number;
  /** What the company bears. Not part of any figure above. */
  companyBorne: number;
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
 * The docket lists show what the customer is charged, so an entry the company
 * bears is listed with no amount.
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
    outboundCourierCharge: payerOf(d) === "company" ? 0 : toNumber(d.outboundCourierCharge),
  }));

  const returnDetails = [...charges.sources.returned, ...charges.sources.terminalReceive].map((d) => ({
    serial: d.item,
    inboundDocketNumber: d.inboundDocketNumber || d.docketNumber || "",
    courierName: d.courierName || d.personName || "",
    inboundCourierCharge: payerOf(d) === "company" ? 0 : inboundCourierOf(d),
    serviceChargeOnReturn: payerOf(d) === "company" ? 0 : returnServiceChargeOf(d),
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
    companyBorne: charges.companyBorne,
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
