// The mobile app has its own copy of the status form rules, in Dart. This file works out a set of
// examples with the website's code and keeps them in smart_care_flutter/test/fixtures/status_forms.json;
// smart_care_flutter/test/status_forms_parity_test.dart runs the same examples through the app's code.
// A rule changed on one side only then fails a test.
//
// After a wanted change of the rules: UPDATE_MOBILE_FIXTURES=1 npx vitest run tests/unit/mobile-status-forms.test.ts
// and then bring the app's lib/core/status_rules.dart and status_forms.dart in line.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { canEditEntry, canUndoUnit, currentRepairEntry, historyDetailRows } from "@/components/modals/service-details-modal";
import {
    backFromServiceAmount,
    buildBackFromServiceDetails,
    buildCloseDetails,
    buildGoneForServiceDetails,
    buildInHouseRepairDetails,
    buildRejectedDetails,
    buildReplacementDetails,
    closingAmount,
    closingPreviewDetails,
    emptyCarrier,
    emptyRepairLines,
    inboundPrefill,
    outboundPrefill,
    readServiceCenter,
    toNewServiceCenter,
    unitWithDamageFound,
    whoPaysHint,
    whoPaysReasonRequired,
    type BuildResult,
    type ClosingContext,
    type PayerContext,
} from "@/components/modals/status-form-sections";
import { buildEntryDetails, entryAmount, openEntry, payerOfEntry, type EntryForm } from "@/components/modals/status-entry-edit";
import { SERVICE_STATUSES, manualNextStatuses, statusLabel } from "@/lib/utils/service-status-rules";
import { defaultChargeTo } from "@/lib/utils/status-details";

const FILE = resolve(__dirname, "../../smart_care_flutter/test/fixtures/status_forms.json");

// --- A repeatable source of variety --------------------------------------------------------------

let seed = 20270102;
function random(): number {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const oneOf = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)];
const chance = (p: number) => random() < p;

const AMOUNTS = ["", "", "0", "450", "800.5", " 1200 ", "99.999", "0.1", "5.", "-5", "abc", "1e2", "1,200"];
const GOOD_AMOUNTS = ["", "0", "450", "800.5", "1200", "0.1"];
const TEXTS = ["", "", " Ravi ", "Anita", "null", "-"];
const NAMES = ["", "Ravi", "Anita Sharma ", "Blue Dart"];
const CENTERS = [
    { _id: "c1", name: "Cool Care", phone: "9811111111", address: "Karol Bagh" },
    { _id: "c2", name: "Fix It", phone: "", address: "" },
];
const STOCK = [{ value: "s1", label: "AC - NEW-1", serial: "NEW-1" }, { value: "s2", label: "AC - NEW-2", serial: "NEW-2" }];

/** One flat form, with the field names of the app's StatusForm. */
function randomForm(careful: boolean) {
    const amount = () => oneOf(careful ? GOOD_AMOUNTS : AMOUNTS);
    const required = () => (careful ? "Ravi" : oneOf(NAMES));
    return {
        center: { mode: oneOf(["registered", "manual"]) as "registered" | "manual", selectedId: oneOf(careful ? ["c1", "c2"] : ["", "c1", "gone"]), name: required(), phone: oneOf(["", " 9822222222 "]), address: oneOf(["", "Pune"]) },
        handCarry: chance(0.4), courierName: oneOf(NAMES), docketNumber: oneOf(["", " D-9 "]), personName: required(), courierCharge: amount(),
        lines: Array.from({ length: Math.floor(random() * 3) }, () => ({ name: careful ? oneOf(["Fan motor", "Gas "]) : oneOf(["", "Fan motor", " Gas "]), cost: amount() })),
        engineerName: required(), notes: oneOf(TEXTS), billDetails: oneOf(TEXTS), finalEstimate: oneOf(TEXTS),
        informCustomer: chance(0.5), waterDamage: chance(0.2), physicalDamage: chance(0.2),
        replaced: chance(0.4), fromStock: chance(0.3), stockId: oneOf(careful ? ["s1", "s2"] : ["", "s1", "gone"]), newSerial: careful ? "NEW-9" : oneOf(["", " NEW-9 ", "SN-1"]),
        customerPayableCharge: amount(), otherCharges: "", chargeNotes: oneOf(TEXTS), handoverNotes: oneOf(TEXTS),
        sentByCourier: chance(0.3), receivedByName: required(), receivedByPhone: oneOf(["", " 98 "]), handoverCourier: required(), handoverDocket: oneOf(["", "H1"]),
        amountCollectedNow: amount(), paymentMode: oneOf(["cash", "upi"]), paymentReference: oneOf(["", " TXN "]),
        reason: careful ? "Burnt" : oneOf(["", " Burnt "]), payer: oneOf([null, null, "customer", "company"]) as "customer" | "company" | null, payerReason: oneOf(careful ? ["goodwill"] : ["", " goodwill "]),
    };
}
type Form = ReturnType<typeof randomForm>;

const carrierOf = (f: Form) => ({ mode: f.handCarry ? "hand_carry" as const : "courier" as const, courierName: f.courierName, docketNumber: f.docketNumber, personName: f.personName, charge: f.courierCharge });
const damageOf = (f: Form) => ({ waterDamage: f.waterDamage, physicalDamage: f.physicalDamage });
const handoverOf = (f: Form) => ({ mode: f.sentByCourier ? "courier" as const : "person" as const, receivedByName: f.receivedByName, receivedByPhone: f.receivedByPhone, courierName: f.handoverCourier, docketNumber: f.handoverDocket });
const unitChoiceOf = (f: Form) => ({ choice: f.fromStock ? "stock" as const : "manual" as const, stockId: f.stockId, newSerial: f.newSerial });
const paymentOf = (f: Form) => ({ amountCollectedNow: f.amountCollectedNow, paymentMode: f.paymentMode, paymentReference: f.paymentReference });
const resultOf = (result: BuildResult) => (result.ok ? { details: result.details } : { error: result.error });

// --- New rows ------------------------------------------------------------------------------------

const PICKED = ["gone_for_service", "in_house_repair", "back_from_service", "closed", "same_day_replacement", "rejected_for_service"] as const;

function addCase(status: (typeof PICKED)[number], careful: boolean) {
    const form = randomForm(careful);
    const unit = { inWarranty: oneOf([true, true, false, "true"]), waterDamage: chance(0.15), physicalDamage: oneOf([false, false, "true"]) };
    const estimateOnBill = chance(0.4);
    const findsDamage = status === "in_house_repair" || status === "back_from_service";
    const payerUnit = findsDamage ? unitWithDamageFound(unit, damageOf(form)) : unit;
    const defaultPayer = defaultChargeTo(payerUnit);
    const whoPays = { chargeTo: form.payer ?? defaultPayer, reason: form.payerReason };
    const ctx: PayerContext = { mode: "add", defaultPayer };
    const closing: ClosingContext = { ...ctx, serialNumber: "SN-1", stockOptions: STOCK, estimateOnBill };
    // The payable charge is typed with a replacement only; the app's form leaves it empty otherwise.
    if (status === "closed" && !form.replaced) { form.customerPayableCharge = ""; form.chargeNotes = ""; }
    const resolution = form.replaced ? "replaced" as const : "repaired" as const;
    const build = (): BuildResult => {
        switch (status) {
            case "gone_for_service": return buildGoneForServiceDetails({ serviceCenter: form.center, carrier: carrierOf(form), whoPays }, { ...ctx, centers: CENTERS });
            case "in_house_repair": return buildInHouseRepairDetails({ engineerName: form.engineerName, lines: form.lines, whoPays, damage: damageOf(form), notes: form.notes }, ctx);
            case "back_from_service": return buildBackFromServiceDetails({ carrier: carrierOf(form), lines: form.lines, billDetails: form.billDetails, finalEstimate: form.finalEstimate, whoPays, informCustomer: form.informCustomer, damage: damageOf(form) }, ctx);
            case "closed": return buildCloseDetails({ resolution, handoverNotes: form.handoverNotes, lines: form.lines, unit: unitChoiceOf(form), customerPayableCharge: form.customerPayableCharge, chargeNotes: form.chargeNotes, whoPays, handover: handoverOf(form), payment: paymentOf(form) }, closing);
            case "same_day_replacement": return buildReplacementDetails({ unit: unitChoiceOf(form), customerPayableCharge: form.customerPayableCharge, chargeNotes: form.chargeNotes, whoPays, handover: handoverOf(form), payment: paymentOf(form) }, closing);
            case "rejected_for_service": return buildRejectedDetails({ reason: form.reason, handover: handoverOf(form) }, { mode: "add" });
        }
    };
    const isClosing = status === "closed" || status === "same_day_replacement";
    const replaced = status === "same_day_replacement" || form.replaced;
    const charges = { resolution: replaced ? "replaced" as const : "repaired" as const, lines: form.lines, customerPayableCharge: replaced ? form.customerPayableCharge : "" };
    const preview = isClosing ? closingPreviewDetails(status, { ...charges, whoPays }, closing) : null;
    if (preview) { delete preview.item; delete preview.requestedStatus; }
    return {
        status, unit, estimateOnBill, form,
        expected: {
            defaultPayer, hint: whoPaysHint(payerUnit), reasonRequired: whoPaysReasonRequired(whoPays, ctx),
            amount: isClosing ? closingAmount(charges) : status === "back_from_service" ? backFromServiceAmount({ carrier: carrierOf(form), lines: form.lines }) : null,
            preview, result: resultOf(build()),
        },
    };
}

// --- Stored rows ---------------------------------------------------------------------------------

/** Rows as the older app version, the website before these forms, and a transport challan wrote them. */
function oldRow(status: string): Record<string, any> {
    const cost = oneOf([0, 450, 800.5, "1200", "", null]);
    const center = { serviceCenterSource: "manual", serviceCenterName: "Old Center", serviceCenterPhone: "98", serviceCenterAddress: "Delhi", address: "Delhi", engineerName: oneOf(["Old Center", "Mohan"]) };
    const note = oneOf(["", "checked", "null"]);
    const common = { notes: note, remarks: note };
    switch (status) {
        case "gone_for_service": return { ...common, ...center, docketNumber: "D1", trackingNumber: "D1", courierName: "DTDC", outboundCourierCharge: cost, ...(chance(0.3) ? { challanNumber: "TC-1", batchItemCount: 2 } : {}) };
        case "in_house_repair": return { ...common, ...center, docketNumber: "", trackingNumber: "", courierName: "" };
        case "back_from_service": return { ...common, inboundDocketNumber: "R1", docketNumber: "R1", courierName: "DTDC", inboundCourierCharge: cost, courierCharge: cost, serviceChargeOnReturn: oneOf([0, 900, "900"]), ...(chance(0.3) ? { repairCost: 900, serviceCenterRemarks: "ok" } : {}) };
        case "closed": return { ...common, resolution: "repaired", handoverNotes: note, repairCost: cost, totalAmount: cost, paymentMode: "cash", paymentReference: "", ...(chance(0.3) ? { partsAndServices: [{ name: "Fan", cost: 100 }, { name: "", cost: "50" }], otherCharges: 30 } : {}) };
        case "same_day_replacement": return { ...common, repairCost: cost, customerPayableCharge: cost, chargeNotes: note, paymentMode: "upi", replacements: oneOf([[{ oldSerial: "SN-1", newSerial: "R-1" }], [{ oldSerial: "SN-1", newSerial: "R-1" }, { oldSerial: "SN-7", newSerial: "R-7" }], []]), ...(chance(0.4) ? { resolution: "replaced", handoverNotes: note, replacementStockId: "s1" } : {}) };
        default: return { ...common, reason: oneOf(["", "Burnt"]) };
    }
}

const asText = (details: Record<string, any>) => Object.fromEntries(Object.entries(details).map(([key, value]) => [key, typeof value === "object" && value !== null ? value : String(value)]));

function storedRow(status: (typeof PICKED)[number]): Record<string, any> {
    let details: Record<string, any> | undefined;
    if (chance(0.55)) details = addCase(status, true).expected.result.details;
    details = { ...(details ?? oldRow(status)) };
    if (chance(0.2)) details = asText(details);
    if (chance(0.3)) details["Part Replaced"] = oneOf(["Motherboard", 12, true, null]);
    if (chance(0.15)) details.challanUrl = "https://x/y.pdf";
    return { ...details, item: "SN-1", from: "in_for_service", to: status, requestedStatus: status };
}

const serviceWith = (unit: Record<string, any>, rows: any[]) => ({ servicedProducts: [{ items: [{ serialNumber: "SN-1", ...unit }, { serialNumber: "SN-2", status: "in_for_service", inWarranty: false, serviceCharge: 0 }] }], statusUpdates: rows, overallServiceCharge: 0, payments: [] });

const flatForm = (f: EntryForm) => ({
    center: f.serviceCenter, handCarry: f.carrier.mode === "hand_carry", courierName: f.carrier.courierName, docketNumber: f.carrier.docketNumber, personName: f.carrier.personName, courierCharge: f.carrier.charge,
    lines: f.lines, engineerName: f.engineerName, notes: f.notes, billDetails: f.billDetails, finalEstimate: f.finalEstimate, informCustomer: f.informCustomer, ...f.damage,
    newSerial: f.newSerial, customerPayableCharge: f.customerPayableCharge, otherCharges: f.otherCharges, chargeNotes: f.chargeNotes, handoverNotes: f.handoverNotes,
    sentByCourier: f.handover.mode === "courier", receivedByName: f.handover.receivedByName, receivedByPhone: f.handover.receivedByPhone, handoverCourier: f.handover.courierName, handoverDocket: f.handover.docketNumber,
    reason: f.reason, payer: f.payer, payerReason: f.payerReason, custom: f.custom,
});

function editCase(status: (typeof PICKED)[number]) {
    const details = storedRow(status);
    const unit = { status, inWarranty: chance(0.6), waterDamage: chance(0.2), physicalDamage: false, serviceCharge: oneOf([0, 500]) };
    const update = { id: "u1", status, updatedAt: "2026-12-01T10:00:00.000Z", details };
    const service = serviceWith(unit, [update]);
    const opened = openEntry(service, update, CENTERS);
    const form: EntryForm = JSON.parse(JSON.stringify(opened.opening));
    // Nothing touched, or a few fields changed.
    if (chance(0.75)) {
        const typed = randomForm(chance(0.8));
        const changes: Array<() => void> = [
            () => { form.carrier = carrierOf(typed); },
            () => { form.lines = typed.lines; },
            () => { form.payer = typed.payer; form.payerReason = typed.payerReason; },
            () => { form.handover = handoverOf(typed); },
            () => { form.damage = damageOf(typed); },
            () => { form.customerPayableCharge = typed.customerPayableCharge; form.chargeNotes = typed.chargeNotes; },
            () => { form.engineerName = typed.engineerName; form.notes = typed.notes; form.reason = typed.reason; form.handoverNotes = typed.handoverNotes; },
            () => { form.newSerial = typed.newSerial; form.informCustomer = typed.informCustomer; form.billDetails = typed.billDetails; form.finalEstimate = typed.finalEstimate; },
            () => { form.serviceCenter = chance(0.3) ? { ...form.serviceCenter, mode: "manual", name: "" } : typed.center; },
            () => { form.custom = chance(0.5) ? [] : [...form.custom, { key: oneOf(["Colour", "chargeTo", "item", "Part Replaced", "notes", ""]), value: "x" }]; },
            () => { if (opened.shows.otherCharges) form.otherCharges = oneOf(["", "40", "x"]); },
        ];
        for (const change of changes) if (chance(0.3)) change();
    }
    const payer = payerOfEntry(opened, form);
    return {
        update, unit: service.servicedProducts[0].items[0], estimateOnBill: opened.estimateOnBill,
        form: flatForm(form),
        expected: {
            kind: opened.kind, serial: opened.serial, hasCenter: opened.hasCenter, shows: opened.shows, opening: flatForm(opened.opening), storedAmount: opened.storedAmount,
            amount: entryAmount(opened, form), chargeTo: payer.whoPays.chargeTo, asked: payer.asked, reasonRequired: payer.reasonRequired, hint: payer.hint,
            result: resultOf(buildEntryDetails(opened, form, CENTERS)),
        },
    };
}

// --- Histories -----------------------------------------------------------------------------------

function randomHistory() {
    const statuses = ["gone_for_service", "back_from_service", "in_house_repair", "informationUpdated"] as const;
    return Array.from({ length: 1 + Math.floor(random() * 5) }, (_, index) => {
        const status = oneOf(statuses);
        const details: Record<string, any> = status === "informationUpdated" ? { notes: "x", item: "SN-1" } : storedRow(status);
        if (chance(0.3)) delete details.requestedStatus;
        if (chance(0.15)) details.item = oneOf(["SN-2", " SN-1 "]);
        if (chance(0.15)) details.reversed = oneOf([true, "true", "false"]);
        if (chance(0.1)) details.reversalOfReceiveAt = "2026-12-02T10:00:00.000Z";
        // Rows saved together share a time.
        return { id: `u${index}`, status, updatedAt: `2026-12-0${1 + Math.floor(random() * 4)}T10:00:00.000Z`, details };
    });
}

function historyCase() {
    const statusUpdates = randomHistory();
    const out = outboundPrefill(statusUpdates, "SN-1");
    const back = inboundPrefill(statusUpdates, "SN-1");
    const flatCarrier = (c: ReturnType<typeof emptyCarrier>) => ({ handCarry: c.mode === "hand_carry", courierName: c.courierName, docketNumber: c.docketNumber, personName: c.personName, courierCharge: c.charge });
    const item = { serialNumber: "SN-1", status: "in_house_repair" };
    return {
        statusUpdates,
        expected: {
            outbound: out ? { ...flatCarrier(out.carrier), carried: out.chargeCarried ? "all" : "carrierOnly", center: readServiceCenter(out.details, CENTERS) } : null,
            inbound: back ? { ...flatCarrier(back.carrier), lines: back.chargesCarried ? back.lines : emptyRepairLines(), carried: back.chargesCarried ? "all" : "carrierOnly" } : null,
            repairEntry: currentRepairEntry(item as any, statusUpdates as any, "employee")?.id ?? null,
            editable: statusUpdates.map((update) => canEditEntry(update as any, "firmAdmin")),
            rows: statusUpdates.map((update) => historyDetailRows(update.details).map(({ label, text, href }) => ({ label, text, href: href ?? null }))),
        },
    };
}

const ODD_DETAILS: any[] = [
    null,
    {},
    { item: "SN-1", changes: "Serial corrected", serialCorrection: { from: "A", to: "B" }, notes: "null" },
    { "0": "H", "1": "e", "2": "l", "3": "l", "4": "o", "5": "!", item: "SN-1" },
    { replacements: [{ oldSerial: "A", newSerial: "" }], replacementStockId: "s1", challanUrl: "https://x/y.pdf" },
    { partsAndServices: [{ name: "Fan", cost: 450 }, { cost: 10.5 }], someOwnKey: "v", nested: { a: 1, b: null }, list: [1, "x"], moved: { from: "", to: "B" } },
    { informCustomer: "false", waterDamage: true, chargeTo: "company", dispatchMode: "hand_carry", handoverMode: "person", chargeToReason: "", otherCharges: 12.5, trackingNumber: 7, docketNumber: "7" },
    { chargeTo: "nobody", receiveMode: "bus", reversed: "maybe", repairCost: 20 },
];

function buildFixtures() {
    seed = 20270102;
    const locks = [null, { challanNumber: "TC-1", sent: true }, { challanNumber: "TC-2", sent: false }];
    return {
        centers: CENTERS,
        stock: STOCK,
        next: [...SERVICE_STATUSES, "informationUpdated"].flatMap((status) => locks.map((onChallan) => ({ status, onChallan, name: status === "informationUpdated" ? null : statusLabel(status), expected: manualNextStatuses(status, onChallan) }))),
        undo: SERVICE_STATUSES.flatMap((status) => locks.slice(0, 2).flatMap((onChallan) => ["employee", "firmAdmin", "owner"].map((role) => {
            const item = { serialNumber: "SN-1", status, ...(onChallan ? { onChallan } : {}) };
            return { item, role, expected: canUndoUnit(item, role, { hasPendingChange: false, awaitingOtp: false }) };
        }))),
        add: PICKED.flatMap((status) => Array.from({ length: 24 }, (_, index) => addCase(status, index % 2 === 0))),
        edit: PICKED.flatMap((status) => Array.from({ length: 26 }, () => editCase(status))),
        history: Array.from({ length: 24 }, historyCase),
        details: ODD_DETAILS.map((details) => ({ details, expected: historyDetailRows(details).map(({ label, text, href }) => ({ label, text, href: href ?? null })) })),
        newCenter: [
            { mode: "registered", selectedId: "c1", name: "Cool Care", phone: "98", address: "x" },
            { mode: "registered", selectedId: "", name: "Mine", phone: "98", address: "x" },
            { mode: "registered", selectedId: "", name: "", phone: "", address: "" },
        ].map((value) => ({ value, expected: toNewServiceCenter({ ...(value as any), selectedId: "" }, CENTERS) })),
    };
}

/** One example per line, so a change of a rule reads as a few changed lines. */
function write(fixtures: Record<string, unknown[]>): string {
    const parts = Object.entries(fixtures).map(([name, rows]) => `${JSON.stringify(name)}: [\n${rows.map((row) => JSON.stringify(row)).join(",\n")}\n]`);
    return `{\n${parts.join(",\n")}\n}\n`;
}

describe("the examples the mobile app is tested with", () => {
    const text = write(buildFixtures());

    it("are what the website's rules give now", () => {
        if (process.env.UPDATE_MOBILE_FIXTURES === "1" || !existsSync(FILE)) writeFileSync(FILE, text);
        expect(JSON.parse(readFileSync(FILE, "utf8"))).toEqual(JSON.parse(text));
    });

    it("cover rows that are saved and rows that are refused, for every status", () => {
        const { add, edit } = buildFixtures();
        for (const status of PICKED) {
            const results = add.filter((row) => row.status === status).map((row) => row.expected.result);
            expect(results.some((result) => result.details), status).toBe(true);
            expect(results.some((result) => result.error), status).toBe(true);
            expect(edit.filter((row) => row.update.status === status && row.expected.result.details).length, status).toBeGreaterThan(8);
        }
        expect(edit.some((row) => row.estimateOnBill)).toBe(true);
    });
});
