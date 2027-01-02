// The entry editor (components/modals/status-entry-edit.ts and edit-status-update-modal.tsx): a stored history row is
// opened, changed and built again. Opening and saving without a change must never move the bill or lose a detail,
// whoever wrote the row: the web forms, the mobile app, or a transport challan.
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { EditEntryForm } from "@/components/modals/edit-status-update-modal";
import { KEPT_WHEN_LEFT_OUT, buildEntryDetails, openEntry, payerOfEntry, type EntryForm } from "@/components/modals/status-entry-edit";
import type { ServiceCenterContact } from "@/components/modals/status-form-sections";
import { computeCharges } from "@/lib/utils/service-charges";

type Details = Record<string, any>;
const CENTERS: ServiceCenterContact[] = [{ _id: "sc1", name: "Cool Care", phone: "9811111111", address: "Karol Bagh" }, { _id: "sc2", name: "Zoel" }];

const row = (id: string, status: string, details: Details, minute = 0) => ({ id, status, updatedAt: new Date(Date.UTC(2027, 0, 2, 10, minute)).toISOString(), updatedBy: "Emp", details: { item: "SN1", ...details } });
const rma = (rows: any[], unit: Details = {}) => ({ id: "rma1", overallServiceCharge: 0, servicedProducts: [{ productName: "AC", items: [{ serialNumber: "SN1", serviceCharge: 0, inWarranty: false, ...unit }] }], statusUpdates: rows, payments: [] });

/** What the server stores for a saved entry: the sent object, and the keys it puts back when they are left out. */
function stored(sent: Details, before: Details): Details {
    const next = { ...sent };
    for (const key of KEPT_WHEN_LEFT_OUT) {
        if (key in next || !(key in before)) continue;
        if ((key === "repairCharge" || key === "totalAmount") && "partsAndServices" in sent) continue;
        next[key] = before[key];
    }
    return next;
}
function edit(service: any, id: string, change: Partial<EntryForm> | ((form: EntryForm) => Partial<EntryForm>) = {}, centers = CENTERS) {
    const entry = service.statusUpdates.find((update: any) => update.id === id);
    const opened = openEntry(service, entry, centers);
    const form = { ...opened.opening, ...(typeof change === "function" ? change(opened.opening) : change) };
    const result = buildEntryDetails(opened, form, centers);
    return { opened, form, result, payer: payerOfEntry(opened, form) };
}
/** The details sent for an edit, and the RMA after it. */
function save(service: any, id: string, change: Partial<EntryForm> | ((form: EntryForm) => Partial<EntryForm>) = {}, centers = CENTERS) {
    const { result } = edit(service, id, change, centers);
    if (!result.ok) throw new Error(`The editor refused: ${result.error}`);
    return {
        sent: result.details,
        after: { ...service, statusUpdates: service.statusUpdates.map((update: any) => (update.id === id ? { ...update, details: stored(result.details, update.details) } : update)) },
    };
}
const errorOf = (service: any, id: string, change: Partial<EntryForm>) => {
    const { result } = edit(service, id, change);
    return result.ok ? null : result.error;
};
const due = (service: any) => {
    const { serviceCharge, courierCharge, otherCharges, companyBorne, lines } = computeCharges(service);
    return { serviceCharge, courierCharge, otherCharges, companyBorne, lines: lines.map(({ kind, amount, payer, detail }) => ({ kind, amount, payer, detail })) };
};

const from = { from: "in_for_service", to: "x", requestedStatus: "x" };
const appCenter = { serviceCenterSource: "manual", serviceCenterName: "Ravi Works", serviceCenterPhone: "98", serviceCenterAddress: "Delhi", address: "Delhi", engineerName: "Ravi Works" };
const appNote = (note: string) => ({ notes: note, remarks: note });

/** One row of every kind, as each client writes it. */
const ROWS: Array<[string, string, Details]> = [
    ["web dispatch by courier", "gone_for_service", { ...from, serviceCenterSource: "registered", serviceCenterId: "sc1", serviceCenterName: "Cool Care", serviceCenterPhone: "9811111111", serviceCenterAddress: "Karol Bagh", address: "Karol Bagh", engineerName: "Cool Care", dispatchMode: "courier", courierName: "DTDC", docketNumber: "D1", trackingNumber: "D1", outboundCourierCharge: 150, chargeTo: "customer" }],
    ["web dispatch by hand, company pays", "gone_for_service", { ...from, serviceCenterSource: "manual", serviceCenterId: "gone-from-the-list", serviceCenterName: "New One", serviceCenterPhone: "", serviceCenterAddress: "", address: "", engineerName: "New One", dispatchMode: "hand_carry", personName: "Ravi", outboundCourierCharge: 80, chargeTo: "company", chargeToReason: "Goodwill" }],
    ["app dispatch", "gone_for_service", { ...from, ...appNote("Sent"), ...appCenter, docketNumber: "D2", trackingNumber: "D2", courierName: "", outboundCourierCharge: "120" }],
    ["challan dispatch", "gone_for_service", { ...from, note: "Dispatched", challanNumber: "TC-1", serviceCenterSource: "registered", serviceCenterId: "other", serviceCenterName: "Zoel Repairs", dispatchMode: "hand_carry", courierName: "", docketNumber: "", trackingNumber: "", personName: "Amit", outboundCourierCharge: 33.34, batchTotalCourierCharge: 100, batchItemCount: 3, chargeSource: "transport_challan_dispatch", chargeTo: "company" }],
    ["web in-house repair", "in_house_repair", { ...from, engineerName: "Ravi", partsAndServices: [{ name: "Fan motor", cost: 450 }, { name: "Gas", cost: 800 }], repairCharge: 1250, chargeTo: "customer", waterDamage: true, notes: "Burnt" }],
    ["web in-house repair edited in the app", "in_house_repair", { ...from, ...appCenter, engineerName: "Ravi", serviceCenterName: "Ravi", serviceCenterPhone: "", serviceCenterAddress: "", address: "", partsAndServices: [{ name: "Fan motor", cost: 450 }], repairCharge: "700", chargeTo: "customer", chargeToReason: "", waterDamage: "true", physicalDamage: "false", notes: "x" }],
    ["app in-house repair", "in_house_repair", { ...from, ...appNote("Fan changed"), ...appCenter, docketNumber: "", trackingNumber: "", courierName: "" }],
    ["web return", "back_from_service", { ...from, receiveMode: "courier", courierName: "DTDC", inboundDocketNumber: "R1", docketNumber: "R1", inboundCourierCharge: 100, courierCharge: 100, partsAndServices: [{ name: "Board", cost: 900 }], serviceChargeOnReturn: 900, repairCost: 900, billDetails: "B1", finalEstimate: "ok", chargeTo: "customer", informCustomer: true }],
    ["app return", "back_from_service", { ...from, ...appNote(""), inboundDocketNumber: "R-9", docketNumber: "R-9", courierName: "DTDC", inboundCourierCharge: 60, courierCharge: 60, serviceChargeOnReturn: 700 }],
    ["old return, one copy of each amount", "back_from_service", { courierCharge: "55", repairCost: "300", engineerName: "Zoel", address: "Delhi", billDetails: "B7" }],
    ["challan receive", "back_from_service", { ...from, notes: "Received via Challan TC-1", challanNumber: "TC-1", repairCost: 1200, serviceCenterAction: "repaired", receiveMode: "courier", courierName: "BlueDart", inboundDocketNumber: "I1", docketNumber: "I1", personName: "", inboundCourierCharge: 50, courierCharge: 50, serviceChargeOnReturn: 1200, batchTotalCourierCharge: 100, batchItemCount: 2, chargeSource: "transport_challan_receive", serviceCenterRemarks: "Compressor replaced", chargeTo: "company" }],
    ["web close", "closed", { ...from, resolution: "repaired", handoverNotes: "Remote given", partsAndServices: [{ name: "Labour", cost: 300 }], totalAmount: 300, chargeTo: "customer", handoverMode: "person", receivedByName: "Rahul", receivedByPhone: "98", amountCollectedNow: 300, paymentMode: "upi", paymentReference: "U1" }],
    ["old web close", "closed", { ...from, resolution: "repaired", handoverNotes: "ok", partsAndServices: [{ name: "Board", cost: "2000" }], totalAmount: "2000.00", paymentMode: "cash" }],
    ["app close", "closed", { ...from, ...appNote("Handed over"), resolution: "repaired", handoverNotes: "Handed over", repairCost: 500, totalAmount: 500, paymentMode: "cash", paymentReference: "" }],
    ["close with a payable and other charges", "closed", { handoverNotes: "ok", partsAndServices: [], totalAmount: "0.00", customerPayableCharge: 250, otherCharges: "40", chargeNotes: "Visit" }],
    ["web replacement from stock", "same_day_replacement", { ...from, handoverNotes: "Box", resolution: "replaced", customerPayableCharge: 750, chargeNotes: "Swap", replacementStockId: "stk1", replacements: [{ oldSerial: "SN1", newSerial: "NEW1" }], chargeTo: "company", chargeToReason: "Scheme", handoverMode: "courier", handoverCourierName: "DTDC", handoverDocketNumber: "H1", paymentMode: "cash", awaitingServiceCenterReturn: true, customerHandedOver: true, closedAsReplaced: true }],
    ["app replacement", "same_day_replacement", { ...from, ...appNote("Swap"), repairCost: 300, customerPayableCharge: 300, chargeNotes: "Swap", replacements: [{ oldSerial: "SN1", newSerial: "NEW2" }], paymentMode: "cash", paymentReference: "" }],
    ["replacement that also bills parts", "same_day_replacement", { ...from, resolution: "replaced", replacements: [{ oldSerial: "SN1", newSerial: "NEW3" }], partsAndServices: [{ name: "Stand", cost: 90 }], totalAmount: "90.00", customerPayableCharge: 10 }],
    ["old replacement without a new serial", "same_day_replacement", { ...from, replacementStockId: "stk9", customerPayableCharge: 0 }],
    ["web rejection", "rejected_for_service", { ...from, reason: "Liquid damage" }],
    ["app rejection", "rejected_for_service", { ...from, ...appNote("No parts") }],
    ["first entry", "in_for_service", { colour: "White", floor: 2, lift: true, empty: null }],
];

describe("opening an entry and saving it without a change", () => {
    it.each(ROWS)("%s: the bill, line by line, is the same and nothing the row said is lost", (_name, status, details) => {
        for (const unit of [{}, { inWarranty: true }, { serviceCharge: 500 }, { inWarranty: true, serviceCharge: 500, waterDamage: true }]) {
            const before = rma([row("u1", status, details)], unit);
            const { sent, after } = save(before, "u1");
            expect(due(after)).toEqual(due(before));

            const now = after.statusUpdates[0].details;
            for (const [key, value] of Object.entries(before.statusUpdates[0].details as Details)) {
                if (key === "partsAndServices" || key === "replacements") continue;
                // Empty text, and a second copy the row never had filled, may go; a value may become a plain number or a real tick.
                if (value === "" || value === null || value === "0.00" || value === 0) continue;
                const same = typeof now[key] === "number" ? Number(value) === now[key] : String(now[key]) === String(value);
                expect(same, `${key}: ${JSON.stringify(value)} became ${JSON.stringify(now[key])}`).toBe(true);
            }
            expect(now.replacements).toEqual((before.statusUpdates[0].details as Details).replacements);
            // Nothing is claimed that was not there: no payer, no carrier, no resolution, no empty new keys.
            for (const key of Object.keys(sent)) {
                if (key in details || key === "item") continue;
                expect(["number", "object"].includes(typeof sent[key]) || String(sent[key]).trim() !== "", `${key} was added empty`).toBe(true);
                expect(["chargeTo", "chargeToReason", "resolution", "handoverMode", "waterDamage", "physicalDamage", "informCustomer"]).not.toContain(key);
            }
            // Saving a second time changes nothing more.
            expect(save(after, "u1").after.statusUpdates[0].details).toEqual(now);
        }
    });

    it("a row edited in the app keeps the amount typed there, although its stored lines say another", () => {
        const before = rma([row("u1", "in_house_repair", ROWS[5][2])]);
        const { opened } = edit(before, "u1");
        expect(opened.opening.lines).toEqual([{ name: "Fan motor", cost: "700" }]);
        expect(save(before, "u1").sent).toMatchObject({ repairCharge: 700, partsAndServices: [{ name: "Fan motor", cost: 700 }] });
    });

    it("a close from the mobile app with a total and no lines is shown as one line and not reset to 0", () => {
        const before = rma([row("u1", "closed", ROWS[13][2])]);
        expect(edit(before, "u1").opened.opening.lines).toEqual([{ name: "Parts and service", cost: "500" }]);
        expect(save(before, "u1").sent.totalAmount).toBe(500);
        // A corrected amount is billed; the copies the app reads follow it, and so does the note it wrote twice.
        const { sent } = save(before, "u1", { lines: [{ name: "Labour", cost: "650" }], handoverNotes: "Given to Rahul" });
        expect(sent).toMatchObject({ totalAmount: 650, repairCost: 650, partsAndServices: [{ name: "Labour", cost: 650 }], handoverNotes: "Given to Rahul", notes: "Given to Rahul", remarks: "Given to Rahul" });
    });

    it("what the service center wrote still describes the amount after it is corrected", () => {
        const before = rma([row("u1", "back_from_service", ROWS[10][2])]);
        const { sent, after } = save(before, "u1", { lines: [{ name: "Service center repair", cost: "1000" }] });
        expect(sent).not.toHaveProperty("partsAndServices");
        expect(sent).toMatchObject({ serviceChargeOnReturn: 1000, repairCost: 1000 });
        expect(due(after).lines).toContainEqual({ kind: "return_service", amount: 1000, payer: "company", detail: "Compressor replaced" });
    });
});

describe("the service center of an entry", () => {
    it("one that was not touched is kept as stored, also when it is no longer in the saved list or the list could not be loaded", () => {
        for (const centers of [CENTERS, []]) {
            const before = rma([row("u1", "gone_for_service", ROWS[1][2])]);
            const { sent } = save(before, "u1", (form) => ({ carrier: { ...form.carrier, charge: "95" } }), centers);
            expect(sent).toMatchObject({ serviceCenterSource: "manual", serviceCenterId: "gone-from-the-list", serviceCenterName: "New One", outboundCourierCharge: 95 });
        }
    });

    it("another one is picked or typed, and the old id does not stay", () => {
        const before = rma([row("u1", "gone_for_service", ROWS[0][2])]);
        const picked = save(before, "u1", (form) => ({ serviceCenter: { ...form.serviceCenter, selectedId: "sc2" } })).sent;
        expect(picked).toMatchObject({ serviceCenterId: "sc2", serviceCenterName: "Zoel", serviceCenterPhone: "", engineerName: "Zoel" });
        const typed = save(before, "u1", (form) => ({ serviceCenter: { ...form.serviceCenter, mode: "manual", selectedId: "", name: "Third" } })).sent;
        expect(typed.serviceCenterName).toBe("Third");
        expect(typed).not.toHaveProperty("serviceCenterId");
    });

    it("an in-house row shows one only when it has one; it can be corrected or taken off", () => {
        const before = rma([row("u1", "in_house_repair", ROWS[6][2]), row("u2", "in_house_repair", ROWS[4][2], 1)]);
        expect(edit(before, "u1").opened.hasCenter).toBe(true);
        expect(edit(before, "u2").opened.hasCenter).toBe(false);
        // The app has one name for both: it follows the center until it is typed.
        expect(save(before, "u1", (form) => ({ serviceCenter: { ...form.serviceCenter, name: "Amit Works" } })).sent).toMatchObject({ serviceCenterName: "Amit Works", engineerName: "Amit Works" });
        expect(save(before, "u1", (form) => ({ engineerName: "Amit", serviceCenter: { ...form.serviceCenter, name: "Amit Works" } })).sent).toMatchObject({ serviceCenterName: "Amit Works", engineerName: "Amit" });
        const off = save(before, "u1", (form) => ({ engineerName: "Amit", serviceCenter: { ...form.serviceCenter, name: "" } })).sent;
        expect(Object.keys(off).filter((key) => key.startsWith("serviceCenter") || key === "address")).toEqual([]);
        expect(off.engineerName).toBe("Amit");
    });
});

describe("who pays in an edit", () => {
    const payerAfter = (details: Details, unit: Details, change: Partial<EntryForm> = {}, status = "in_house_repair") => {
        const { payer, result } = edit(rma([row("u1", status, details)], unit), "u1", change);
        return [payer.whoPays.chargeTo, result.ok ? result.details.chargeTo : result.error];
    };
    const warranty = { inWarranty: true };
    const parts = { lines: [{ name: "Fan", cost: "450" }] };
    const water = { damage: { waterDamage: true, physicalDamage: false } };

    it("Update repair: parts and damage are added when the repair is done", () => {
        const open = { ...from, engineerName: "Ravi", partsAndServices: [], repairCharge: 0, chargeTo: "company" };
        expect(payerAfter(open, warranty, parts)).toEqual(["company", "company"]);
        // Water found: the suggested payer was never changed by hand, so it follows.
        expect(payerAfter(open, warranty, { ...parts, ...water })).toEqual(["customer", "customer"]);
        // Picked by hand it stays; the other way round a reason is asked for.
        expect(payerAfter(open, warranty, { ...parts, ...water, payer: "company" })).toEqual(["company", "company"]);
        expect(payerAfter(open, warranty, { ...parts, payer: "customer" })).toEqual(["customer", "Give the reason the customer pays this charge."]);
        // A choice made against the suggestion, with its reason, is not overturned.
        expect(payerAfter({ ...open, chargeTo: "customer", chargeToReason: "Agreed" }, warranty, parts)).toEqual(["customer", "customer"]);
        expect(payerAfter({ ...open, chargeTo: "company", chargeToReason: "Goodwill" }, {}, { ...parts, ...water })).toEqual(["company", "company"]);
    });

    it("a row that names nobody keeps billing the customer; its first amount follows the suggestion", () => {
        const app = { ...from, ...appCenter };
        expect(payerAfter(app, warranty)).toEqual(["customer", undefined]);
        expect(payerAfter(app, warranty, parts)).toEqual(["company", "company"]);
        expect(payerAfter(app, {}, parts)).toEqual(["customer", "customer"]);
        // It already billed an amount: correcting the amount does not hand it to the company.
        expect(payerAfter({ ...app, repairCharge: 300 }, warranty, parts)).toEqual(["customer", undefined]);
    });

    it("the first charge typed in an edit takes the place of this unit's estimate only, as when it is typed in the form", () => {
        const two = (rows: any[]) => ({
            id: "rma1", overallServiceCharge: 100, payments: [], statusUpdates: rows,
            servicedProducts: [{ productName: "AC", items: [{ serialNumber: "SN1", serviceCharge: 300, inWarranty: false }, { serialNumber: "SN2", serviceCharge: 500, inWarranty: false }] }],
        });
        const fan = (cost: string) => ({ lines: [{ name: "Fan", cost }] });
        const closed = two([row("u1", "closed", { ...from, resolution: "repaired", handoverNotes: "", partsAndServices: [], totalAmount: 0, handoverMode: "person", receivedByName: "Rahul" })]);
        expect(due(closed).serviceCharge).toBe(900);
        const charged = save(closed, "u1", fan("200")).after;
        expect(due(charged).serviceCharge).toBe(800);
        // Taken off again, and typed again.
        const without = save(charged, "u1", { lines: [] }).after;
        expect(due(without).serviceCharge).toBe(900);
        expect(due(save(without, "u1", fan("250")).after).serviceCharge).toBe(850);

        const replaced = two([row("u1", "same_day_replacement", { ...from, customerPayableCharge: 0, replacements: [{ oldSerial: "SN1", newSerial: "N1" }], handoverMode: "person", receivedByName: "Rahul" })]);
        expect(due(save(replaced, "u1", { customerPayableCharge: "350" }).after).serviceCharge).toBe(950);
        // "Update repair" on an entry of the mobile app, and a return that so far had only its courier.
        expect(due(save(two([row("u1", "in_house_repair", { ...from, ...appCenter })]), "u1", fan("200")).after).serviceCharge).toBe(800);
        const back = two([row("u1", "back_from_service", { ...from, courierName: "DTDC", inboundDocketNumber: "R1", docketNumber: "R1", inboundCourierCharge: 80, courierCharge: 80, serviceChargeOnReturn: 0 })]);
        const repaired = due(save(back, "u1", fan("200")).after);
        expect([repaired.serviceCharge, repaired.courierCharge]).toEqual([800, 80]);
        // An amount an older row already billed keeps the old rule: correcting it moves nothing else.
        const older = two([row("u1", "closed", { ...from, resolution: "repaired", handoverNotes: "", partsAndServices: [{ name: "Fan", cost: 200 }], totalAmount: 200 })]);
        expect([due(older).serviceCharge, due(save(older, "u1", fan("250")).after).serviceCharge]).toEqual([200, 250]);
    });

    it("the payer of a transport challan row can be changed, with a reason", () => {
        const before = rma([row("u1", "gone_for_service", ROWS[3][2])], warranty);
        expect(errorOf(before, "u1", { payer: "customer" })).toBe("Give the reason the customer pays this charge.");
        const { sent, after } = save(before, "u1", { payer: "customer", payerReason: "Agreed" });
        expect(sent).toMatchObject({ chargeTo: "customer", chargeToReason: "Agreed", challanNumber: "TC-1", batchItemCount: 3, chargeSource: "transport_challan_dispatch" });
        expect([due(before).courierCharge, due(before).companyBorne]).toEqual([0, 33.34]);
        expect([due(after).courierCharge, due(after).companyBorne]).toEqual([33.34, 0]);
    });

    it("a close where the company took the estimate can be given back to the customer, who is then billed the estimate", () => {
        const details = { ...from, resolution: "repaired", handoverNotes: "", partsAndServices: [], totalAmount: 0, chargeTo: "company", handoverMode: "person", receivedByName: "Rahul" };
        const before = rma([row("u1", "closed", details)], { ...warranty, serviceCharge: 500 });
        expect(due(before).serviceCharge).toBe(0);
        // The bill no longer shows the estimate, and still the choice is offered.
        expect(edit(before, "u1").payer.asked).toBe(true);
        const { after } = save(before, "u1", { payer: "customer", payerReason: "Agreed at intake" });
        expect(due(after).serviceCharge).toBe(500);
        expect(after.statusUpdates[0].details.chargeToReason).toBe("Agreed at intake");
        // A charge typed at close takes its place, and when that is removed again the estimate is back.
        const charged = save(after, "u1", { lines: [{ name: "Labour", cost: "300" }], payer: "customer" }).after;
        expect(due(charged).serviceCharge).toBe(300);
        expect(due(save(charged, "u1", { lines: [{ name: "", cost: "" }], payer: "customer", payerReason: "Agreed" }).after).serviceCharge).toBe(500);
    });
});

describe("clearing a field", () => {
    it("sends it empty, because the server keeps what an edit leaves out", () => {
        const inHouse = rma([row("u1", "in_house_repair", ROWS[4][2])]);
        const cleared = save(inHouse, "u1", { lines: [], notes: " ", damage: { waterDamage: false, physicalDamage: false } });
        expect(cleared.sent).toMatchObject({ partsAndServices: [], repairCharge: 0, notes: "", waterDamage: false });
        expect(due(cleared.after).serviceCharge).toBe(0);

        const hand = rma([row("u1", "gone_for_service", ROWS[1][2])]);
        const courier = save(hand, "u1", (form) => ({ carrier: { ...form.carrier, mode: "courier", courierName: "DTDC" } })).sent;
        expect(courier).toMatchObject({ dispatchMode: "courier", courierName: "DTDC", personName: "" });

        const closed = rma([row("u1", "closed", ROWS[11][2])]);
        const other = save(closed, "u1", (form) => ({ handover: { ...form.handover, mode: "courier", courierName: "DTDC" } })).sent;
        expect(other).toMatchObject({ handoverMode: "courier", handoverCourierName: "DTDC", receivedByName: "", receivedByPhone: "" });
    });

    it("a custom detail that is removed goes, also one the server would put back", () => {
        const before = rma([row("u1", "back_from_service", { ...ROWS[10][2], remarks: "Received via Challan TC-1", colour: "White" })]);
        const { sent, after } = save(before, "u1", (form) => ({ custom: form.custom.filter((field) => field.key === "serviceCenterRemarks") }));
        expect(sent.notes).toBe("");
        expect(after.statusUpdates[0].details.notes).toBe("");
        expect(sent).not.toHaveProperty("colour");
        expect(sent).not.toHaveProperty("remarks");
        expect(sent.serviceCenterRemarks).toBe("Compressor replaced");
    });
});

describe("custom details", () => {
    const keys = (status: string, details: Details) => edit(rma([row("u1", status, details)]), "u1").opened.opening.custom.map((field) => field.key);

    it("only what no form knows is free text: no amount, tick, list or mark of the server", () => {
        const shown = Object.fromEntries(ROWS.map(([name, status, details]) => [name, keys(status, details)]).filter(([, list]) => list.length > 0));
        expect(shown).toEqual({
            "app dispatch": ["notes"],
            "challan dispatch": ["note"],
            "app in-house repair": ["docketNumber", "trackingNumber", "courierName"],
            "app return": ["notes", "remarks"],
            "old return, one copy of each amount": ["engineerName", "address"],
            "challan receive": ["notes", "serviceCenterRemarks"],
            "first entry": ["colour", "floor", "lift", "empty"],
        });
    });

    it("an unchanged one keeps its type, a changed one is text, and a stored object survives", () => {
        const before = rma([row("u1", "in_for_service", { floor: 2, lift: true, box: { a: 1 }, 0: "N", 1: "o" })]);
        const { sent } = save(before, "u1", (form) => ({ custom: [...form.custom.map((field) => (field.key === "lift" ? { ...field, value: "no" } : field)), { key: " colour ", value: "White" }, { key: "", value: "dropped" }] }));
        expect(sent).toEqual({ item: "SN1", floor: 2, lift: "no", box: { a: 1 }, 0: "N", 1: "o", colour: "White" });
    });

    it("cannot be named like a field of the form or a mark of the server, or twice the same", () => {
        const before = rma([row("u1", "closed", ROWS[11][2])]);
        for (const key of ["totalAmount", "chargeTo", "paymentMode", "item", "reversed", "replacementStockId"]) {
            expect(errorOf(before, "u1", { custom: [{ key, value: "1" }] })).toBe(`"${key}" cannot be used as the name of a custom detail. Use another name.`);
        }
        expect(errorOf(before, "u1", { custom: [{ key: "colour", value: "1" }, { key: "colour", value: "2" }] })).toBe('There are two custom details named "colour". Use another name for one of them.');
    });
});

describe("replacements and rejections", () => {
    it("the new serial is corrected for this unit only, and the stock unit stays", () => {
        const two = [{ oldSerial: "SN1", newSerial: "NEW1" }, { oldSerial: "SN2", newSerial: "NEW8" }];
        const before = rma([row("u1", "same_day_replacement", { ...ROWS[15][2], replacements: two })]);
        expect(save(before, "u1", { newSerial: "NEW5" }).sent).toMatchObject({ replacementStockId: "stk1", replacements: [{ oldSerial: "SN1", newSerial: "NEW5" }, two[1]], resolution: "replaced" });
        expect(errorOf(before, "u1", { newSerial: "" })).toBe("Please enter the new serial number.");
        expect(errorOf(before, "u1", { newSerial: "SN1" })).toBe("The replacement unit cannot have the same serial number as the unit it replaces.");
    });

    it("a row marked closed although the unit was replaced has the form of a replacement", () => {
        const before = rma([row("u1", "closed", { resolution: "replaced", replacements: [{ oldSerial: "SN1", newSerial: "N" }], customerPayableCharge: 5 })]);
        expect(edit(before, "u1").opened.kind).toBe("same_day_replacement");
    });

    it("the reason the app wrote as a note is corrected everywhere it stands", () => {
        const before = rma([row("u1", "rejected_for_service", ROWS[20][2])]);
        expect(edit(before, "u1").opened.opening.reason).toBe("No parts");
        expect(save(before, "u1", { reason: "Board not made any more" }).sent).toMatchObject({ reason: "Board not made any more", notes: "Board not made any more", remarks: "Board not made any more" });
        expect(errorOf(before, "u1", { reason: " " })).toBe("Give the reason the unit is rejected.");
    });
});

describe("the editor on screen", () => {
    const shown = (status: string, details: Details, unit: Details = {}) => {
        const service = rma([row("u1", status, details)], unit);
        const opened = openEntry(service, service.statusUpdates[0], CENTERS);
        const html = renderToStaticMarkup(createElement(EditEntryForm, { serviceId: "rma1", entryId: "u1", opened, centers: CENTERS, centersOn: true, onClose: () => undefined, onSaved: () => undefined }));
        return { html, text: html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ") };
    };

    it("every row can be opened, and no field is named in code words", () => {
        for (const [name, status, details] of ROWS) {
            const { text } = shown(status, details);
            expect(text, name).toContain("Serial number SN1");
            expect(text, name).toContain("Save Changes");
            expect(text.match(/\b[a-z]+[A-Z][A-Za-z]*\b/g), name).toBeNull();
        }
    });

    it("an in-house repair has an engineer and parts and no service center; an app row has its center too", () => {
        const web = shown("in_house_repair", ROWS[4][2], { inWarranty: true, physicalDamage: true });
        expect(web.text).toContain("Edit: In House Repair");
        expect(web.text).toContain("Engineer Name *");
        expect(web.html).toContain('value="Fan motor"');
        expect(web.text).toContain("Rs. 1250.00");
        expect(web.text).toContain("Physical damage (already marked)");
        expect(web.text).not.toContain("Service center");
        expect(shown("in_house_repair", ROWS[6][2]).text).toContain("Service center on this entry");
    });

    it("a dispatch has the carrier and who pays, and does not promise to save a typed center", () => {
        const { text } = shown("gone_for_service", ROWS[0][2]);
        expect(text).toContain("Sent To Service Center");
        expect(text).toContain("Hand carry (person taking it)");
        expect(text).toContain("Who pays the courier / carrying charge");
        expect(shown("gone_for_service", ROWS[1][2]).text).not.toContain("It will be saved");
    });

    it("an old close is not asked who took the product; one that said so keeps saying it", () => {
        expect(shown("closed", ROWS[13][2]).text).toContain("Who took the product (optional)");
        expect(shown("closed", ROWS[11][2]).text).not.toContain("Who took the product (optional)");
        expect(shown("closed", ROWS[13][2]).text).not.toContain("Additional Payable Charge");
        const older = shown("closed", ROWS[14][2]).text;
        expect(older).toContain("Additional Payable Charge (Rs.)");
        expect(older).toContain("Other Charges (Rs.)");
    });
});

describe("kept in step with the server", () => {
    it("the keys the server puts back are the ones this editor knows", () => {
        const source = readFileSync("lib/services/serviceRequest.service.ts", "utf8");
        const block = source.slice(source.indexOf("const EDIT_KEPT_WHEN_ABSENT_KEYS = ["));
        const names = Array.from(block.slice(0, block.indexOf("]")).matchAll(/"([A-Za-z]+)"/g)).map((match) => match[1]);
        expect([...KEPT_WHEN_LEFT_OUT].sort()).toEqual(names.sort());
    });
});
