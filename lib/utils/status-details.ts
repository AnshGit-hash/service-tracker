// lib/utils/status-details.ts
// Small pure helpers for what the status forms store in a history row: who pays,
// repair lines, damage marks and the words the history list shows for them.
// Used by the server, the web forms and the printed documents. No server or React imports.

import { isFlagSet, parseAmount } from "@/lib/utils/service-charges";

export type ChargeTo = "customer" | "company";
export type CarrierMode = "courier" | "hand_carry";
export type HandoverMode = "person" | "courier";

/** "customer" | "company" when the stored value is exactly one of them, else undefined. */
export function readChargeTo(value: unknown): ChargeTo | undefined {
  return value === "customer" || value === "company" ? value : undefined;
}

/** Company when the unit is in warranty and has no damage flag; else customer. Flags may be booleans or "true"/"false" text. */
export function defaultChargeTo(
  unit: { inWarranty?: unknown; waterDamage?: unknown; physicalDamage?: unknown } | null | undefined
): ChargeTo {
  if (!unit) return "customer";
  if (!isFlagSet(unit.inWarranty)) return "customer";
  if (isFlagSet(unit.waterDamage) || isFlagSet(unit.physicalDamage)) return "customer";
  return "company";
}

function roundToPaise(amount: number): number {
  return Math.round(amount * 100) / 100;
}

/** Rows with a name and a cost, cost as a number >= 0. Anything that is not an array gives []. */
export function readRepairLines(value: unknown): Array<{ name: string; cost: number }> {
  if (!Array.isArray(value)) return [];
  const lines: Array<{ name: string; cost: number }> = [];
  for (const row of value) {
    if (!row || typeof row !== "object" || Array.isArray(row)) continue;
    const rawName = (row as Record<string, unknown>).name;
    const name = typeof rawName === "string" || typeof rawName === "number" ? String(rawName).trim() : "";
    const cost = Math.max(0, roundToPaise(parseAmount((row as Record<string, unknown>).cost)));
    // A row with neither a name nor a cost is an empty form row.
    if (!name && cost === 0) continue;
    lines.push({ name, cost });
  }
  return lines;
}

/** Sum of the line costs, rounded to paise. */
export function repairLinesTotal(lines: Array<{ cost: unknown }>): number {
  if (!Array.isArray(lines)) return 0;
  let paise = 0;
  for (const line of lines) {
    paise += Math.round(Math.max(0, parseAmount(line?.cost)) * 100);
  }
  return paise / 100;
}

/** "Water damage", "Physical damage", "Water and physical damage" or "". */
export function damageLabel(
  unit: { waterDamage?: unknown; physicalDamage?: unknown } | null | undefined
): string {
  const water = isFlagSet(unit?.waterDamage);
  const physical = isFlagSet(unit?.physicalDamage);
  if (water && physical) return "Water and physical damage";
  if (water) return "Water damage";
  if (physical) return "Physical damage";
  return "";
}

/** The sentence printed on the RMA slip when any unit is marked. */
export const DAMAGE_NOTICE: string =
  "Units marked with water or physical damage may not be covered free of charge under warranty. Repair charges may apply. The final amount can be confirmed only after the repair is complete.";

const DETAIL_KEY_LABELS: Record<string, string> = {
  // Who pays
  chargeTo: "Who pays",
  chargeToReason: "Reason for who pays",
  // Service center
  serviceCenterName: "Service center",
  serviceCenterPhone: "Service center phone",
  serviceCenterAddress: "Service center address",
  serviceCenterAction: "Service center action",
  serviceCenterRemarks: "Service center remarks",
  engineerName: "Engineer",
  address: "Address",
  // How it travelled
  dispatchMode: "Sent by",
  receiveMode: "Came back by",
  courierName: "Courier",
  personName: "Carried by",
  docketNumber: "Docket number",
  trackingNumber: "Docket number",
  inboundDocketNumber: "Return docket number",
  outboundCourierCharge: "Courier / carrying charge",
  inboundCourierCharge: "Return courier charge",
  courierCharge: "Return courier charge",
  challanNumber: "Transport challan",
  batchTotalCourierCharge: "Courier charge for the whole challan",
  batchItemCount: "Units on the challan",
  takenOffChallanNumber: "Taken off transport challan",
  // Repair
  partsAndServices: "Parts and service",
  repairCharge: "Repair charge",
  serviceChargeOnReturn: "Service center charge",
  repairCost: "Repair cost",
  billDetails: "Service center bill",
  finalEstimate: "Final estimate note",
  informCustomer: "Charges in the WhatsApp message",
  waterDamage: "Water damage found",
  physicalDamage: "Physical damage found",
  notes: "Note",
  remarks: "Remarks",
  // Close
  resolution: "Resolution",
  handoverNotes: "Handover note",
  replacements: "Replaced",
  customerPayableCharge: "Replacement charge",
  chargeNotes: "Note on the charge",
  totalAmount: "Parts and service at close",
  otherCharges: "Other charges",
  amountCollectedNow: "Amount collected",
  paymentMode: "Payment mode",
  paymentReference: "Payment reference",
  handoverMode: "Product given to",
  receivedByName: "Taken by",
  receivedByPhone: "Phone of the person who took it",
  handoverCourierName: "Sent to customer by",
  handoverDocketNumber: "Docket number to customer",
  reason: "Reason",
  // Undo
  reversed: "Undone",
  voided: "Cancelled",
  reversedAt: "Undone on",
  reversalReason: "Reason for undo",
};

/** Plain label for a detail key in the history list, or undefined to fall back to the camelCase split. */
export function detailKeyLabel(key: string): string | undefined {
  return Object.prototype.hasOwnProperty.call(DETAIL_KEY_LABELS, key) ? DETAIL_KEY_LABELS[key] : undefined;
}

// Marks the server or the forms keep for themselves. They say nothing to staff.
const INTERNAL_DETAIL_KEYS = [
  "item",
  "from",
  "to",
  "requestedStatus",
  "serviceCenterSource",
  "serviceCenterId",
  "replacementStockId",
  "stockRecordId",
  "approvalOtp",
  "chargeSource",
  "carriedFromUpdateId",
  "undoOfUpdateId",
  "reversedByUserId",
];

// Old second copies of a value, written next to the key that is read first.
const MIRROR_DETAIL_KEYS = ["trackingNumber", "courierCharge", "repairCost"];

/** Keys the history list does not show (internal marks and old mirrors). */
export const HIDDEN_DETAIL_KEYS: readonly string[] = [...INTERNAL_DETAIL_KEYS, ...MIRROR_DETAIL_KEYS];

function isPresent(value: unknown): boolean {
  return value !== undefined && value !== null;
}

function sameText(a: unknown, b: unknown): boolean {
  return isPresent(a) && isPresent(b) && String(a).trim() === String(b).trim();
}

/**
 * The keys to hide for one history row. Like `HIDDEN_DETAIL_KEYS`, but a second
 * copy is hidden only while the row really has the first one, so an old row that
 * holds a value under the old key alone still shows it. It also hides the copies
 * that are a real field on other rows: the service center written again as
 * `engineerName` / `address`, the return docket as `docketNumber`, the note as `remarks`.
 */
export function hiddenDetailKeysFor(details: Record<string, unknown> | null | undefined): string[] {
  const hidden = [...INTERNAL_DETAIL_KEYS];
  if (!details || typeof details !== "object") return hidden;
  const d = details as Record<string, unknown>;
  // The amount that is billed is the first key; the copy is not read while it exists.
  if (isPresent(d.inboundCourierCharge)) hidden.push("courierCharge");
  if (isPresent(d.serviceChargeOnReturn) || isPresent(d.totalAmount) || isPresent(d.customerPayableCharge)) {
    hidden.push("repairCost");
  }
  if (sameText(d.trackingNumber, d.docketNumber)) hidden.push("trackingNumber");
  if (sameText(d.docketNumber, d.inboundDocketNumber)) hidden.push("docketNumber");
  if (sameText(d.engineerName, d.serviceCenterName)) hidden.push("engineerName");
  if (sameText(d.address, d.serviceCenterAddress)) hidden.push("address");
  if (sameText(d.remarks, d.notes)) hidden.push("remarks");
  return hidden;
}

const CHARGE_TO_TEXT: Record<string, string> = {
  customer: "Customer",
  company: "Company (no charge)",
};

const MODE_TEXT: Record<string, Record<string, string>> = {
  dispatchMode: { courier: "Courier", hand_carry: "Hand carry" },
  receiveMode: { courier: "Courier", hand_carry: "Hand carry" },
  handoverMode: { person: "Person", courier: "Courier" },
};

const FLAG_KEYS = ["informCustomer", "waterDamage", "physicalDamage", "reversed", "voided"];

/** Text for one stored value of these keys: chargeTo -> "Customer" / "Company (no charge)", modes -> "Courier" / "Hand carry" / "Person", flags -> "Yes" / "No". Undefined for other keys. */
export function detailValueLabel(key: string, value: unknown): string | undefined {
  if (key === "chargeTo") {
    const payer = readChargeTo(value);
    return payer ? CHARGE_TO_TEXT[payer] : undefined;
  }
  if (Object.prototype.hasOwnProperty.call(MODE_TEXT, key)) {
    const words = MODE_TEXT[key];
    return typeof value === "string" && Object.prototype.hasOwnProperty.call(words, value) ? words[value] : undefined;
  }
  if (FLAG_KEYS.includes(key)) {
    if (value === true || value === false) return value ? "Yes" : "No";
    if (typeof value === "string") {
      const text = value.trim().toLowerCase();
      if (text === "true") return "Yes";
      if (text === "false") return "No";
    }
    return undefined;
  }
  return undefined;
}
