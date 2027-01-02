// lib/utils/delivery-challan-content.ts
// What the delivery challan says about each unit and what it asks the customer to
// pay. Kept apart from the PDF drawing so it can be tested, and so the amounts come
// from the same calculation as the balance on screen (lib/utils/service-charges.ts).

import { serialKeyOf } from "@/lib/utils/serial-key";
import {
  computeCharges,
  getCollectibleBreakdown,
  isLiveUpdate,
  parseAmount,
  unitBill,
  unitHistoryRows,
  type ChargeLine,
  type UnitHistoryRows,
} from "@/lib/utils/service-charges";
import { TERMINAL_STATUSES } from "@/lib/utils/service-status-rules";
import { readChargeTo, readRepairLines, repairLinesTotal } from "@/lib/utils/status-details";

const rupees = (amount: number) => `Rs. ${amount.toFixed(2)}`;

/** Text of a stored value. "" for nothing, for a list or an object, and for the "null" an edit in the app can leave behind. */
function textOf(value: unknown): string {
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  if (typeof value !== "string") return "";
  const text = value.trim();
  return text === "null" || text === "undefined" ? "" : text;
}

/**
 * Who took the product: "Handed over to: <name>, <phone>" or
 * "Sent by courier: <name>, docket <no>". "" when it was not recorded.
 */
export function deliveryChallanHandoverText(details: Record<string, any> | null | undefined): string {
  const mode = textOf(details?.handoverMode);
  const person = textOf(details?.receivedByName);
  const phone = textOf(details?.receivedByPhone);
  const courier = textOf(details?.handoverCourierName);
  const docket = textOf(details?.handoverDocketNumber);

  const byCourier = mode === "courier" || (mode !== "person" && !person && (courier !== "" || docket !== ""));
  if (byCourier) {
    const parts = [courier, docket ? `docket ${docket}` : ""].filter((part) => part !== "");
    return parts.length > 0 ? `Sent by courier: ${parts.join(", ")}` : "";
  }
  if (!person) return "";
  return `Handed over to: ${person}${phone ? `, ${phone}` : ""}`;
}

/**
 * The last lines of a closed unit: why it was refused, who took it and how it was
 * paid. The app sends a payment mode with every close, so the mode is printed only
 * when an amount was collected with it.
 */
function closingTailLines(details: Record<string, any>, reason: unknown, paymentMode: unknown, paymentReference: unknown): string[] {
  const lines: string[] = [];
  if (reason) lines.push(`Reason: ${reason}`);
  const handover = deliveryChallanHandoverText(details);
  if (handover) lines.push(handover);
  if (paymentMode && parseAmount(details.amountCollectedNow) > 0) lines.push(`Payment Mode: ${paymentMode}`);
  if (paymentReference) lines.push(`Payment Ref: ${paymentReference}`);
  return lines;
}

/**
 * The "Resolution Details" text for one unit whose history has none of the
 * who-pays entries: how it went out and came back, then how it was closed.
 * `serviceCenterRemarks` is what the service center did, when the unit came back
 * on a transport challan. Use deliveryChallanUnitContent for a unit of an RMA:
 * it picks between this text and the one built from the unit's bill.
 */
export function deliveryChallanUnitText(rows: UnitHistoryRows, serviceCenterRemarks = ""): string {
  let text = "";

  const sent = rows.dispatch?.details;
  if (sent) {
    if (sent.docketNumber || sent.trackingNumber) text += `Outbound Docket: ${sent.docketNumber || sent.trackingNumber}\n`;
    if (sent.courierName) text += `Courier (Out): ${sent.courierName}\n`;
  }

  const back = rows.returned?.details;
  if (back) {
    if (back.inboundDocketNumber || back.docketNumber) text += `Return Docket: ${back.inboundDocketNumber || back.docketNumber}\n`;
    if (back.courierName) text += `Courier (Return): ${back.courierName}\n`;
    const returnCourier = parseAmount(back.inboundCourierCharge ?? back.courierCharge);
    if (returnCourier !== 0) text += `Return Courier Charge: ${rupees(returnCourier)}\n`;
    const returnService = parseAmount(back.serviceChargeOnReturn ?? back.repairCost);
    if (returnService !== 0) text += `Service Charge (Return): ${rupees(returnService)}\n`;
    if (serviceCenterRemarks) text += `Service Center Remarks: ${serviceCenterRemarks}\n`;
  }

  if (!rows.closing) return text.trim() || "Details not available.";

  const details = rows.closing.details || {};
  if (details.resolution) text += `Resolution: ${details.resolution}\n`;
  if (details.handoverNotes) text += `Notes: ${details.handoverNotes}\n`;
  if (Array.isArray(details.partsAndServices) && details.partsAndServices.length > 0) {
    text += `Parts: ${details.partsAndServices.map((p: any) => `${p.name} (Rs. ${p.cost})`).join(", ")}\n`;
  }
  if (Array.isArray(details.replacements) && details.replacements.length > 0) {
    text += `Replacements: ${details.replacements.map((r: any) => `${r.oldSerial} -> ${r.newSerial}`).join(", ")}\n`;
  }
  const payable = parseAmount(details.customerPayableCharge);
  if (payable !== 0) text += `Payable Charge: ${rupees(payable)}\n`;
  if (details.chargeNotes) text += `Charge Notes: ${details.chargeNotes}\n`;
  for (const line of closingTailLines(details, details.reason, details.paymentMode, details.paymentReference)) {
    text += `${line}\n`;
  }

  return text.trim() || "Status updated without details.";
}

// --- A unit whose history says who pays: printed from its bill ----------------

/** The words for each kind of amount, used when a bill line carries no label of its own. */
const KIND_LABELS: Record<string, string> = {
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

const NO_CHARGE = "No charge";

function labelOf(line: ChargeLine): string {
  return textOf(line.label) || KIND_LABELS[line.kind] || "Charge";
}

function isCompanyLine(line: ChargeLine): boolean {
  return line.payer === "company";
}

/** "Service center repair: Rs. 500.00", or "Service center repair: No charge" when the company bears it. */
function chargeText(line: ChargeLine): string {
  return `${labelOf(line)}: ${isCompanyLine(line) ? NO_CHARGE : rupees(line.amount)}`;
}

function rowIdOf(update: any): string {
  const id = update?._id ?? update?.id;
  return id != null ? String(id) : "";
}

/** The same match unitBill uses. */
function sameSerial(a: unknown, b: unknown): boolean {
  return serialKeyOf(a) === serialKeyOf(b);
}

function timeOf(value: unknown): number {
  const time = new Date(value as any).getTime();
  return Number.isFinite(time) ? time : 0;
}

/** History rows, oldest first. Rows saved together share one timestamp: the one stored first is the older. */
function oldestFirst(statusUpdates: any[]): any[] {
  return statusUpdates
    .map((update, index) => ({ update, index, time: timeOf(update?.updatedAt) }))
    .sort((a, b) => a.time - b.time || a.index - b.index)
    .map(({ update }) => update);
}

function isLiveTerminalRow(update: any): boolean {
  return !!update && isLiveUpdate(update) && (TERMINAL_STATUSES as readonly string[]).includes(update.status);
}

/**
 * How the unit travelled on one leg. A hand-carried unit prints the person and no
 * docket; a row with no mode (older entries) prints whatever it has.
 */
function carrierLines(details: Record<string, any>, leg: "out" | "return"): string[] {
  const mode = textOf(leg === "out" ? details.dispatchMode : details.receiveMode);
  const docket =
    leg === "out"
      ? textOf(details.docketNumber) || textOf(details.trackingNumber)
      : textOf(details.inboundDocketNumber) || textOf(details.docketNumber);
  const courier = textOf(details.courierName);
  const person = textOf(details.personName);
  const lines: string[] = [];
  if (mode !== "hand_carry") {
    if (docket) lines.push(`${leg === "out" ? "Outbound Docket" : "Return Docket"}: ${docket}`);
    if (courier) lines.push(`${leg === "out" ? "Courier (Out)" : "Courier (Return)"}: ${courier}`);
  }
  if (person && (mode === "hand_carry" || (mode !== "courier" && !courier))) {
    lines.push(`${leg === "out" ? "Hand Carried (Out)" : "Hand Carried (Return)"}: ${person}`);
  }
  return lines;
}

/**
 * The repair on one history row: the amount (or "No charge"), then the work by name.
 * Costs are printed beside the names only when the customer pays and the lines add
 * up to the amount billed; the bill is read from the stored total, never from the lines.
 * `sayNoChargeWithoutWork`: a repair the company bears says "No charge" even when
 * nothing was listed (the usual warranty repair).
 */
function repairWorkLines(
  update: any,
  billed: ChargeLine | undefined,
  kindLabel: string,
  listLabel: string,
  sayNoChargeWithoutWork: boolean
): string[] {
  const details = update?.details || {};
  const work = readRepairLines(details.partsAndServices);
  const companyBears = billed ? isCompanyLine(billed) : readChargeTo(details.chargeTo) === "company";
  const lines: string[] = [];

  if (billed) lines.push(chargeText(billed));
  else if (companyBears && (work.length > 0 || sayNoChargeWithoutWork)) lines.push(`${kindLabel}: ${NO_CHARGE}`);

  if (work.length > 0) {
    const withCosts = !!billed && !companyBears && Math.abs(repairLinesTotal(work) - billed.amount) < 0.005;
    const names = work.map((line) => {
      const name = line.name || "Item";
      return withCosts ? `${name} (${rupees(line.cost)})` : name;
    });
    lines.push(`${listLabel}: ${names.join(", ")}`);
  }
  return lines;
}

/** One entry of the unit's history before it was closed, with the amounts its bill holds for it. */
function describeEntry(update: any, billed: ChargeLine[], serviceCenterRemarks: string): string[] {
  const details = update?.details || {};
  const left = [...billed];
  const take = (kind: string): ChargeLine | undefined => {
    const at = left.findIndex((line) => line.kind === kind);
    return at === -1 ? undefined : left.splice(at, 1)[0];
  };
  const lines: string[] = [];

  if (update?.status === "gone_for_service") {
    lines.push(...carrierLines(details, "out"));
  } else if (update?.status === "back_from_service") {
    lines.push(...carrierLines(details, "return"));
    const courier = take("return_courier");
    if (courier) lines.push(chargeText(courier));
    lines.push(...repairWorkLines(update, take("return_service"), KIND_LABELS.return_service, "Work done", true));
  } else if (update?.status === "in_house_repair") {
    lines.push(...repairWorkLines(update, take("in_house_repair"), KIND_LABELS.in_house_repair, "Work done", true));
  }
  for (const line of left) lines.push(chargeText(line));
  if (serviceCenterRemarks) lines.push(`Service Center Remarks: ${serviceCenterRemarks}`);
  return lines;
}

/** "SN1 -> SN9, SN2 -> SN8" from the stored replacements; a line without a new serial is left out. */
function replacementsText(value: unknown): string {
  if (!Array.isArray(value)) return "";
  return value
    .map((r: any) => {
      const oldSerial = textOf(r?.oldSerial);
      const newSerial = textOf(r?.newSerial);
      return newSerial ? (oldSerial ? `${oldSerial} -> ${newSerial}` : newSerial) : "";
    })
    .filter((text) => text !== "")
    .join(", ");
}

/** The entry that closed, replaced or refused the unit. */
function describeClosing(closing: any, billed: ChargeLine[]): string[] {
  const details = closing?.details || {};
  const left = [...billed];
  const take = (kind: string): ChargeLine | undefined => {
    const at = left.findIndex((line) => line.kind === kind);
    return at === -1 ? undefined : left.splice(at, 1)[0];
  };
  const lines: string[] = [];

  const resolution = textOf(details.resolution);
  if (resolution) lines.push(`Resolution: ${resolution}`);
  const handoverNotes = textOf(details.handoverNotes);
  if (handoverNotes) lines.push(`Notes: ${handoverNotes}`);
  lines.push(...repairWorkLines(closing, take("closing_parts"), KIND_LABELS.closing_parts, "Parts", false));
  const replaced = replacementsText(details.replacements);
  if (replaced) lines.push(`Replacements: ${replaced}`);
  const payable = take("closing_payable");
  if (payable) lines.push(chargeText(payable));
  for (const line of left) lines.push(chargeText(line));
  const chargeNotes = textOf(details.chargeNotes);
  if (chargeNotes) lines.push(`Charge Notes: ${chargeNotes}`);
  // The app stores the reason for a refusal as a note.
  const reason =
    textOf(details.reason) ||
    (closing?.status === "rejected_for_service" ? textOf(details.notes) || textOf(details.remarks) : "");
  lines.push(...closingTailLines(details, reason, textOf(details.paymentMode), textOf(details.paymentReference)));
  return lines;
}

/**
 * The unit's text built from its bill (unitBill): every amount the customer pays
 * with its figure, everything the company bears as "No charge", and the repair
 * work by name. The figures of one unit add up to that unit's share of the total.
 */
function billedUnitText(
  statusUpdates: any[],
  serial: string,
  rows: UnitHistoryRows,
  billLines: ChargeLine[],
  serviceCenterRemarks: string
): string {
  const ordered = oldestFirst(statusUpdates);
  const rowById = new Map<string, any>();
  for (const update of ordered) {
    const id = rowIdOf(update);
    if (id && !rowById.has(id)) rowById.set(id, update);
  }

  // Amounts by the entry they were read from. An amount with no entry (the estimate
  // taken at intake) is printed first.
  const billedBy = new Map<any, ChargeLine[]>();
  const unbound: ChargeLine[] = [];
  for (const line of billLines) {
    const source = line.sourceUpdateId ? rowById.get(String(line.sourceUpdateId)) : undefined;
    if (!source) {
      unbound.push(line);
      continue;
    }
    billedBy.set(source, [...(billedBy.get(source) ?? []), line]);
  }

  const closing = isLiveTerminalRow(rows.closing) ? rows.closing : null;

  // The entries worth a line: the last trip out and back, the last in-house repair,
  // and every other entry that put an amount on the bill (an earlier trip, charges
  // posted by a transport challan after the unit was replaced).
  const wanted = new Set<any>(billedBy.keys());
  if (rows.dispatch) wanted.add(rows.dispatch);
  if (rows.returned) wanted.add(rows.returned);
  const ofUnit = ordered.filter((update) => update && isLiveUpdate(update) && sameSerial(update.details?.item, serial));
  const inHouse = [...ofUnit].reverse().find((update) => update.status === "in_house_repair");
  if (inHouse) wanted.add(inHouse);
  if (closing) wanted.delete(closing);

  const lines: string[] = unbound.map(chargeText);
  for (const update of ordered) {
    if (!wanted.has(update)) continue;
    const remarks = update === rows.returned ? serviceCenterRemarks : "";
    lines.push(...describeEntry(update, billedBy.get(update) ?? [], remarks));
  }

  if (!rows.closing) return lines.join("\n").trim() || "Details not available.";
  if (closing) lines.push(...describeClosing(closing, billedBy.get(closing) ?? []));
  return lines.join("\n").trim() || "Status updated without details.";
}

/**
 * The "Resolution Details" text of one unit of an RMA.
 * A unit whose entries say who pays (every entry made with the current forms, and
 * every transport challan entry) is printed from its bill, and so is a unit billed
 * for more than one trip, because the older text has room for the last trip only.
 * A unit with only older entries prints exactly as it always did.
 */
export function deliveryChallanUnitContent(serviceRequest: any, serial: string, serviceCenterRemarks = ""): string {
  const statusUpdates: any[] = Array.isArray(serviceRequest?.statusUpdates) ? serviceRequest.statusUpdates : [];
  const rows = unitHistoryRows(statusUpdates, serial);
  const bill = unitBill(serviceRequest, serial);
  const billLines: ChargeLine[] = Array.isArray(bill?.lines) ? bill.lines : [];

  const times = (kind: string) => billLines.filter((line) => line.kind === kind).length;
  const fromBill =
    billLines.some((line) => isCompanyLine(line) || line.kind === "in_house_repair") ||
    times("outbound_courier") > 1 ||
    times("return_courier") > 1 ||
    times("return_service") > 1 ||
    // An entry that was undone counts here too: the older text falls back to the
    // newest entry, undone or not, and would print its amounts.
    statusUpdates.some(
      (update) => sameSerial(update?.details?.item, serial) && readChargeTo(update?.details?.chargeTo) !== undefined
    );
  if (!fromBill) {
    const text = deliveryChallanUnitText(rows, serviceCenterRemarks);
    // Closed or replaced with nothing typed: no entry of the unit names a payer, and the customer is billed
    // the estimate. It is printed when the unit was closed with the current forms (only those record who took
    // the product), or when another unit has a charge that names a payer. Older RMAs print as they always did.
    const closedNow =
      isLiveTerminalRow(rows.closing) &&
      (deliveryChallanHandoverText(rows.closing.details) !== "" ||
        statusUpdates.some((update) => isLiveUpdate(update) && readChargeTo(update?.details?.chargeTo) !== undefined));
    const estimates = closedNow
      ? billLines.filter((line) => line.kind === "intake_estimate").map(chargeText)
      : [];
    return [...estimates, text].join("\n");
  }

  return billedUnitText(statusUpdates, serial, rows, billLines, serviceCenterRemarks);
}

export interface ChallanChargeRow {
  label: string;
  amount: string;
  bold: boolean;
}

/**
 * The charges table at the foot of the delivery challan: what the customer owes,
 * what was received on the RMA so far and what is left. [] when there is nothing
 * to say (nothing owed, nothing received, nothing borne by the company).
 * The figures are the ones the balance on screen shows. The charge estimated at
 * intake for the whole RMA is in no unit's text, so while it is billed it has a row
 * of its own, as on the RMA slip, instead of being inside the service charges.
 * So have the estimates of units that are not on this challan (`serialsOnChallan`): they
 * are still in the shop, and the customer would not know what the amount is for.
 * Amounts the company bears are never printed: the unit's text says "No charge" for them.
 */
export function deliveryChallanChargeRows(serviceRequest: any, serialsOnChallan?: string[]): ChallanChargeRow[] {
  const money = getCollectibleBreakdown(serviceRequest);
  const companyBorne = parseAmount(money.companyBorne);
  const owesSomething =
    money.amountDue > 0 || money.serviceCharge > 0 || money.courierCharge > 0 || money.otherCharges > 0;
  if (!owesSomething && !(money.amountCollected > 0) && !(companyBorne > 0)) return [];

  const rows: ChallanChargeRow[] = [];
  if (owesSomething) {
    const lines = computeCharges(serviceRequest).lines;
    const overall = lines.find((line) => line.kind === "intake_overall")?.amount ?? 0;
    const onChallan = serialsOnChallan ? new Set(serialsOnChallan.map(serialKeyOf)) : null;
    const notOnChallan = lines
      .filter((line) => line.kind === "intake_estimate" && onChallan !== null && !onChallan.has(serialKeyOf(line.serial)))
      .reduce((sum, line) => sum + line.amount, 0);
    rows.push({ label: "Service Charges:", amount: rupees(money.serviceCharge - overall - notOnChallan), bold: false });
    rows.push({ label: "Courier / Delivery Charges:", amount: rupees(money.courierCharge), bold: false });
    if (notOnChallan !== 0) rows.push({ label: "Estimate for units not on this challan:", amount: rupees(notOnChallan), bold: false });
    if (overall !== 0) rows.push({ label: "Additional Service Charge:", amount: rupees(overall), bold: false });
    if (money.otherCharges !== 0) {
      rows.push({ label: "Other Charges:", amount: rupees(money.otherCharges), bold: false });
    }
  }
  rows.push({ label: "Total:", amount: rupees(money.amountDue), bold: true });
  rows.push({ label: "Received:", amount: rupees(money.amountCollected), bold: false });
  rows.push({ label: "Balance:", amount: rupees(money.balanceDue), bold: true });
  return rows;
}
