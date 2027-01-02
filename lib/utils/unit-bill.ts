// lib/utils/unit-bill.ts
// The bill of one unit as the closing forms show it: what the earlier entries bill, plus the
// entry being typed. Worked out with the one charge calculation (service-charges.ts). Pure, so the
// web forms use it directly and the server answers the mobile app with it (bill-preview).

import { normalizeSerial } from "@/lib/utils";
import { computeCharges, getCollectibleBreakdown, isLiveUpdate, parseAmount, unitBill, type ChargeLine } from "@/lib/utils/service-charges";
import { readChargeTo } from "@/lib/utils/status-details";

export function roundToPaise(amount: number): number {
    return Math.round(amount * 100) / 100;
}

/** What a number box holds, as an amount. Empty is 0. Null when it is not a number of zero or more. */
export function amountFromInput(text: unknown): number | null {
    const typed = String(text ?? "").trim();
    if (typed === "") return 0;
    const amount = Number(typed);
    if (!Number.isFinite(amount) || amount < 0) return null;
    return roundToPaise(amount);
}

/** "Rs. 450.00" */
export function rupees(amount: unknown): string {
    return `Rs. ${(Number(amount) || 0).toFixed(2)}`;
}

export function timeOf(value: unknown): number {
    const time = new Date(value as any).getTime();
    return Number.isFinite(time) ? time : 0;
}

/** The live history rows of one unit, oldest first. Rows saved together keep their stored order. */
export function liveRowsOfUnit(statusUpdates: unknown, serialNumber: string): any[] {
    const target = normalizeSerial(serialNumber);
    if (!Array.isArray(statusUpdates) || !target) return [];
    return statusUpdates
        .map((update, index) => ({ update, index, time: timeOf(update?.updatedAt) }))
        .filter(({ update }) => update && isLiveUpdate(update) && normalizeSerial(update.details?.item) === target)
        .sort((a, b) => a.time - b.time || a.index - b.index)
        .map(({ update }) => update);
}

/** The id given to the entry a form is about to add, so its lines can be told apart on the bill. */
export const PENDING_ENTRY_ID = "entry-being-added";

/** The RMA as it will be once the entry being typed is saved: the entry is added as its newest history row. */
export function withPendingEntry(service: any, status: string, details: Record<string, any>, now: number = Date.now()): any {
    const statusUpdates: any[] = Array.isArray(service?.statusUpdates) ? service.statusUpdates : [];
    const newest = statusUpdates.reduce((latest, update) => Math.max(latest, timeOf(update?.updatedAt)), 0);
    return {
        ...(service || {}),
        statusUpdates: [
            ...statusUpdates,
            { id: PENDING_ENTRY_ID, status, updatedAt: new Date(Math.max(now, newest + 1)).toISOString(), details },
        ],
    };
}

/** What this needs of a change that is picked on the RMA screen and not saved yet. */
export interface WaitingChange {
    serialNumber: string;
    newStatus: string;
    details?: Record<string, any>;
}

/**
 * The RMA as it will be once the changes waiting on its other units are saved with this one:
 * their charges are on the bill, and the money they collect is counted as received.
 */
export function withWaitingChanges(service: any, changes: WaitingChange[] | undefined, serialNumber: string): any {
    const target = normalizeSerial(serialNumber);
    const others = (changes || []).filter((change) => normalizeSerial(change.serialNumber) !== target);
    let result = service;
    for (const change of others) {
        const details = change.details || {};
        // The server stores a close recorded as "replaced" as a same day replacement.
        const status = change.newStatus === "closed" && details.resolution === "replaced" ? "same_day_replacement" : change.newStatus;
        result = withPendingEntry(result, status, { ...details, item: change.serialNumber, requestedStatus: change.newStatus });
        const collected = amountFromInput(String(details.amountCollectedNow ?? "")) ?? 0;
        if (collected <= 0) continue;
        if (Array.isArray(result.payments)) result = { ...result, payments: [...result.payments, { amount: collected }] };
        const fromServer = result.collectible?.amountCollected;
        if (fromServer !== undefined && fromServer !== null) {
            result = { ...result, collectible: { ...result.collectible, amountCollected: roundToPaise(parseAmount(fromServer) + collected) } };
        }
    }
    return result;
}

export interface UnitBillView {
    /** The unit's lines, oldest entry first: the customer's and the ones the company bears. */
    lines: ChargeLine[];
    customerTotal: number;
    companyBorne: number;
    /** The additional service charge estimated at intake for the whole RMA, while it is billed. Not in `customerTotal`. */
    overallEstimate: number;
    /** What the customer owes on the whole RMA. */
    rmaTotal: number;
    /** Payments recorded on the RMA so far; null when the RMA was not given. */
    received: number | null;
    balance: number | null;
}

/** The bill of one unit with the RMA's payments, from the RMA as it is now. */
export function unitBillView(service: any, serialNumber: string): UnitBillView {
    const bill = unitBill(service, serialNumber);
    const breakdown = getCollectibleBreakdown(service);
    const fromServer = service?.collectible?.amountCollected;
    const received = fromServer !== undefined && fromServer !== null
        ? parseAmount(fromServer)
        : Array.isArray(service?.payments) ? breakdown.amountCollected : null;
    return {
        lines: bill.lines,
        customerTotal: bill.customerTotal,
        companyBorne: bill.companyBorne,
        overallEstimate: overallEstimateOf(service),
        rmaTotal: breakdown.amountDue,
        received,
        balance: received === null ? null : Math.max(0, roundToPaise(breakdown.amountDue - received)),
    };
}

/** The additional service charge estimated at intake for the whole RMA, while it is billed. */
function overallEstimateOf(service: any): number {
    return computeCharges(service).lines.reduce((sum, line) => (line.kind === "intake_overall" ? sum + line.amount : sum), 0);
}

/**
 * True while a charge on this unit would take an estimate from intake off the customer's bill:
 * the unit's own one, or the one for the whole RMA when this is the last unit not charged yet.
 */
export function billHasEstimate(service: any, serialNumber: string): boolean {
    if (unitBill(service, serialNumber).lines.some((line) => line.kind === "intake_estimate" && line.payer !== "company")) return true;
    if (overallEstimateOf(service) <= 0) return false;
    const charged = withPendingEntry(service, "closed", { item: serialNumber, requestedStatus: "closed", chargeTo: "company" });
    return overallEstimateOf(charged) <= 0;
}

/**
 * The unit's estimate from intake when it is no longer billed and no repair charge of the
 * unit stands in its place; else 0. It is left off once an entry says who pays. Nothing is
 * missing when the company bears the unit's work.
 */
export function estimateLeftOffBill(service: any, serialNumber: string): number {
    const lines = unitBill(service, serialNumber).lines;
    if (lines.some((line) => line.group === "service")) return 0;
    const named = liveRowsOfUnit(service?.statusUpdates, serialNumber)
        .filter((update) => update.status !== "gone_for_service")
        .map((update) => readChargeTo(update.details?.chargeTo))
        .filter((payer) => payer !== undefined);
    if (named[named.length - 1] === "company") return 0;
    const target = normalizeSerial(serialNumber);
    for (const product of service?.servicedProducts || []) {
        for (const item of product?.items || []) {
            if (normalizeSerial(item?.serialNumber) === target) return Math.max(0, roundToPaise(parseAmount(item?.serviceCharge)));
        }
    }
    return 0;
}

export interface BillRow {
    label: string;
    detail: string;
    /** "Rs. 450.00", or "No charge (company)" for work the company bears. */
    amountText: string;
    /** The history entry the line can be corrected in; "" for the estimate, a transport challan's note and the entry being added. */
    editId: string;
    pending: boolean;
}

export function billRow(line: ChargeLine): BillRow {
    const pending = line.sourceUpdateId === PENDING_ENTRY_ID;
    return {
        label: line.label,
        detail: line.detail || "",
        amountText: line.payer === "company" ? "No charge (company)" : rupees(line.amount),
        editId: !pending && line.sourceUpdateId && line.sourceStatus !== "informationUpdated" ? line.sourceUpdateId : "",
        pending,
    };
}

/** What the mobile app asks for while a closing form is filled in. */
export interface UnitBillRequest {
    serialNumber: string;
    /** The closing entry as typed so far (the keys `closingPreviewDetails` gives), added to the bill. */
    entry?: { status: string; details: Record<string, any> };
    /** Changes picked on other units and not saved yet. */
    waiting?: WaitingChange[];
    /** A stored entry that is being edited: the estimate is judged as if that entry were not there. */
    withoutEntryId?: string;
}

export interface UnitBillAnswer {
    bill: Omit<UnitBillView, "lines"> & { lines: Array<BillRow & { payer: ChargeLine["payer"] }> };
    /** `billHasEstimate`: a charge typed now takes an estimate from intake off the bill. */
    estimateOnBill: boolean;
    /** `estimateLeftOffBill`: an estimate that is not billed and nothing stands in its place. */
    estimateLeftOff: number;
}

/** The bill of a unit, as the closing form of the website works it out, for a client that has no copy of the rules. */
export function unitBillAnswer(service: any, request: UnitBillRequest): UnitBillAnswer {
    const { serialNumber, entry, waiting, withoutEntryId } = request;
    const source = withWaitingChanges(
        withoutEntryId
            ? { ...service, statusUpdates: (service?.statusUpdates || []).filter((update: any) => String(update?.id ?? "") !== withoutEntryId) }
            : service,
        waiting,
        serialNumber
    );
    const view = unitBillView(entry ? withPendingEntry(source, entry.status, { ...entry.details, item: serialNumber, requestedStatus: entry.status }) : source, serialNumber);
    return {
        bill: { ...view, lines: view.lines.map((line) => ({ ...billRow(line), payer: line.payer })) },
        estimateOnBill: billHasEstimate(source, serialNumber),
        estimateLeftOff: estimateLeftOffBill(source, serialNumber),
    };
}
