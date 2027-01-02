// components/modals/status-form-sections.tsx
// The parts the "add status" form and the entry editor share: the controls, and the
// functions that turn what was typed into the details of a history row and back.
// Both forms call the same functions, so they cannot write different keys.
"use client"

import { useId, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Combobox } from "@/components/ui/combobox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { normalizeSerial } from "@/lib/utils";
import { computeCharges, getCollectibleBreakdown, isFlagSet, isLiveUpdate, parseAmount, unitBill, type ChargeLine } from "@/lib/utils/service-charges";
import {
    damageLabel,
    readChargeTo,
    readRepairLines,
    repairLinesTotal,
    type CarrierMode,
    type ChargeTo,
    type HandoverMode,
} from "@/lib/utils/status-details";

// =============================================================================
// Pure part: form values <-> details of a history row
// =============================================================================

/**
 * "add": a new history row. "edit": an existing row is saved again. The server keeps
 * some keys of the stored row when an edit leaves them out, so in "edit" a cleared
 * field is written as an empty value; in "add" it is simply left out.
 */
export type BuildMode = "add" | "edit";

export type BuildResult =
    | { ok: true; details: Record<string, any> }
    | { ok: false; error: string };

const built = (details: Record<string, any>): BuildResult => ({ ok: true, details });
const refused = (error: string): BuildResult => ({ ok: false, error });

function roundToPaise(amount: number): number {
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

/** A stored amount as the text of a number box. Zero, and anything that is not an amount, is empty. */
export function amountToInput(value: unknown): string {
    const amount = roundToPaise(parseAmount(value));
    return amount > 0 ? String(amount) : "";
}

/** A stored text value. The mobile app saves an empty value back as the word "null". */
function textOf(value: unknown): string {
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    if (typeof value !== "string") return "";
    const text = value.trim();
    return text === "null" ? "" : text;
}

function isBlankValue(value: unknown): boolean {
    return value === undefined || value === null || (typeof value === "string" && (value.trim() === "" || value.trim() === "null"));
}

/** "Rs. 450.00" */
export function rupees(amount: unknown): string {
    return `Rs. ${(Number(amount) || 0).toFixed(2)}`;
}

// --- Who pays ----------------------------------------------------------------

export interface WhoPaysValue {
    chargeTo: ChargeTo;
    reason: string;
}

export interface PayerContext {
    mode: BuildMode;
    /** `defaultChargeTo(unit)`: what the form preselects. */
    defaultPayer: ChargeTo;
    /** Edit only: the payer the stored row names, `readChargeTo(stored.chargeTo)`. Undefined when it names none. */
    storedChargeTo?: ChargeTo;
    /** Edit only: the row billed no repair or service amount so far and gets its first one now. */
    firstServiceAmount?: boolean;
}

type UnitForPayer = { inWarranty?: unknown; waterDamage?: unknown; physicalDamage?: unknown } | null | undefined;

/** Why the form suggests this payer, in a few words. */
export function whoPaysHint(unit: UnitForPayer): string {
    if (!unit) return "";
    if (!isFlagSet(unit.inWarranty)) return "Out of warranty";
    const damage = damageLabel(unit);
    return damage ? `${damage} marked` : "In warranty, no damage marked";
}

/** The unit as it will be once the damage ticked in this form is saved. */
export function unitWithDamageFound(unit: UnitForPayer, found: DamageFoundValue): UnitForPayer {
    if (!unit) return unit;
    return {
        inWarranty: unit.inWarranty,
        waterDamage: isFlagSet(unit.waterDamage) || found.waterDamage,
        physicalDamage: isFlagSet(unit.physicalDamage) || found.physicalDamage,
    };
}

/** A reason is asked for when the choice goes against the suggestion. An edit that leaves the stored payer alone needs none. */
export function whoPaysReasonRequired(value: WhoPaysValue, ctx: PayerContext): boolean {
    if (value.chargeTo === ctx.defaultPayer) return false;
    if (ctx.mode === "edit" && value.chargeTo === (ctx.storedChargeTo ?? "customer")) return false;
    return true;
}

export function whoPaysError(value: WhoPaysValue, ctx: PayerContext): string | null {
    if (!whoPaysReasonRequired(value, ctx) || value.reason.trim() !== "") return null;
    return value.chargeTo === "company"
        ? "Give the reason the company bears this charge."
        : "Give the reason the customer pays this charge.";
}

/** A row that names no payer is billed to the customer. */
export function readWhoPays(details: Record<string, any> | null | undefined): WhoPaysValue {
    return { chargeTo: readChargeTo(details?.chargeTo) ?? "customer", reason: textOf(details?.chargeToReason) };
}

interface PayerRule {
    /** The choice is on screen. When it is not, nothing the operator cannot see is changed. */
    shown: boolean;
    /** A new row names the customer as payer too (false: only when there is something to pay for). */
    nameCustomer: boolean;
    /** A new row with the choice hidden still names the suggested payer. */
    nameDefaultWhenHidden?: boolean;
}

function payerKeys(value: WhoPaysValue, ctx: PayerContext, rule: PayerRule): Record<string, any> {
    if (!rule.shown) {
        return ctx.mode === "add" && rule.nameDefaultWhenHidden ? { chargeTo: ctx.defaultPayer } : {};
    }
    // An edited row that names no payer is left that way while what it bills stays of the same kind, so the
    // totals of older RMAs do not move. Its first service amount names the payer, as it does in a new row:
    // an amount nobody is named for would take the intake estimates of all other units off the bill.
    const write = ctx.mode === "add"
        ? rule.nameCustomer || value.chargeTo === "company"
        : ctx.storedChargeTo !== undefined || ctx.firstServiceAmount === true || value.chargeTo === "company";
    const reason = value.chargeTo !== ctx.defaultPayer ? value.reason.trim() : "";
    // The reason that was asked for is kept even when the payer itself is not named.
    if (!write) return reason !== "" ? { chargeToReason: reason } : {};
    return {
        chargeTo: value.chargeTo,
        ...(reason !== "" || ctx.mode === "edit" ? { chargeToReason: reason } : {}),
    };
}

// --- Service center ----------------------------------------------------------

export interface ServiceCenterContact {
    _id: string;
    name: string;
    phone?: string;
    address?: string;
    email?: string;
}

export interface ServiceCenterValue {
    /** "registered": one of the saved centers. "manual": typed here (a new center). */
    mode: "registered" | "manual";
    selectedId: string;
    name: string;
    phone: string;
    address: string;
}

export const emptyServiceCenter = (): ServiceCenterValue => ({ mode: "registered", selectedId: "", name: "", phone: "", address: "" });

/** A saved center as the picker lists it. */
function serviceCenterLabel(center: ServiceCenterContact): string {
    return `${center.name}${center.phone ? ` (${center.phone})` : ""}`;
}

const sameText = (a: unknown, b: unknown) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();

/** The saved center meant by what the picker holds: its id, its line in the list, or its name when only one has it. */
export function matchServiceCenter(text: string, centers: ServiceCenterContact[]): ServiceCenterContact | undefined {
    if (text.trim() === "") return undefined;
    const exact = centers.find((center) => center._id === text || sameText(serviceCenterLabel(center), text));
    if (exact) return exact;
    const named = centers.filter((center) => sameText(center.name, text));
    return named.length === 1 ? named[0] : undefined;
}

/**
 * Switches the picker to a new center, named by what was typed in the search. The phone
 * and address of a saved center are not carried over: the server finds a saved center by
 * its phone, so a new name with an old phone would be stored as the old center.
 */
export function toNewServiceCenter(value: ServiceCenterValue, centers: ServiceCenterContact[], typed?: string): ServiceCenterValue {
    const searched = centers.some((center) => center._id === value.selectedId) ? "" : value.selectedId;
    const name = (typed ?? searched).trim();
    const ownDetails = !centers.some((center) => sameText(center.name, value.name)) && (name === "" || sameText(name, value.name));
    return {
        mode: "manual",
        selectedId: "",
        name: name || (ownDetails ? value.name : ""),
        phone: ownDetails ? value.phone : "",
        address: ownDetails ? value.address : "",
    };
}

export function buildServiceCenterDetails(value: ServiceCenterValue, centers: ServiceCenterContact[]): BuildResult {
    if (value.mode === "registered") {
        const selected = centers.find((center) => center._id === value.selectedId);
        if (!selected) return refused("Please select a registered service center.");
        return built({
            serviceCenterSource: "registered",
            serviceCenterId: selected._id,
            serviceCenterName: selected.name,
            serviceCenterPhone: selected.phone || "",
            serviceCenterAddress: selected.address || "",
            address: selected.address || "",
            engineerName: selected.name,
        });
    }
    const name = value.name.trim();
    if (!name) return refused("Please enter the service center name.");
    return built({
        serviceCenterSource: "manual",
        serviceCenterName: name,
        serviceCenterPhone: value.phone.trim(),
        serviceCenterAddress: value.address.trim(),
        address: value.address.trim(),
        engineerName: name,
    });
}

/** Pass the saved centers when they are loaded: a stored center that is no longer saved is shown as typed. */
export function readServiceCenter(details: Record<string, any> | null | undefined, centers?: ServiceCenterContact[]): ServiceCenterValue {
    const d = details || {};
    const selectedId = textOf(d.serviceCenterId);
    // A typed center is saved by the server and gets an id: it is then one of the saved centers.
    const known = centers ? centers.some((center) => center._id === selectedId) : d.serviceCenterSource !== "manual";
    const registered = selectedId !== "" && known;
    return {
        mode: registered ? "registered" : "manual",
        selectedId: registered ? selectedId : "",
        name: textOf(d.serviceCenterName) || textOf(d.engineerName),
        phone: textOf(d.serviceCenterPhone),
        address: textOf(d.serviceCenterAddress) || textOf(d.address),
    };
}

// --- Who carries it ----------------------------------------------------------

export type CarrierDirection = "outbound" | "inbound";

export interface CarrierValue {
    mode: CarrierMode;
    courierName: string;
    docketNumber: string;
    personName: string;
    /** Courier or carrying charge, as typed. */
    charge: string;
}

export const emptyCarrier = (): CarrierValue => ({ mode: "courier", courierName: "", docketNumber: "", personName: "", charge: "" });

function carrierKeys(value: CarrierValue, direction: CarrierDirection, mode: BuildMode): BuildResult {
    const charge = amountFromInput(value.charge);
    if (charge === null) {
        return refused(`${direction === "outbound" ? "Courier / carrying charge" : "Return courier / carrying charge"} must be a number that is zero or more.`);
    }
    const modeKey = direction === "outbound" ? "dispatchMode" : "receiveMode";
    const details: Record<string, any> = { [modeKey]: value.mode };
    if (value.mode === "hand_carry") {
        const person = value.personName.trim();
        if (!person) {
            return refused(direction === "outbound" ? "Enter the name of the person carrying the unit." : "Enter the name of the person who brought the unit back.");
        }
        details.personName = person;
    } else {
        const docket = value.docketNumber.trim();
        details.courierName = value.courierName.trim();
        if (direction === "outbound") {
            details.docketNumber = docket;
            details.trackingNumber = docket;
        } else {
            details.inboundDocketNumber = docket;
            details.docketNumber = docket;
        }
        // The server keeps a stored personName an edit leaves out.
        if (mode === "edit") details.personName = "";
    }
    if (direction === "outbound") {
        details.outboundCourierCharge = charge;
    } else {
        details.inboundCourierCharge = charge;
        details.courierCharge = charge;
    }
    return built(details);
}

export function readCarrier(details: Record<string, any> | null | undefined, direction: CarrierDirection): CarrierValue {
    const d = details || {};
    const courierName = textOf(d.courierName);
    const personName = textOf(d.personName);
    const docketNumber = direction === "outbound"
        ? textOf(d.docketNumber) || textOf(d.trackingNumber)
        : textOf(d.inboundDocketNumber) || textOf(d.docketNumber);
    const stored = direction === "outbound" ? d.dispatchMode : d.receiveMode;
    const mode: CarrierMode = stored === "courier" || stored === "hand_carry"
        ? stored
        : personName && !courierName && !docketNumber ? "hand_carry" : "courier";
    // The same keys, in the same order, as the bill is worked out from.
    const charge = direction === "outbound" ? d.outboundCourierCharge : d.inboundCourierCharge ?? d.courierCharge;
    return { mode, courierName, docketNumber, personName, charge: amountToInput(charge) };
}

// --- Repair lines ------------------------------------------------------------

export interface RepairLineValue {
    name: string;
    cost: string;
}

export const emptyRepairLines = (): RepairLineValue[] => [{ name: "", cost: "" }];

/** The total the editor shows: every cost typed so far. */
export function repairLinesFormTotal(lines: RepairLineValue[]): number {
    return repairLinesTotal(lines.map((line) => ({ cost: amountFromInput(line.cost) ?? 0 })));
}

export type RepairLinesResult =
    | { ok: true; lines: Array<{ name: string; cost: number }>; total: number }
    | { ok: false; error: string };

/** The lines to store and their total. Empty rows are dropped; a line needs a name; a cost left empty is 0. */
export function buildRepairLines(values: RepairLineValue[]): RepairLinesResult {
    const lines: Array<{ name: string; cost: number }> = [];
    for (const value of values) {
        const name = String(value?.name ?? "").trim();
        const typedCost = String(value?.cost ?? "").trim();
        if (!name && !typedCost) continue;
        const cost = amountFromInput(typedCost);
        if (cost === null) return { ok: false, error: "Each part or service cost must be a number that is zero or more." };
        if (!name) return { ok: false, error: "Enter the name of the part or service for each cost." };
        lines.push({ name, cost });
    }
    return { ok: true, lines, total: repairLinesTotal(lines) };
}

/**
 * Stored lines as form rows. `billed` is the amount the bill is worked out from
 * (repairCharge, serviceChargeOnReturn ?? repairCost, totalAmount). It wins over lines
 * that do not add up to it: the mobile app saves the amount without the lines, or drops
 * the lines. Such a row is shown as one line named `fallbackName`, so opening and saving
 * never changes what is billed.
 */
export function readRepairLineValues(stored: unknown, billed: unknown, fallbackName: string): RepairLineValue[] {
    const lines = readRepairLines(stored).map((line) => ({ name: line.name || fallbackName, cost: line.cost }));
    const asTyped = () => (lines.length > 0 ? lines.map((line) => ({ name: line.name, cost: line.cost > 0 ? String(line.cost) : "" })) : emptyRepairLines());
    if (isBlankValue(billed)) return asTyped();
    const total = Math.max(0, roundToPaise(parseAmount(billed)));
    if (repairLinesTotal(lines) === total) return asTyped();
    if (total > 0) return [{ name: lines.length === 1 ? lines[0].name : fallbackName, cost: String(total) }];
    return lines.length > 0 ? lines.map((line) => ({ name: line.name, cost: "" })) : emptyRepairLines();
}

// --- Damage found ------------------------------------------------------------

export interface DamageFoundValue {
    waterDamage: boolean;
    physicalDamage: boolean;
}

export const noDamageFound = (): DamageFoundValue => ({ waterDamage: false, physicalDamage: false });

export function readDamageFound(details: Record<string, any> | null | undefined): DamageFoundValue {
    return { waterDamage: isFlagSet(details?.waterDamage), physicalDamage: isFlagSet(details?.physicalDamage) };
}

/** A tick that is off is left out of a new row; an edit writes it, so a tick can be taken off the row. */
function flagKeys(flags: Record<string, boolean>, mode: BuildMode): Record<string, any> {
    const details: Record<string, any> = {};
    for (const [key, value] of Object.entries(flags)) {
        if (value || mode === "edit") details[key] = value;
    }
    return details;
}

/** Optional text: left out of a new row when empty; an edit writes it so it can be cleared. */
function optionalText(key: string, value: string, mode: BuildMode): Record<string, any> {
    const text = value.trim();
    return text !== "" || mode === "edit" ? { [key]: text } : {};
}

// --- Gone for service --------------------------------------------------------

export interface GoneForServiceValues {
    serviceCenter: ServiceCenterValue;
    carrier: CarrierValue;
    whoPays: WhoPaysValue;
}

export interface GoneForServiceContext extends PayerContext {
    /** The saved service centers the picker offers. */
    centers: ServiceCenterContact[];
    /** Edit only: the stored service center keys, when the operator left the center as it was. They are written back unchanged. */
    keepCenter?: Record<string, any>;
}

/** The payer is asked for only when there is a charge. */
export function goneForServiceAsksWhoPays(values: Pick<GoneForServiceValues, "carrier">): boolean {
    return (amountFromInput(values.carrier.charge) ?? 0) > 0;
}

export function buildGoneForServiceDetails(values: GoneForServiceValues, ctx: GoneForServiceContext): BuildResult {
    const center = ctx.keepCenter ? built({ ...ctx.keepCenter }) : buildServiceCenterDetails(values.serviceCenter, ctx.centers);
    if (!center.ok) return center;
    const carrier = carrierKeys(values.carrier, "outbound", ctx.mode);
    if (!carrier.ok) return carrier;
    const shown = goneForServiceAsksWhoPays(values);
    if (shown) {
        const error = whoPaysError(values.whoPays, ctx);
        if (error) return refused(error);
    }
    return built({
        ...center.details,
        ...carrier.details,
        ...payerKeys(values.whoPays, ctx, { shown, nameCustomer: true, nameDefaultWhenHidden: true }),
    });
}

export function readGoneForServiceValues(details: Record<string, any> | null | undefined, centers?: ServiceCenterContact[]): GoneForServiceValues {
    return {
        serviceCenter: readServiceCenter(details, centers),
        carrier: readCarrier(details, "outbound"),
        whoPays: readWhoPays(details),
    };
}

// --- In-house repair ---------------------------------------------------------

export interface InHouseRepairValues {
    engineerName: string;
    lines: RepairLineValue[];
    whoPays: WhoPaysValue;
    damage: DamageFoundValue;
    notes: string;
}

export const IN_HOUSE_LINE_NAME = "Repair";

export function buildInHouseRepairDetails(values: InHouseRepairValues, ctx: PayerContext): BuildResult {
    const engineerName = values.engineerName.trim();
    if (!engineerName) return refused("Enter the name of the engineer who is repairing the unit.");
    const lines = buildRepairLines(values.lines);
    if (!lines.ok) return refused(lines.error);
    const error = whoPaysError(values.whoPays, ctx);
    if (error) return refused(error);
    return built({
        engineerName,
        partsAndServices: lines.lines,
        repairCharge: lines.total,
        ...payerKeys(values.whoPays, ctx, { shown: true, nameCustomer: true }),
        ...flagKeys({ waterDamage: values.damage.waterDamage, physicalDamage: values.damage.physicalDamage }, ctx.mode),
        ...optionalText("notes", values.notes, ctx.mode),
    });
}

/** Rows from the mobile app carry a service center here, with its name as the engineer. */
export function readInHouseRepairValues(details: Record<string, any> | null | undefined): InHouseRepairValues {
    const d = details || {};
    return {
        engineerName: textOf(d.engineerName) || textOf(d.serviceCenterName),
        lines: readRepairLineValues(d.partsAndServices, d.repairCharge, IN_HOUSE_LINE_NAME),
        whoPays: readWhoPays(d),
        damage: readDamageFound(d),
        notes: textOf(d.notes),
    };
}

// --- Back from service -------------------------------------------------------

export interface BackFromServiceValues {
    carrier: CarrierValue;
    lines: RepairLineValue[];
    billDetails: string;
    /** A note; never an amount. */
    finalEstimate: string;
    whoPays: WhoPaysValue;
    informCustomer: boolean;
    damage: DamageFoundValue;
}

export const SERVICE_CENTER_LINE_NAME = "Service center repair";

/** Repair lines plus the return courier charge of the entry, as typed so far. */
export function backFromServiceAmount(values: Pick<BackFromServiceValues, "carrier" | "lines">): number {
    return roundToPaise(repairLinesFormTotal(values.lines) + (amountFromInput(values.carrier.charge) ?? 0));
}

/** The customer is told an amount only when the customer pays one. */
export function canInformCustomer(chargeTo: ChargeTo, amount: number, whatsAppOn = true): boolean {
    return whatsAppOn && chargeTo === "customer" && amount > 0;
}

export function informCustomerHint(chargeTo: ChargeTo, amount: number, whatsAppOn = true): string {
    if (!whatsAppOn) return "WhatsApp messages are switched off for your firm.";
    if (chargeTo === "company") return "The company bears this, so there is no amount to tell the customer.";
    if (!(amount > 0)) return "Enter the charges first.";
    return "";
}

export function buildBackFromServiceDetails(values: BackFromServiceValues, ctx: PayerContext): BuildResult {
    const carrier = carrierKeys(values.carrier, "inbound", ctx.mode);
    if (!carrier.ok) return carrier;
    const lines = buildRepairLines(values.lines);
    if (!lines.ok) return refused(lines.error);
    const error = whoPaysError(values.whoPays, ctx);
    if (error) return refused(error);
    const amount = roundToPaise(lines.total + (amountFromInput(values.carrier.charge) ?? 0));
    const billDetails = values.billDetails.trim();
    const finalEstimate = values.finalEstimate.trim();
    return built({
        ...carrier.details,
        partsAndServices: lines.lines,
        serviceChargeOnReturn: lines.total,
        repairCost: lines.total,
        ...(billDetails ? { billDetails } : {}),
        ...(finalEstimate ? { finalEstimate } : {}),
        ...payerKeys(values.whoPays, ctx, { shown: true, nameCustomer: true }),
        ...flagKeys({ informCustomer: values.informCustomer && canInformCustomer(values.whoPays.chargeTo, amount) }, ctx.mode),
        ...flagKeys({ waterDamage: values.damage.waterDamage, physicalDamage: values.damage.physicalDamage }, ctx.mode),
    });
}

export function readBackFromServiceValues(details: Record<string, any> | null | undefined): BackFromServiceValues {
    const d = details || {};
    return {
        carrier: readCarrier(d, "inbound"),
        // The same keys, in the same order, as the bill is worked out from.
        lines: readRepairLineValues(d.partsAndServices, d.serviceChargeOnReturn ?? d.repairCost, SERVICE_CENTER_LINE_NAME),
        billDetails: textOf(d.billDetails),
        finalEstimate: textOf(d.finalEstimate),
        whoPays: readWhoPays(d),
        informCustomer: isFlagSet(d.informCustomer),
        damage: readDamageFound(d),
    };
}

// --- Who takes the product ---------------------------------------------------

export interface HandoverValue {
    mode: HandoverMode;
    receivedByName: string;
    receivedByPhone: string;
    courierName: string;
    docketNumber: string;
}

export const emptyHandover = (): HandoverValue => ({ mode: "person", receivedByName: "", receivedByPhone: "", courierName: "", docketNumber: "" });

function handoverKeys(value: HandoverValue, required: boolean, mode: BuildMode): BuildResult {
    const name = value.receivedByName.trim();
    const phone = value.receivedByPhone.trim();
    const courier = value.courierName.trim();
    const docket = value.docketNumber.trim();
    if (!required && !name && !phone && !courier && !docket) {
        // Nothing typed where it is optional: a new row carries none of the keys, an edit clears them.
        return built(mode === "add" ? {} : { receivedByName: "", receivedByPhone: "", handoverCourierName: "", handoverDocketNumber: "" });
    }
    if (value.mode === "person") {
        if (!name && required) return refused("Enter the name of the person taking the product.");
        return built({
            handoverMode: "person",
            receivedByName: name,
            ...(phone || mode === "edit" ? { receivedByPhone: phone } : {}),
            ...(mode === "edit" ? { handoverCourierName: "", handoverDocketNumber: "" } : {}),
        });
    }
    if (!courier && required) return refused("Enter the courier the product is sent with.");
    return built({
        handoverMode: "courier",
        handoverCourierName: courier,
        ...(docket || mode === "edit" ? { handoverDocketNumber: docket } : {}),
        ...(mode === "edit" ? { receivedByName: "", receivedByPhone: "" } : {}),
    });
}

/** The row says who took the product. Rows saved before this was asked, or from the mobile app, do not. */
export function namesHandover(details: Record<string, any> | null | undefined): boolean {
    const handover = readHandover(details);
    return handover.receivedByName !== "" || handover.courierName !== "";
}

export function readHandover(details: Record<string, any> | null | undefined): HandoverValue {
    const d = details || {};
    const receivedByName = textOf(d.receivedByName);
    const courierName = textOf(d.handoverCourierName);
    const mode: HandoverMode = d.handoverMode === "person" || d.handoverMode === "courier"
        ? d.handoverMode
        : courierName && !receivedByName ? "courier" : "person";
    return { mode, receivedByName, receivedByPhone: textOf(d.receivedByPhone), courierName, docketNumber: textOf(d.handoverDocketNumber) };
}

// --- Payment taken while closing ---------------------------------------------

export const PAYMENT_MODES = [
    { value: "cash", label: "Cash" },
    { value: "upi", label: "UPI" },
    { value: "card", label: "Card" },
    { value: "bank_transfer", label: "Bank Transfer" },
    { value: "cheque", label: "Cheque" },
    { value: "other", label: "Other" },
];

export interface PaymentValue {
    amountCollectedNow: string;
    paymentMode: string;
    paymentReference: string;
}

export const emptyPayment = (): PaymentValue => ({ amountCollectedNow: "", paymentMode: "cash", paymentReference: "" });

/** The same keys as before: the mode always, the reference and the amount only when typed. */
function paymentKeys(value: PaymentValue | undefined): BuildResult {
    if (!value) return built({});
    const details: Record<string, any> = {};
    if (value.paymentMode) details.paymentMode = value.paymentMode;
    if (value.paymentReference.trim()) details.paymentReference = value.paymentReference.trim();
    if (value.amountCollectedNow.trim() !== "") {
        const amount = amountFromInput(value.amountCollectedNow);
        if (amount === null) return refused("Amount collected must be a number that is zero or more.");
        details.amountCollectedNow = amount;
    }
    return built(details);
}

// --- Replacement unit --------------------------------------------------------

export interface StockOption {
    value: string;
    label: string;
    serial: string;
}

export interface ReplacementUnitValue {
    choice: "stock" | "manual";
    stockId: string;
    newSerial: string;
}

export const emptyReplacementUnit = (): ReplacementUnitValue => ({ choice: "manual", stockId: "", newSerial: "" });

function replacementUnitKeys(value: ReplacementUnitValue, serialNumber: string, stockOptions: StockOption[] | undefined, required = true): BuildResult {
    if (value.choice === "stock") {
        const stockItem = (stockOptions || []).find((option) => option.value === value.stockId);
        if (!value.stockId || !stockItem) return refused("Please select a replacement unit from stock.");
        return built({
            replacementStockId: value.stockId,
            replacements: [{ oldSerial: serialNumber, newSerial: stockItem.serial }],
        });
    }
    const newSerial = value.newSerial.trim();
    if (!newSerial && !required) return built({});
    if (!newSerial) return refused("Please enter the new serial number.");
    if (newSerial === String(serialNumber ?? "").trim()) {
        return refused("The replacement unit cannot have the same serial number as the unit it replaces.");
    }
    return built({ replacements: [{ oldSerial: serialNumber, newSerial }] });
}

/** A stored replacement is shown as a typed serial: the stock unit it came from is kept by the server. */
export function readReplacementUnit(details: Record<string, any> | null | undefined): ReplacementUnitValue {
    const first = Array.isArray(details?.replacements) ? details?.replacements[0] : undefined;
    return { choice: "manual", stockId: textOf(details?.replacementStockId), newSerial: textOf(first?.newSerial) };
}

// --- Closed / same day replacement / rejected --------------------------------

export interface ClosingContext extends PayerContext {
    /** The serial of the unit the row is about (the row's `item`). */
    serialNumber: string;
    /** The stock units the picker offers; needed only for a unit picked from stock. */
    stockOptions?: StockOption[];
    /**
     * The unit's bill still shows its estimate from intake. The payer is then asked for
     * even with no charge typed here: "company" takes the estimate off the bill.
     */
    estimateOnBill?: boolean;
    /**
     * Edit only: `namesHandover(stored)`. Who took the product is not demanded when an
     * old row that never said it is corrected.
     */
    handoverRequired?: boolean;
    /** Edit only: false for an old row that never named the new serial, so it is not demanded when the row is corrected. */
    newSerialRequired?: boolean;
    /** Edit only: what the stored row billed by itself. */
    storedAmount?: number;
}

/** Who takes the product, on a closing row. */
function closingHandoverKeys(value: HandoverValue, ctx: ClosingContext): BuildResult {
    const required = ctx.mode === "add" || ctx.handoverRequired !== false;
    const nothingTyped = [value.receivedByName, value.receivedByPhone, value.courierName, value.docketNumber].every((text) => text.trim() === "");
    return !required && nothingTyped ? built({}) : handoverKeys(value, required, ctx.mode);
}

export interface ReplacementValues {
    unit: ReplacementUnitValue;
    customerPayableCharge: string;
    chargeNotes: string;
    whoPays: WhoPaysValue;
    handover: HandoverValue;
    /** Left out by the entry editor: a payment is recorded once, when the status is saved. */
    payment?: PaymentValue;
    /** Only on a close that was recorded as "replaced". */
    handoverNotes?: string;
    closedAsReplaced?: boolean;
    /** Only in the entry editor, when the stored row bills parts as well: they are on the bill, so they can be corrected. */
    lines?: RepairLineValue[];
    /** Only in the entry editor, when the stored row bills other charges. */
    otherCharges?: string;
}

export interface CloseValues {
    resolution: "repaired" | "replaced";
    handoverNotes: string;
    /** Charges added at close, on top of what the earlier entries already bill. */
    lines: RepairLineValue[];
    unit: ReplacementUnitValue;
    customerPayableCharge: string;
    chargeNotes: string;
    whoPays: WhoPaysValue;
    handover: HandoverValue;
    payment?: PaymentValue;
    /** Only in the entry editor, when the stored row bills other charges. */
    otherCharges?: string;
}

export const CLOSING_LINE_NAME = "Parts and service";

/** The amount typed in a closing form so far: the charges it adds to the bill. */
export function closingAmount(values: Pick<CloseValues, "lines" | "customerPayableCharge" | "otherCharges"> & { resolution?: "repaired" | "replaced" }): number {
    const payable = (amountFromInput(values.customerPayableCharge) ?? 0) + (amountFromInput(values.otherCharges) ?? 0);
    return roundToPaise(values.resolution === "replaced" ? payable : repairLinesFormTotal(values.lines) + payable);
}

/** The same for a replacement entry. Parts are part of it only when the stored row bills them. */
export function replacementAmount(values: Pick<ReplacementValues, "lines" | "customerPayableCharge" | "otherCharges">): number {
    return closingAmount({ lines: values.lines ?? [], customerPayableCharge: values.customerPayableCharge, otherCharges: values.otherCharges });
}

/** The payer is asked for at close only when there is something to pay for. */
export function closingAsksWhoPays(amount: number, ctx: Pick<ClosingContext, "estimateOnBill">): boolean {
    return amount > 0 || ctx.estimateOnBill === true;
}

function closingPayerKeys(whoPays: WhoPaysValue, amount: number, ctx: ClosingContext): Record<string, any> {
    // An edit gives the customer's bill its estimate back: the charge is taken off the row, or the company no
    // longer bears it. The row must then name nobody, and the key is sent empty so the server drops the old payer.
    const decisionTakenBack = ctx.storedChargeTo === "company" || (ctx.storedChargeTo === "customer" && (ctx.storedAmount ?? 0) > 0);
    if (ctx.mode === "edit" && amount === 0 && ctx.estimateOnBill === true && whoPays.chargeTo === "customer" && decisionTakenBack) {
        return { chargeTo: "", chargeToReason: ctx.defaultPayer === "customer" ? "" : whoPays.reason.trim() };
    }
    // With nothing added at close and the customer paying, the row names no payer (only the
    // reason, when one was asked for) and the bill stays what the earlier entries or the estimate make it.
    return payerKeys(whoPays, ctx, { shown: closingAsksWhoPays(amount, ctx), nameCustomer: amount > 0 });
}

function otherChargeKeys(typed: string | undefined): BuildResult {
    if (typed === undefined) return built({});
    const amount = amountFromInput(typed);
    return amount === null ? refused("Other charges must be a number that is zero or more.") : built({ otherCharges: amount });
}

export function buildReplacementDetails(values: ReplacementValues, ctx: ClosingContext): BuildResult {
    const unit = replacementUnitKeys(values.unit, ctx.serialNumber, ctx.stockOptions, ctx.mode === "add" || ctx.newSerialRequired !== false);
    if (!unit.ok) return unit;
    const payable = amountFromInput(values.customerPayableCharge);
    if (payable === null) return refused("Payable charge must be a number that is zero or more.");
    const lines = values.lines ? buildRepairLines(values.lines) : null;
    if (lines && !lines.ok) return refused(lines.error);
    const other = otherChargeKeys(values.otherCharges);
    if (!other.ok) return other;
    const amount = replacementAmount(values);
    if (closingAsksWhoPays(amount, ctx)) {
        const error = whoPaysError(values.whoPays, ctx);
        if (error) return refused(error);
    }
    const handover = closingHandoverKeys(values.handover, ctx);
    if (!handover.ok) return handover;
    const payment = paymentKeys(values.payment);
    if (!payment.ok) return payment;
    return built({
        ...(values.handoverNotes !== undefined ? { handoverNotes: values.handoverNotes.trim() } : {}),
        ...(values.closedAsReplaced ? { resolution: "replaced" } : {}),
        customerPayableCharge: payable,
        chargeNotes: values.chargeNotes.trim(),
        ...(lines ? { partsAndServices: lines.lines, totalAmount: lines.total } : {}),
        ...other.details,
        ...unit.details,
        ...closingPayerKeys(values.whoPays, amount, ctx),
        ...handover.details,
        ...payment.details,
    });
}

export function buildCloseDetails(values: CloseValues, ctx: ClosingContext): BuildResult {
    if (values.resolution === "replaced") {
        return buildReplacementDetails({
            unit: values.unit,
            customerPayableCharge: values.customerPayableCharge,
            chargeNotes: values.chargeNotes,
            whoPays: values.whoPays,
            handover: values.handover,
            payment: values.payment,
            handoverNotes: values.handoverNotes,
            closedAsReplaced: true,
        }, ctx);
    }
    const lines = buildRepairLines(values.lines);
    if (!lines.ok) return refused(lines.error);
    // Not asked for on a repaired close, but an older row can carry it and it is billed.
    const payable = amountFromInput(values.customerPayableCharge);
    if (payable === null) return refused("Payable charge must be a number that is zero or more.");
    const other = otherChargeKeys(values.otherCharges);
    if (!other.ok) return other;
    const amount = closingAmount(values);
    if (closingAsksWhoPays(amount, ctx)) {
        const error = whoPaysError(values.whoPays, ctx);
        if (error) return refused(error);
    }
    const handover = closingHandoverKeys(values.handover, ctx);
    if (!handover.ok) return handover;
    const payment = paymentKeys(values.payment);
    if (!payment.ok) return payment;
    const chargeNotes = values.chargeNotes.trim();
    return built({
        handoverNotes: values.handoverNotes.trim(),
        resolution: "repaired",
        partsAndServices: lines.lines,
        totalAmount: lines.total,
        ...(payable > 0 ? { customerPayableCharge: payable } : {}),
        ...(chargeNotes ? { chargeNotes } : {}),
        ...other.details,
        ...closingPayerKeys(values.whoPays, amount, ctx),
        ...handover.details,
        ...payment.details,
    });
}

/** A `closed` history row. (A close recorded as "replaced" is stored as a same day replacement.) */
export function readCloseValues(details: Record<string, any> | null | undefined): CloseValues {
    const d = details || {};
    return {
        resolution: d.resolution === "replaced" ? "replaced" : "repaired",
        handoverNotes: textOf(d.handoverNotes),
        // A row closed from the mobile app has the total and no lines.
        lines: readRepairLineValues(d.partsAndServices, d.totalAmount, CLOSING_LINE_NAME),
        unit: readReplacementUnit(d),
        customerPayableCharge: amountToInput(d.customerPayableCharge),
        chargeNotes: textOf(d.chargeNotes),
        whoPays: readWhoPays(d),
        handover: readHandover(d),
        ...(parseAmount(d.otherCharges) > 0 ? { otherCharges: amountToInput(d.otherCharges) } : {}),
    };
}

/** A `same_day_replacement` history row, whether it was picked directly or is a close recorded as "replaced". */
export function readReplacementValues(details: Record<string, any> | null | undefined): ReplacementValues {
    const d = details || {};
    const closedAsReplaced = d.resolution === "replaced";
    return {
        unit: readReplacementUnit(d),
        customerPayableCharge: amountToInput(d.customerPayableCharge),
        chargeNotes: textOf(d.chargeNotes),
        whoPays: readWhoPays(d),
        handover: readHandover(d),
        ...(closedAsReplaced || d.handoverNotes !== undefined ? { handoverNotes: textOf(d.handoverNotes) } : {}),
        ...(closedAsReplaced ? { closedAsReplaced: true } : {}),
        ...(parseAmount(d.totalAmount) > 0 || readRepairLines(d.partsAndServices).length > 0
            ? { lines: readRepairLineValues(d.partsAndServices, d.totalAmount, CLOSING_LINE_NAME) }
            : {}),
        ...(parseAmount(d.otherCharges) > 0 ? { otherCharges: amountToInput(d.otherCharges) } : {}),
    };
}

export interface RejectedValues {
    reason: string;
    /** Who takes the unit back. Optional. */
    handover: HandoverValue;
}

export function buildRejectedDetails(values: RejectedValues, ctx: { mode: BuildMode }): BuildResult {
    const reason = values.reason.trim();
    if (!reason) return refused("Give the reason the unit is rejected.");
    const handover = handoverKeys(values.handover, false, ctx.mode);
    if (!handover.ok) return handover;
    return built({ reason, ...handover.details });
}

/** The mobile app writes the reason as a note. */
export function readRejectedValues(details: Record<string, any> | null | undefined): RejectedValues {
    const d = details || {};
    return { reason: textOf(d.reason) || textOf(d.notes) || textOf(d.remarks), handover: readHandover(d) };
}

// --- Which keys a status form owns -------------------------------------------

const PAYER_KEYS = ["chargeTo", "chargeToReason"];
export const SERVICE_CENTER_KEYS: readonly string[] = ["serviceCenterSource", "serviceCenterId", "serviceCenterName", "serviceCenterPhone", "serviceCenterAddress", "address", "engineerName"];
const DAMAGE_KEYS = ["waterDamage", "physicalDamage"];
export const HANDOVER_DETAIL_KEYS: readonly string[] = ["handoverMode", "receivedByName", "receivedByPhone", "handoverCourierName", "handoverDocketNumber"];
/** Written once, when the status is saved. The entry editor keeps them as they are. */
export const PAYMENT_DETAIL_KEYS: readonly string[] = ["amountCollectedNow", "paymentMode", "paymentReference"];

const STRUCTURED_KEYS: Record<string, string[]> = {
    gone_for_service: [...SERVICE_CENTER_KEYS, "dispatchMode", "courierName", "docketNumber", "trackingNumber", "personName", "outboundCourierCharge", ...PAYER_KEYS],
    in_house_repair: ["engineerName", "partsAndServices", "repairCharge", ...PAYER_KEYS, ...DAMAGE_KEYS, "notes"],
    back_from_service: [
        "receiveMode", "courierName", "inboundDocketNumber", "docketNumber", "personName", "inboundCourierCharge", "courierCharge",
        "partsAndServices", "serviceChargeOnReturn", "repairCost", "billDetails", "finalEstimate", ...PAYER_KEYS, "informCustomer", ...DAMAGE_KEYS,
    ],
    closed: ["handoverNotes", "resolution", "partsAndServices", "totalAmount", "customerPayableCharge", "otherCharges", "chargeNotes", "replacementStockId", "replacements", ...PAYER_KEYS, ...HANDOVER_DETAIL_KEYS],
    same_day_replacement: ["handoverNotes", "resolution", "partsAndServices", "totalAmount", "customerPayableCharge", "otherCharges", "chargeNotes", "replacementStockId", "replacements", ...PAYER_KEYS, ...HANDOVER_DETAIL_KEYS],
    rejected_for_service: ["reason", ...HANDOVER_DETAIL_KEYS],
};

/**
 * The detail keys the form of a status reads and writes through the functions above.
 * They are never free-text custom fields. The payment keys are listed apart.
 */
export function structuredDetailKeys(status: string): string[] {
    return STRUCTURED_KEYS[status] ? [...STRUCTURED_KEYS[status]] : [];
}

// --- Carrying details forward from the unit's last trip ----------------------

function timeOf(value: unknown): number {
    const time = new Date(value as any).getTime();
    return Number.isFinite(time) ? time : 0;
}

/** The live history rows of one unit, oldest first. Rows saved together keep their stored order. */
function liveRowsOfUnit(statusUpdates: unknown, serialNumber: string): any[] {
    const target = normalizeSerial(serialNumber);
    if (!Array.isArray(statusUpdates) || !target) return [];
    return statusUpdates
        .map((update, index) => ({ update, index, time: timeOf(update?.updatedAt) }))
        .filter(({ update }) => update && isLiveUpdate(update) && normalizeSerial(update.details?.item) === target)
        .sort((a, b) => a.time - b.time || a.index - b.index)
        .map(({ update }) => update);
}

/** A row that only records that a transport challan receive was reversed says nothing about the dispatch. */
function isDispatchRow(update: any): boolean {
    if (update?.status !== "gone_for_service") return false;
    const details = update.details;
    return !(details && typeof details === "object" && ("reversalOfReceiveAt" in details || "reversalReason" in details));
}

/** Rows written under the strict status rules carry the status that was asked for. */
function isNewStyleRow(update: any): boolean {
    return !isBlankValue(update?.details?.requestedStatus);
}

export interface OutboundPrefill {
    /** The service center the unit went to last time, as stored. */
    details: Record<string, any>;
    carrier: CarrierValue;
    /** False when the last trip is billed on its own: its docket and charge are then not repeated. */
    chargeCarried: boolean;
}

/**
 * What a new "gone for service" form starts with: the unit's last dispatch. When that
 * trip was completed (the unit came back) and its row is billed on its own, only the
 * service center and the carrier are suggested, so the old charge is not billed twice.
 */
export function outboundPrefill(statusUpdates: unknown, serialNumber: string): OutboundPrefill | null {
    const rows = liveRowsOfUnit(statusUpdates, serialNumber);
    let last = -1;
    for (let i = rows.length - 1; i >= 0; i -= 1) {
        if (isDispatchRow(rows[i])) { last = i; break; }
    }
    if (last < 0) return null;
    const cameBack = rows.slice(last + 1).some((update) => update.status === "back_from_service");
    const billedOnItsOwn = isNewStyleRow(rows[last]) && cameBack;
    const details = rows[last].details || {};
    const carrier = readCarrier(details, "outbound");
    return {
        details,
        carrier: billedOnItsOwn ? { ...carrier, docketNumber: "", charge: "" } : carrier,
        chargeCarried: !billedOnItsOwn,
    };
}

export interface InboundPrefill {
    carrier: CarrierValue;
    lines: RepairLineValue[];
    /** False when the last return is billed on its own: its docket and amounts are then not repeated. */
    chargesCarried: boolean;
}

/** What a new "back from service" form starts with: the unit's last return, by the same rule as above. */
export function inboundPrefill(statusUpdates: unknown, serialNumber: string): InboundPrefill | null {
    const rows = liveRowsOfUnit(statusUpdates, serialNumber);
    let last = -1;
    for (let i = rows.length - 1; i >= 0; i -= 1) {
        if (rows[i].status === "back_from_service") { last = i; break; }
    }
    if (last < 0) return null;
    const wentOutAgain = rows.slice(last + 1).some(isDispatchRow);
    const billedOnItsOwn = isNewStyleRow(rows[last]) && wentOutAgain;
    const details = rows[last].details || {};
    const carrier = readCarrier(details, "inbound");
    if (billedOnItsOwn) {
        return { carrier: { ...carrier, docketNumber: "", charge: "" }, lines: emptyRepairLines(), chargesCarried: false };
    }
    return {
        carrier,
        lines: readRepairLineValues(details.partsAndServices, details.serviceChargeOnReturn ?? details.repairCost, SERVICE_CENTER_LINE_NAME),
        chargesCarried: true,
    };
}

// --- The bill of one unit ----------------------------------------------------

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

/** The charge keys of the closing entry being typed, unchecked, for the bill shown while it is typed. */
export function closingPreviewDetails(
    status: "closed" | "same_day_replacement",
    values: Pick<CloseValues, "resolution" | "lines" | "customerPayableCharge" | "whoPays">,
    ctx: ClosingContext
): Record<string, any> {
    const replaced = status === "same_day_replacement" || values.resolution === "replaced";
    const payable = amountFromInput(values.customerPayableCharge) ?? 0;
    const total = replaced ? 0 : repairLinesFormTotal(values.lines);
    return {
        item: ctx.serialNumber,
        requestedStatus: status,
        ...(replaced ? { customerPayableCharge: payable } : { totalAmount: total, ...(payable > 0 ? { customerPayableCharge: payable } : {}) }),
        ...closingPayerKeys(values.whoPays, roundToPaise(total + payable), ctx),
    };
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

// =============================================================================
// Controls
// =============================================================================

const INPUT_CLASS = "bg-gray-700 border-gray-600 text-white";
const BOX_CLASS = "space-y-3 rounded-md border border-gray-700 bg-gray-900/40 p-3";

interface WhoPaysFieldProps {
    value: WhoPaysValue;
    onChange: (value: WhoPaysValue) => void;
    /** `defaultChargeTo(unit)` */
    defaultPayer: ChargeTo;
    /** `whoPaysHint(unit)` */
    hint?: string;
    label?: string;
    /** `whoPaysReasonRequired(value, ctx)`; by default a reason is needed whenever the choice is not the suggested one. */
    reasonRequired?: boolean;
}

export function WhoPaysField({ value, onChange, defaultPayer, hint, label = "Who pays", reasonRequired }: WhoPaysFieldProps) {
    const id = useId();
    const againstSuggestion = value.chargeTo !== defaultPayer;
    const needsReason = reasonRequired ?? againstSuggestion;
    return (
        <div className={BOX_CLASS}>
            <Label className="text-white font-semibold">{label}</Label>
            <RadioGroup value={value.chargeTo} onValueChange={(v) => onChange({ ...value, chargeTo: v as ChargeTo })} className="flex flex-col sm:flex-row gap-3">
                <div className="flex items-center space-x-2">
                    <RadioGroupItem value="customer" id={`${id}-customer`} />
                    <Label htmlFor={`${id}-customer`} className="text-white">Customer pays</Label>
                </div>
                <div className="flex items-center space-x-2">
                    <RadioGroupItem value="company" id={`${id}-company`} />
                    <Label htmlFor={`${id}-company`} className="text-white">Company bears it (no charge)</Label>
                </div>
            </RadioGroup>
            <p className="text-xs text-gray-400">
                Suggested: {defaultPayer === "company" ? "Company bears it" : "Customer pays"}{hint ? `. ${hint}.` : "."}
            </p>
            {againstSuggestion && (
                <div className="space-y-2">
                    <Label htmlFor={`${id}-reason`} className="text-white">Reason{needsReason ? " *" : ""}</Label>
                    <Input
                        id={`${id}-reason`}
                        value={value.reason}
                        onChange={(e) => onChange({ ...value, reason: e.target.value })}
                        placeholder={value.chargeTo === "company" ? "Why does the company bear it?" : "Why does the customer pay?"}
                        className={INPUT_CLASS}
                    />
                </div>
            )}
        </div>
    );
}

interface CarrierFieldsProps {
    value: CarrierValue;
    onChange: (value: CarrierValue) => void;
    direction: CarrierDirection;
    /** A line under the title, e.g. that the values were carried forward. */
    note?: string;
}

export function CarrierFields({ value, onChange, direction, note }: CarrierFieldsProps) {
    const id = useId();
    const outbound = direction === "outbound";
    const set = (patch: Partial<CarrierValue>) => onChange({ ...value, ...patch });
    return (
        <div className={BOX_CLASS}>
            <Label className="text-white font-semibold">{outbound ? "How is it being sent" : "How did it come back"}</Label>
            {note && <p className="text-xs text-blue-300">{note}</p>}
            <RadioGroup value={value.mode} onValueChange={(v) => set({ mode: v as CarrierMode })} className="flex flex-col sm:flex-row gap-3">
                <div className="flex items-center space-x-2">
                    <RadioGroupItem value="courier" id={`${id}-courier`} />
                    <Label htmlFor={`${id}-courier`} className="text-white">Courier</Label>
                </div>
                <div className="flex items-center space-x-2">
                    <RadioGroupItem value="hand_carry" id={`${id}-hand`} />
                    <Label htmlFor={`${id}-hand`} className="text-white">{outbound ? "Hand carry (person taking it)" : "Hand carry (person who brought it)"}</Label>
                </div>
            </RadioGroup>
            {value.mode === "courier" ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="space-y-2">
                        <Label htmlFor={`${id}-name`} className="text-white">Courier Name</Label>
                        <Input id={`${id}-name`} value={value.courierName} onChange={(e) => set({ courierName: e.target.value })} placeholder="e.g. DTDC / BlueDart" className={INPUT_CLASS} />
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor={`${id}-docket`} className="text-white">{outbound ? "Docket / Tracking No." : "Return Docket No."}</Label>
                        <Input id={`${id}-docket`} value={value.docketNumber} onChange={(e) => set({ docketNumber: e.target.value })} placeholder="e.g. DTDC123456" className={INPUT_CLASS} />
                    </div>
                </div>
            ) : (
                <div className="space-y-2">
                    <Label htmlFor={`${id}-person`} className="text-white">Person Name *</Label>
                    <Input id={`${id}-person`} value={value.personName} onChange={(e) => set({ personName: e.target.value })} placeholder={outbound ? "Who is taking the unit?" : "Who brought the unit back?"} className={INPUT_CLASS} />
                </div>
            )}
            <div className="space-y-2">
                <Label htmlFor={`${id}-charge`} className="text-white">{outbound ? "Courier / carrying charge (Rs.)" : "Return courier / carrying charge (Rs.)"}</Label>
                <Input id={`${id}-charge`} type="number" min="0" step="0.01" value={value.charge} onChange={(e) => set({ charge: e.target.value })} placeholder="0" className={INPUT_CLASS} />
            </div>
        </div>
    );
}

interface RepairLinesEditorProps {
    lines: RepairLineValue[];
    onChange: (lines: RepairLineValue[]) => void;
    title: string;
    hint?: string;
    namePlaceholder?: string;
    addLabel?: string;
    totalLabel?: string;
}

export function RepairLinesEditor({ lines, onChange, title, hint, namePlaceholder = "e.g., Motherboard", addLabel = "Add Part / Service", totalLabel = "Total" }: RepairLinesEditorProps) {
    const setLine = (index: number, patch: Partial<RepairLineValue>) => onChange(lines.map((line, i) => (i === index ? { ...line, ...patch } : line)));
    return (
        <div className="space-y-3">
            <Label className="text-white font-semibold">{title}</Label>
            {hint && <p className="text-xs text-gray-400">{hint}</p>}
            {lines.map((line, index) => (
                <div key={index} className="flex items-end gap-2">
                    <div className="flex-1 space-y-2">
                        <Label className="text-xs text-gray-400">Part / Service Name</Label>
                        <Input value={line.name} onChange={(e) => setLine(index, { name: e.target.value })} placeholder={namePlaceholder} className={INPUT_CLASS} />
                    </div>
                    <div className="w-1/3 space-y-2">
                        <Label className="text-xs text-gray-400">Cost (Rs.)</Label>
                        <Input type="number" min="0" step="0.01" value={line.cost} onChange={(e) => setLine(index, { cost: e.target.value })} placeholder="e.g., 2000" className={INPUT_CLASS} />
                    </div>
                    <Button type="button" variant="destructive" size="icon" aria-label="Remove line" onClick={() => onChange(lines.filter((_, i) => i !== index))}><Trash2 className="h-4 w-4" /></Button>
                </div>
            ))}
            <Button type="button" variant="outline" size="sm" className="w-full border-dashed" onClick={() => onChange([...lines, { name: "", cost: "" }])}><Plus className="h-4 w-4 mr-2" />{addLabel}</Button>
            <div className="flex justify-end items-center gap-4 font-bold text-lg">
                <Label className="text-white">{totalLabel}</Label>
                <span className="text-green-400">{rupees(repairLinesFormTotal(lines))}</span>
            </div>
        </div>
    );
}

interface HandoverFieldsProps {
    value: HandoverValue;
    onChange: (value: HandoverValue) => void;
    required?: boolean;
    title?: string;
}

export function HandoverFields({ value, onChange, required = true, title = "Who is taking the product" }: HandoverFieldsProps) {
    const id = useId();
    const set = (patch: Partial<HandoverValue>) => onChange({ ...value, ...patch });
    const star = required ? " *" : "";
    return (
        <div className={BOX_CLASS}>
            <Label className="text-white font-semibold">{title}{required ? "" : " (optional)"}</Label>
            <RadioGroup value={value.mode} onValueChange={(v) => set({ mode: v as HandoverMode })} className="flex flex-col sm:flex-row gap-3">
                <div className="flex items-center space-x-2">
                    <RadioGroupItem value="person" id={`${id}-person`} />
                    <Label htmlFor={`${id}-person`} className="text-white">A person collects it</Label>
                </div>
                <div className="flex items-center space-x-2">
                    <RadioGroupItem value="courier" id={`${id}-courier`} />
                    <Label htmlFor={`${id}-courier`} className="text-white">Sent by courier</Label>
                </div>
            </RadioGroup>
            {value.mode === "person" ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="space-y-2">
                        <Label htmlFor={`${id}-name`} className="text-white">Name{star}</Label>
                        <Input id={`${id}-name`} value={value.receivedByName} onChange={(e) => set({ receivedByName: e.target.value })} placeholder="Who is taking it?" className={INPUT_CLASS} />
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor={`${id}-phone`} className="text-white">Phone</Label>
                        <Input id={`${id}-phone`} value={value.receivedByPhone} onChange={(e) => set({ receivedByPhone: e.target.value })} placeholder="Optional" className={INPUT_CLASS} />
                    </div>
                </div>
            ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="space-y-2">
                        <Label htmlFor={`${id}-courier-name`} className="text-white">Courier Name{star}</Label>
                        <Input id={`${id}-courier-name`} value={value.courierName} onChange={(e) => set({ courierName: e.target.value })} placeholder="e.g. DTDC / BlueDart" className={INPUT_CLASS} />
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor={`${id}-docket`} className="text-white">Docket / Tracking No.</Label>
                        <Input id={`${id}-docket`} value={value.docketNumber} onChange={(e) => set({ docketNumber: e.target.value })} placeholder="Optional" className={INPUT_CLASS} />
                    </div>
                </div>
            )}
        </div>
    );
}

interface DamageFoundTicksProps {
    value: DamageFoundValue;
    onChange: (value: DamageFoundValue) => void;
    /** The unit as stored: a damage already marked on it is shown ticked and cannot be taken off here. */
    unit?: { waterDamage?: unknown; physicalDamage?: unknown } | null;
}

export function DamageFoundTicks({ value, onChange, unit }: DamageFoundTicksProps) {
    const id = useId();
    const ticks: Array<{ key: keyof DamageFoundValue; label: string }> = [
        { key: "waterDamage", label: "Water damage" },
        { key: "physicalDamage", label: "Physical damage" },
    ];
    return (
        <div className={BOX_CLASS}>
            <Label className="text-white font-semibold">Damage found</Label>
            <div className="flex flex-col sm:flex-row gap-3">
                {ticks.map(({ key, label }) => {
                    const alreadyMarked = isFlagSet(unit?.[key]);
                    return (
                        <div key={key} className="flex items-center space-x-2">
                            <Checkbox
                                id={`${id}-${key}`}
                                checked={alreadyMarked || value[key]}
                                disabled={alreadyMarked}
                                onCheckedChange={(checked) => onChange({ ...value, [key]: checked === true })}
                                className="border-gray-400"
                            />
                            <Label htmlFor={`${id}-${key}`} className="text-white">{label}{alreadyMarked ? " (already marked)" : ""}</Label>
                        </div>
                    );
                })}
            </div>
            <p className="text-xs text-gray-400">Tick what the engineer found. The unit is then marked, and charges may apply even in warranty.</p>
        </div>
    );
}

interface ServiceCenterPickerProps {
    value: ServiceCenterValue;
    onChange: (value: ServiceCenterValue) => void;
    /** The saved service centers. */
    centers: ServiceCenterContact[];
    /** The firm has saved service centers (the Service Centers module). Off: typed entry only. */
    centersOn: boolean;
    title?: string;
    /** False in the entry editor: a center typed there is written on the entry only, not added to the saved ones. */
    savesNew?: boolean;
}

export function ServiceCenterPicker({ value, onChange, centers, centersOn, title = "Send To Service Center", savesNew = true }: ServiceCenterPickerProps) {
    const id = useId();
    const newLabel = centersOn && savesNew ? "New service center" : "Manual Entry";
    const options = useMemo(() => centers.map((center) => ({ value: center._id, label: serviceCenterLabel(center) })), [centers]);
    const selected = centers.find((center) => center._id === value.selectedId);
    const set = (patch: Partial<ServiceCenterValue>) => onChange({ ...value, ...patch });
    // The search box reports its text whenever it loses focus, also on the way to clicking a
    // center in its list. So text that is no saved center is only kept here; it becomes a new
    // center when the operator says so (Enter, the line under the list, or the second choice).
    const searched = (text: string) => set({ selectedId: matchServiceCenter(text, centers)?._id ?? text.trim() });
    const submitted = (text: string) => {
        const match = matchServiceCenter(text, centers);
        if (match) set({ selectedId: match._id });
        else onChange(toNewServiceCenter(value, centers, text));
    };
    const chooseMode = (mode: string) => {
        if (mode === "manual" && value.mode !== "manual") onChange(toNewServiceCenter(value, centers));
        else set({ mode: mode as ServiceCenterValue["mode"] });
    };
    return (
        <div className="space-y-4">
            <Label className="text-white font-semibold">{title}</Label>
            <RadioGroup value={value.mode} onValueChange={chooseMode} className="flex flex-col sm:flex-row gap-3">
                {centersOn && (
                    <div className="flex items-center space-x-2">
                        <RadioGroupItem value="registered" id={`${id}-registered`} disabled={centers.length === 0} />
                        <Label htmlFor={`${id}-registered`} className="text-white">Choose Registered</Label>
                    </div>
                )}
                <div className="flex items-center space-x-2">
                    <RadioGroupItem value="manual" id={`${id}-manual`} />
                    <Label htmlFor={`${id}-manual`} className="text-white">{newLabel}</Label>
                </div>
            </RadioGroup>

            {value.mode === "registered" ? (
                <div className="space-y-3">
                    <div className="space-y-2">
                        <Label className="text-white">Registered Service Center *</Label>
                        <Combobox
                            options={options}
                            value={value.selectedId}
                            onChange={searched}
                            onUnmatchedSubmit={submitted}
                            placeholder="Search and select service center..."
                            emptyText={savesNew ? "No matching service center found. Click here to add it as a new one." : "No matching service center found. Click here to use the name as typed."}
                        />
                        {value.selectedId !== "" && !selected && (
                            <p className="text-xs text-yellow-400">
                                &quot;{value.selectedId}&quot; is not a saved service center. Pick one from the list, or choose &quot;{newLabel}&quot; to {savesNew ? "add it" : "type it"}.
                            </p>
                        )}
                    </div>
                    {selected && (
                        <div className="rounded-md border border-gray-700 bg-gray-900/60 p-3 text-xs text-gray-300 space-y-1">
                            <div><span className="text-gray-500">Phone:</span> {selected.phone || "N/A"}</div>
                            <div><span className="text-gray-500">Address:</span> {selected.address || "N/A"}</div>
                        </div>
                    )}
                </div>
            ) : (
                <div className={BOX_CLASS}>
                    {centersOn && savesNew && <p className="text-xs text-gray-400">It will be saved so you can pick it next time.</p>}
                    <div className="space-y-2">
                        <Label htmlFor={`${id}-name`} className="text-white">Service Center Name *</Label>
                        <Input id={`${id}-name`} value={value.name} onChange={(e) => set({ name: e.target.value })} className={INPUT_CLASS} />
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor={`${id}-phone`} className="text-white">Phone</Label>
                        <Input id={`${id}-phone`} value={value.phone} onChange={(e) => set({ phone: e.target.value })} className={INPUT_CLASS} />
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor={`${id}-address`} className="text-white">Address</Label>
                        <Textarea id={`${id}-address`} value={value.address} onChange={(e) => set({ address: e.target.value })} className={`${INPUT_CLASS} min-h-[80px]`} />
                    </div>
                </div>
            )}
        </div>
    );
}

interface BillForUnitProps {
    view: UnitBillView;
    /** Opens the entry editor for a history row. Without it the lines have no Edit link. */
    onEditEntry?: (updateId: string) => void;
    title?: string;
}

/** The bill of one unit: each line, then the customer's total, what was received and the balance. */
export function BillForUnit({ view, onEditEntry, title = "Bill for this unit" }: BillForUnitProps) {
    const rows = view.lines.map(billRow);
    return (
        <div className="rounded-md border border-gray-700 bg-gray-900/40 p-3 text-sm text-gray-200 space-y-2">
            <p className="text-gray-400 font-semibold uppercase tracking-wide text-[11px]">{title}</p>
            {rows.length === 0 ? (
                <p className="text-xs text-gray-400">No charges are recorded for this unit.</p>
            ) : (
                <div className="space-y-1.5">
                    {rows.map((row, index) => (
                        <div key={index} className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                                <p className="text-gray-100">
                                    {row.label}
                                    {row.pending && <span className="ml-2 text-xs text-blue-300">(being added now)</span>}
                                </p>
                                {row.detail && <p className="text-xs text-gray-400 break-words">{row.detail}</p>}
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                                <span className={view.lines[index].payer === "company" ? "text-gray-400" : "text-white font-medium"}>{row.amountText}</span>
                                {row.editId && onEditEntry && (
                                    <Button type="button" variant="ghost" size="sm" className="h-7 px-2 text-blue-300 hover:bg-gray-700 hover:text-blue-200" onClick={() => onEditEntry(row.editId)}>
                                        <Pencil className="h-3.5 w-3.5 mr-1" />Edit
                                    </Button>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            )}
            <div className="border-t border-gray-700 pt-2 space-y-1">
                <div className="flex justify-between font-semibold text-white"><span>Customer total</span><span>{rupees(view.customerTotal)}</span></div>
                {view.companyBorne > 0 && (
                    <div className="flex justify-between text-xs text-gray-400"><span>Borne by company</span><span>{rupees(view.companyBorne)}</span></div>
                )}
                {view.overallEstimate > 0 && (
                    <div className="flex justify-between text-xs text-gray-300"><span>Additional service charge for the whole RMA (estimate)</span><span>{rupees(view.overallEstimate)}</span></div>
                )}
                {view.received !== null && view.balance !== null && (
                    <>
                        {Math.abs(view.rmaTotal - view.customerTotal) >= 0.005 && (
                            <div className="flex justify-between text-xs text-gray-300"><span>Total for the whole RMA</span><span>{rupees(view.rmaTotal)}</span></div>
                        )}
                        <div className="flex justify-between text-xs text-gray-300"><span>Received so far</span><span>{rupees(view.received)}</span></div>
                        <div className="flex justify-between font-semibold text-amber-200"><span>Balance</span><span>{rupees(view.balance)}</span></div>
                    </>
                )}
            </div>
        </div>
    );
}
