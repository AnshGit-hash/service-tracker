// components/modals/status-entry-edit.ts
// The entry editor without its screen: what it shows for a stored history row, and what it
// sends back. The details of each status are read and built by the functions the "add status"
// form uses (status-form-sections.tsx). This file adds what only an edit needs: everything
// the form does not show is sent back as it was stored, because the server replaces the
// whole details object.
import { normalizeSerial } from "@/lib/utils";
import { parseAmount } from "@/lib/utils/service-charges";
import { defaultChargeTo, readChargeTo, readRepairLines, type ChargeTo } from "@/lib/utils/status-details";
import {
    CLOSING_LINE_NAME,
    IN_HOUSE_LINE_NAME,
    PAYMENT_DETAIL_KEYS,
    SERVICE_CENTER_KEYS,
    SERVICE_CENTER_LINE_NAME,
    amountFromInput,
    backFromServiceAmount,
    billHasEstimate,
    buildBackFromServiceDetails,
    buildCloseDetails,
    buildGoneForServiceDetails,
    buildInHouseRepairDetails,
    buildRejectedDetails,
    buildReplacementDetails,
    buildServiceCenterDetails,
    closingAmount,
    closingAsksWhoPays,
    emptyCarrier,
    emptyHandover,
    emptyRepairLines,
    emptyServiceCenter,
    goneForServiceAsksWhoPays,
    namesHandover,
    noDamageFound,
    readBackFromServiceValues,
    readCloseValues,
    readGoneForServiceValues,
    readInHouseRepairValues,
    readRejectedValues,
    readReplacementValues,
    readServiceCenter,
    readWhoPays,
    repairLinesFormTotal,
    replacementAmount,
    structuredDetailKeys,
    unitWithDamageFound,
    whoPaysHint,
    whoPaysReasonRequired,
    type BuildResult,
    type CarrierValue,
    type ClosingContext,
    type DamageFoundValue,
    type HandoverValue,
    type PayerContext,
    type RepairLineValue,
    type ReplacementValues,
    type ServiceCenterContact,
    type ServiceCenterValue,
    type WhoPaysValue,
} from "./status-form-sections";

/** The form an entry is edited in. A close where the unit was replaced has the form of a replacement. */
export type EntryKind = "gone_for_service" | "in_house_repair" | "back_from_service" | "closed" | "same_day_replacement" | "rejected_for_service" | "other";

export interface CustomField {
    key: string;
    value: string;
    /** Set for a detail the row already had. */
    storedKey?: string;
}

/** Everything that can be typed in the editor. A status uses only the fields of its own form. */
export interface EntryForm {
    serviceCenter: ServiceCenterValue;
    carrier: CarrierValue;
    lines: RepairLineValue[];
    engineerName: string;
    notes: string;
    billDetails: string;
    finalEstimate: string;
    informCustomer: boolean;
    damage: DamageFoundValue;
    newSerial: string;
    customerPayableCharge: string;
    otherCharges: string;
    chargeNotes: string;
    handover: HandoverValue;
    handoverNotes: string;
    reason: string;
    /** Null until the operator picks who pays: see `payerOfEntry`. */
    payer: ChargeTo | null;
    payerReason: string;
    custom: CustomField[];
}

/** A history row as the editor opened it. */
export interface OpenedEntry {
    status: string;
    kind: EntryKind;
    /** The serial of the unit the row is about. */
    serial: string;
    stored: Record<string, any>;
    unit: any;
    /** The form as it was filled in from the row. */
    opening: EntryForm;
    /** An in-house repair saved by the mobile app, or before this form existed, names a service center. */
    hasCenter: boolean;
    /** Fields shown only because the row has them. */
    shows: { lines: boolean; payableCharge: boolean; otherCharges: boolean; handoverNotes: boolean };
    /** What the row billed by itself when it was opened. */
    storedAmount: number;
    /** Without this row the customer would be billed the estimate from intake. */
    estimateOnBill: boolean;
}

// Written by the server or by a transport challan, not by staff: never shown as a detail to edit.
const SERVER_KEYS = [
    "item", "from", "to", "requestedStatus", "approvalOtp", "challanUrl", "changes",
    "reversed", "voided", "reversedAt", "reversalReason", "reversedByUserId", "reversalOfReceiveAt",
    "chargeSource", "challanNumber", "batchTotalCourierCharge", "batchItemCount", "carriedFromUpdateId",
    "takenOffChallanNumber", "stockRecordId", "undoOfUpdateId", "serviceCenterAction",
    "awaitingServiceCenterReturn", "customerHandedOver", "closedAsReplaced",
];

/**
 * The keys the server puts back when an edit leaves them out (EDIT_KEPT_WHEN_ABSENT_KEYS in
 * lib/services/serviceRequest.service.ts). One of them that is taken off the row is sent empty.
 */
export const KEPT_WHEN_LEFT_OUT: readonly string[] = [
    "partsAndServices", "repairCharge", "totalAmount", "chargeTo", "chargeToReason", "informCustomer", "dispatchMode", "receiveMode", "personName",
    "handoverMode", "receivedByName", "receivedByPhone", "handoverCourierName", "handoverDocketNumber", "waterDamage", "physicalDamage", "notes",
];

const has = (details: Record<string, any>, key: string) => Object.prototype.hasOwnProperty.call(details, key);
const isBlank = (value: unknown) => value === undefined || value === null || (typeof value === "string" && (value.trim() === "" || value.trim() === "null"));
const sameText = (a: unknown, b: unknown) => !isBlank(a) && !isBlank(b) && String(a).trim() === String(b).trim();
const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function detailsOf(entry: { details?: unknown } | null | undefined): Record<string, any> {
    const details = entry?.details;
    return details && typeof details === "object" && !Array.isArray(details) ? (details as Record<string, any>) : {};
}

function kindOf(status: string, stored: Record<string, any>): EntryKind {
    if (status === "closed" && (stored.resolution === "replaced" || (Array.isArray(stored.replacements) && stored.replacements.length > 0))) return "same_day_replacement";
    const kinds: string[] = ["gone_for_service", "in_house_repair", "back_from_service", "closed", "same_day_replacement", "rejected_for_service"];
    return kinds.includes(status) ? (status as EntryKind) : "other";
}

function structuredKeysOf(kind: EntryKind): string[] {
    // The center of an old in-house row is edited as a center, or kept: never as loose text.
    return kind === "in_house_repair" ? [...structuredDetailKeys(kind), ...SERVICE_CENTER_KEYS] : structuredDetailKeys(kind);
}

/**
 * Second copies the mobile app writes next to a value: changing the value changes the copy,
 * so the row never says two different things. Returns copy -> the key it repeats.
 */
function copiesIn(kind: EntryKind, stored: Record<string, any>): Record<string, string> {
    const copies: Record<string, string> = {};
    if (kind === "rejected_for_service") {
        // The app writes the reason as a note, without `reason`.
        for (const key of ["notes", "remarks"]) {
            if (has(stored, key) && (isBlank(stored.reason) || sameText(stored[key], stored.reason))) copies[key] = "reason";
        }
        return copies;
    }
    const closes = kind === "closed" || kind === "same_day_replacement";
    for (const key of ["notes", "remarks"]) {
        // At close the app writes one note as the handover note or the charge note, and again here.
        const original = [...(closes ? ["handoverNotes", "chargeNotes"] : []), ...(key === "remarks" ? ["notes"] : [])].find((other) => sameText(stored[key], stored[other]));
        if (original) copies[key] = original;
    }
    const billed = kind === "closed" ? "totalAmount" : kind === "same_day_replacement" ? "customerPayableCharge" : null;
    if (billed && has(stored, "repairCost") && has(stored, billed) && parseAmount(stored.repairCost) === parseAmount(stored[billed])) copies.repairCost = billed;
    return copies;
}

/** Details the form does not show. They are sent back exactly as stored. */
function isKeptAsStored(key: string, value: unknown): boolean {
    return SERVER_KEYS.includes(key)
        || PAYMENT_DETAIL_KEYS.includes(key)
        || key === "replacementStockId"
        // A note stored letter by letter under 0, 1, 2, ... by an old version.
        || /^\d+$/.test(key)
        || (typeof value === "object" && value !== null);
}

/** The details no form knows, as free-text fields. */
function customFieldsOf(kind: EntryKind, stored: Record<string, any>): CustomField[] {
    const structured = new Set(structuredKeysOf(kind));
    const copies = copiesIn(kind, stored);
    return Object.entries(stored)
        .filter(([key, value]) => !structured.has(key) && !has(copies, key) && !isKeptAsStored(key, value))
        .map(([key, value]) => ({ key, value: value === null || value === undefined ? "" : String(value), storedKey: key }));
}

function unitOf(service: any, serial: string): any {
    const target = normalizeSerial(serial);
    if (!target) return undefined;
    for (const product of service?.servicedProducts || []) {
        for (const item of product?.items || []) {
            if (normalizeSerial(item?.serialNumber) === target) return item;
        }
    }
    return undefined;
}

const emptyForm = (): EntryForm => ({
    serviceCenter: emptyServiceCenter(), carrier: emptyCarrier(), lines: emptyRepairLines(), engineerName: "", notes: "", billDetails: "", finalEstimate: "",
    informCustomer: false, damage: noDamageFound(), newSerial: "", customerPayableCharge: "", otherCharges: "", chargeNotes: "", handover: emptyHandover(),
    handoverNotes: "", reason: "", payer: null, payerReason: "", custom: [],
});

function readForm(kind: EntryKind, stored: Record<string, any>, centers: ServiceCenterContact[]): EntryForm {
    const form: EntryForm = { ...emptyForm(), payerReason: readWhoPays(stored).reason, custom: customFieldsOf(kind, stored) };
    switch (kind) {
        case "gone_for_service": {
            const { serviceCenter, carrier } = readGoneForServiceValues(stored, centers);
            return { ...form, serviceCenter, carrier };
        }
        case "in_house_repair": {
            const { engineerName, lines, damage, notes } = readInHouseRepairValues(stored);
            return { ...form, engineerName, lines, damage, notes, serviceCenter: readServiceCenter(stored, centers) };
        }
        case "back_from_service": {
            const { carrier, lines, billDetails, finalEstimate, informCustomer, damage } = readBackFromServiceValues(stored);
            return { ...form, carrier, lines, billDetails, finalEstimate, informCustomer, damage };
        }
        case "closed": {
            const { lines, handoverNotes, customerPayableCharge, chargeNotes, otherCharges = "", handover } = readCloseValues(stored);
            return { ...form, lines, handoverNotes, customerPayableCharge, chargeNotes, otherCharges, handover };
        }
        case "same_day_replacement": {
            const read = readReplacementValues(stored);
            return {
                ...form, newSerial: read.unit.newSerial, customerPayableCharge: read.customerPayableCharge, chargeNotes: read.chargeNotes, handover: read.handover,
                lines: read.lines ?? emptyRepairLines(), otherCharges: read.otherCharges ?? "", handoverNotes: read.handoverNotes ?? "",
            };
        }
        case "rejected_for_service":
            return { ...form, ...readRejectedValues(stored) };
        default:
            return form;
    }
}

/** What the entry bills by itself, as typed so far. */
export function entryAmount(opened: Pick<OpenedEntry, "kind" | "shows">, form: EntryForm): number {
    switch (opened.kind) {
        case "gone_for_service": return amountFromInput(form.carrier.charge) ?? 0;
        case "in_house_repair": return repairLinesFormTotal(form.lines);
        case "back_from_service": return backFromServiceAmount(form);
        case "closed": return closingAmount(form);
        case "same_day_replacement": return replacementAmount({ ...form, lines: opened.shows.lines ? form.lines : undefined });
        default: return 0;
    }
}

/** The part of it that stands in place of the estimate from intake: repair and service, without courier and other charges. */
function entryServiceAmount(opened: Pick<OpenedEntry, "kind" | "shows">, form: EntryForm): number {
    if (opened.kind === "gone_for_service") return 0;
    return entryAmount(opened, { ...form, carrier: { ...form.carrier, charge: "" }, otherCharges: "" });
}

/** Reads a history row for the editor. `service` is the RMA as the server has it now. */
export function openEntry(service: any, entry: { id?: string; status: string; details?: unknown }, centers: ServiceCenterContact[]): OpenedEntry {
    const stored = detailsOf(entry);
    const kind = kindOf(entry.status, stored);
    const firstReplacement = Array.isArray(stored.replacements) ? stored.replacements[0] : undefined;
    const serial = String((isBlank(stored.item) ? firstReplacement?.oldSerial : stored.item) ?? "").trim();
    const opening = readForm(kind, stored, centers);
    const shows = {
        lines: kind === "in_house_repair" || kind === "back_from_service" || kind === "closed" || (kind === "same_day_replacement" && readReplacementValues(stored).lines !== undefined),
        payableCharge: kind === "same_day_replacement" || (kind === "closed" && (opening.customerPayableCharge !== "" || opening.chargeNotes !== "")),
        otherCharges: opening.otherCharges !== "",
        handoverNotes: kind === "closed" || (kind === "same_day_replacement" && readReplacementValues(stored).handoverNotes !== undefined),
    };
    const isClosing = kind === "closed" || kind === "same_day_replacement";
    const withoutEntry = { ...(service || {}), statusUpdates: (service?.statusUpdates || []).filter((update: any) => update?.id !== entry.id) };
    return {
        status: entry.status,
        kind,
        serial,
        stored,
        unit: unitOf(service, serial),
        opening,
        hasCenter: kind === "in_house_repair" && ["serviceCenterId", "serviceCenterName", "serviceCenterPhone", "serviceCenterAddress", "address"].some((key) => !isBlank(stored[key])),
        shows,
        storedAmount: entryAmount({ kind, shows }, opening),
        estimateOnBill: isClosing && billHasEstimate(withoutEntry, serial),
    };
}

// --- Who pays ----------------------------------------------------------------

export interface EntryPayer {
    ctx: PayerContext;
    whoPays: WhoPaysValue;
    hint: string;
    /** The choice is on screen. */
    asked: boolean;
    reasonRequired: boolean;
}

/**
 * Who pays for the entry, as the form stands now. Until the operator picks:
 * - the payer the row names stays, but one that was only the suggestion follows it: damage
 *   ticked now moves a repair from the company to the customer, as in the "add status" form;
 * - a row that names nobody is billed to the customer, as it is today. Only when it had no
 *   amount and gets its first one here (parts added when the repair is done) the suggestion counts.
 */
export function payerOfEntry(opened: OpenedEntry, form: EntryForm): EntryPayer {
    const findsDamage = opened.kind === "in_house_repair" || opened.kind === "back_from_service";
    const suggestedWith = (damage: DamageFoundValue) => defaultChargeTo(findsDamage ? unitWithDamageFound(opened.unit, damage) : opened.unit);
    const defaultPayer = suggestedWith(form.damage);
    const storedChargeTo = readChargeTo(opened.stored.chargeTo);
    const amount = entryAmount(opened, form);

    let chargeTo: ChargeTo;
    if (form.payer) chargeTo = form.payer;
    else if (storedChargeTo) chargeTo = storedChargeTo === suggestedWith(opened.opening.damage) && opened.opening.payerReason === "" ? defaultPayer : storedChargeTo;
    else chargeTo = opened.storedAmount === 0 && amount > 0 ? defaultPayer : "customer";

    const firstServiceAmount = entryServiceAmount(opened, opened.opening) === 0 && entryServiceAmount(opened, form) > 0;
    const ctx: PayerContext = { mode: "edit", defaultPayer, storedChargeTo, firstServiceAmount };
    const whoPays: WhoPaysValue = { chargeTo, reason: form.payerReason };
    const asked = opened.kind === "gone_for_service"
        ? goneForServiceAsksWhoPays(form)
        : findsDamage || ((opened.kind === "closed" || opened.kind === "same_day_replacement") && closingAsksWhoPays(amount, opened));
    return {
        ctx,
        whoPays,
        hint: whoPaysHint(findsDamage ? unitWithDamageFound(opened.unit, form.damage) : opened.unit),
        asked,
        reasonRequired: whoPaysReasonRequired(whoPays, ctx),
    };
}

// --- Saving ------------------------------------------------------------------

function pick(details: Record<string, any>, keys: readonly string[]): Record<string, any> {
    return Object.fromEntries(keys.filter((key) => has(details, key)).map((key) => [key, details[key]]));
}

/** The service center block of an old in-house row: as stored, as picked now, or off the row when its name was cleared. */
function inHouseCenterKeys(opened: OpenedEntry, form: EntryForm, centers: ServiceCenterContact[]): BuildResult {
    if (!opened.hasCenter || sameValue(form.serviceCenter, opened.opening.serviceCenter)) {
        return { ok: true, details: pick(opened.stored, SERVICE_CENTER_KEYS.filter((key) => key !== "engineerName")) };
    }
    if (form.serviceCenter.mode === "manual" && form.serviceCenter.name.trim() === "") return { ok: true, details: {} };
    const center = buildServiceCenterDetails(form.serviceCenter, centers);
    if (!center.ok) return center;
    const { engineerName: centerName, ...keys } = center.details;
    // The app has one name for both: while it was not changed here it follows the center.
    const engineerWasCenter = sameText(opened.opening.engineerName, opened.opening.serviceCenter.name) && form.engineerName === opened.opening.engineerName;
    return { ok: true, details: engineerWasCenter ? { ...keys, engineerName: centerName } : keys };
}

function buildStatusDetails(opened: OpenedEntry, form: EntryForm, centers: ServiceCenterContact[]): BuildResult {
    const { ctx, whoPays } = payerOfEntry(opened, form);
    const closingCtx: ClosingContext = {
        ...ctx,
        serialNumber: opened.serial,
        estimateOnBill: opened.estimateOnBill,
        storedAmount: opened.storedAmount,
        handoverRequired: namesHandover(opened.stored),
        newSerialRequired: opened.opening.newSerial !== "",
    };
    const unit = { choice: "manual" as const, stockId: "", newSerial: form.newSerial };
    const otherCharges = opened.shows.otherCharges ? form.otherCharges : undefined;
    switch (opened.kind) {
        case "gone_for_service": {
            const keepCenter = sameValue(form.serviceCenter, opened.opening.serviceCenter) ? pick(opened.stored, SERVICE_CENTER_KEYS) : undefined;
            return buildGoneForServiceDetails({ serviceCenter: form.serviceCenter, carrier: form.carrier, whoPays }, { ...ctx, centers, keepCenter });
        }
        case "in_house_repair": {
            const repair = buildInHouseRepairDetails({ engineerName: form.engineerName, lines: form.lines, whoPays, damage: form.damage, notes: form.notes }, ctx);
            if (!repair.ok) return repair;
            const center = inHouseCenterKeys(opened, form, centers);
            return center.ok ? { ok: true, details: { ...repair.details, ...center.details } } : center;
        }
        case "back_from_service":
            return buildBackFromServiceDetails({ ...form, whoPays }, ctx);
        case "closed":
            return buildCloseDetails({
                resolution: "repaired", handoverNotes: form.handoverNotes, lines: form.lines, unit, customerPayableCharge: form.customerPayableCharge,
                chargeNotes: form.chargeNotes, whoPays, handover: form.handover, otherCharges,
            }, closingCtx);
        case "same_day_replacement": {
            const values: ReplacementValues = {
                unit, customerPayableCharge: form.customerPayableCharge, chargeNotes: form.chargeNotes, whoPays, handover: form.handover, otherCharges,
                ...(opened.shows.handoverNotes ? { handoverNotes: form.handoverNotes } : {}),
                ...(opened.stored.resolution === "replaced" ? { closedAsReplaced: true } : {}),
                ...(opened.shows.lines ? { lines: form.lines } : {}),
            };
            return buildReplacementDetails(values, closingCtx);
        }
        case "rejected_for_service":
            return buildRejectedDetails({ reason: form.reason, handover: form.handover }, { mode: "edit" });
        default:
            return { ok: true, details: {} };
    }
}

const FALLBACK_LINE_NAMES: Partial<Record<EntryKind, string>> = {
    in_house_repair: IN_HOUSE_LINE_NAME,
    back_from_service: SERVICE_CENTER_LINE_NAME,
    closed: CLOSING_LINE_NAME,
    same_day_replacement: CLOSING_LINE_NAME,
};

/** Takes out of the built details what would make an old row say more than it did, without anything being typed. */
function withoutEmptyAdditions(opened: OpenedEntry, details: Record<string, any>): Record<string, any> {
    const { stored, kind } = opened;
    const next = { ...details };
    // The editor shows an amount without lines as one line. Under that stand-in name it is not stored as a part:
    // the documents go on printing what the service center wrote, and the amount is billed all the same.
    const lines = next.partsAndServices;
    if (Array.isArray(lines) && lines.length === 1 && lines[0].name === FALLBACK_LINE_NAMES[kind] && readRepairLines(stored.partsAndServices).length === 0) delete next.partsAndServices;
    if (kind === "closed" && !has(stored, "resolution")) delete next.resolution;
    for (const [mode, docket] of [["dispatchMode", "docketNumber"], ["receiveMode", "inboundDocketNumber"]]) {
        if (!has(stored, mode) && next[mode] === "courier" && isBlank(next.courierName) && isBlank(next[docket])) delete next[mode];
    }
    for (const [key, value] of Object.entries(next)) {
        if (!has(stored, key) && (value === "" || value === false || (Array.isArray(value) && value.length === 0))) delete next[key];
    }
    return next;
}

/** The whole details object to save, or what is wrong with what was typed. */
export function buildEntryDetails(opened: OpenedEntry, form: EntryForm, centers: ServiceCenterContact[]): BuildResult {
    const { stored, kind } = opened;
    const builtDetails = buildStatusDetails(opened, form, centers);
    if (!builtDetails.ok) return builtDetails;
    const details = withoutEmptyAdditions(opened, builtDetails.details);

    // The reason is only asked for against the suggestion. When the suggestion has come to agree with the row since
    // (the unit's warranty or damage was corrected), the reason that was given then is still the row's.
    if (details.chargeTo === stored.chargeTo && details.chargeToReason === "" && form.payerReason === opened.opening.payerReason && has(stored, "chargeToReason")) details.chargeToReason = stored.chargeToReason;

    // An old row can name more than one replaced unit, or none: the others are kept.
    if (Array.isArray(stored.replacements)) {
        if (!has(details, "replacements")) details.replacements = stored.replacements;
        else if (stored.replacements.length > 1) details.replacements = [...details.replacements, ...stored.replacements.slice(1)];
    }

    const structured = structuredKeysOf(kind);
    const copies = copiesIn(kind, stored);
    for (const [key, value] of Object.entries(stored)) {
        if (!has(details, key) && !structured.includes(key) && !has(copies, key) && isKeptAsStored(key, value)) details[key] = value;
    }
    if (has(stored, "replacementStockId")) details.replacementStockId = stored.replacementStockId;

    const named = new Set<string>();
    for (const field of form.custom) {
        const key = field.key.trim();
        if (!key) continue;
        const isNew = key !== field.storedKey;
        if (isNew && (structured.includes(key) || has(copies, key) || isKeptAsStored(key, undefined))) return { ok: false, error: `"${key}" cannot be used as the name of a custom detail. Use another name.` };
        if (named.has(key)) return { ok: false, error: `There are two custom details named "${key}". Use another name for one of them.` };
        named.add(key);
        const untouched = !isNew && field.value === (stored[key] === null || stored[key] === undefined ? "" : String(stored[key]));
        details[key] = untouched ? stored[key] : field.value;
    }
    for (const field of opened.opening.custom) {
        const key = field.storedKey as string;
        if (!named.has(key) && KEPT_WHEN_LEFT_OUT.includes(key)) details[key] = "";
    }

    for (const [copy, original] of Object.entries(copies)) {
        const value = details[original];
        if (!isBlank(value)) details[copy] = value;
        else if (KEPT_WHEN_LEFT_OUT.includes(copy)) details[copy] = "";
    }
    return { ok: true, details };
}
