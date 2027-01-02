// What the status forms store and what it does to the bill: the shipped mobile app's payloads, the new keys of the
// web forms (who pays, repair lines, damage found, who carries it), a typed service center that is saved, the payer
// on transport challan rows, Edit RMA, edits of a history entry, and the amount in the customer's WhatsApp.
import { SignJWT } from "jose";
import { ObjectId } from "mongodb";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getCollectibleBreakdown, unitBill } from "@/lib/utils/service-charges";
import { getCollectibleBreakdown as breakdownBeforeThisStep } from "../unit/helpers/legacy-charges";
import { rejects, resetAll, rmaBody, seedFirm, getRma, rmaItem, type Actor, type World } from "./helpers";

const sent = vi.hoisted(() => [] as any[]);
vi.mock("@/lib/whatsapp-utils", () => ({
    sendWhatsAppMessage: async (payload: any) => { sent.push(payload); return true; },
    sendWhatsAppMessageDetailed: async () => ({ ok: true }),
    notifyOnSiteCreation: async () => true,
    notifyEngineerAssigned: async () => true,
    notifyEngineerAssignmentDetails: async () => true,
    notifyOnSiteOtp: async () => true,
    notifyOnSiteClosure: async () => true,
    notifyDirectStockBill: async () => true,
}));

type Details = Record<string, any>;
type Unit = { serial: string; inWarranty?: boolean; waterDamage?: unknown; physicalDamage?: unknown; serviceCharge?: number };

const OTP = "123456";
const FINAL = ["closed", "same_day_replacement", "rejected_for_service"];
const CENTER = { name: "Zoel India", phone: "9598640640", address: "Shivpur" };

let w: World;
let centerId: string;

beforeEach(async () => {
    await resetAll();
    w = await seedFirm("Firm A", "off");
    const _id = new ObjectId();
    await w.db.collection("service_contacts").insertOne({ _id, firmId: w.firmOid, ...CENTER, createdAt: new Date() });
    centerId = _id.toString();
    sent.length = 0;
});
afterEach(() => {
    vi.restoreAllMocks();
});

const sr = () => import("@/lib/services/serviceRequest.service");
const tc = () => import("@/lib/services/transportChallan.service");

// --- Calling the routes the way the clients do ---------------------------------------------------------------------

async function http(handler: any, method: string, params: Record<string, string>, body?: unknown, actor: Actor = w.emp) {
    const token = await new SignJWT({ id: actor.id, role: actor.role, firmId: actor.firmId }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode(process.env.JWT_SECRET_KEY!));
    const response: Response = await handler(
        new NextRequest("http://localhost/x", { method, headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }),
        { params: Promise.resolve(params) }
    );
    return { status: response.status, body: await response.json() };
}
/** PATCH of one unit: what the mobile app calls for a status. The customer's OTP is planted for a final status. */
async function patchStatus(rmaId: string, serialNumber: string, status: string, details: Details) {
    if (FINAL.includes(status)) await plantOtp(rmaId, [serialNumber]);
    const { PATCH } = await import("@/app/api/employee/service-requests/[id]/items/[serialNumber]/status/route");
    return http(PATCH, "PATCH", { id: rmaId, serialNumber }, { status, otp: FINAL.includes(status) ? OTP : "", details });
}
async function setStatus(rmaId: string, serialNumber: string, status: string, details: Details) {
    const response = await patchStatus(rmaId, serialNumber, status, details);
    expect(response).toMatchObject({ status: 200 });
}
async function putBatch(rmaId: string, body: Details) {
    const { PUT } = await import("@/app/api/employee/service-requests/[id]/batch-status-update/route");
    return http(PUT, "PUT", { id: rmaId }, body);
}
async function putEntry(rmaId: string, entryId: unknown, details: Details) {
    const statusUpdateId = String(entryId);
    const { PUT } = await import("@/app/api/employee/service-requests/[id]/status/[statusUpdateId]/route");
    return http(PUT, "PUT", { id: rmaId, statusUpdateId }, { details });
}
async function saveEntry(rmaId: string, entryId: unknown, details: Details) {
    expect(await putEntry(rmaId, entryId, details)).toMatchObject({ status: 200 });
}
async function loaded(rmaId: string) {
    const { GET } = await import("@/app/api/employee/service-requests/[id]/route");
    const response = await http(GET, "GET", { id: rmaId });
    expect(response.status).toBe(200);
    return response.body;
}
async function pickerCenters() {
    const { GET } = await import("@/app/api/firm-admin/service-contacts/route");
    const response = await http(GET, "GET", {});
    expect(response.status).toBe(200);
    return response.body as any[];
}

// --- Data ----------------------------------------------------------------------------------------------------------

/** Units are out of warranty unless a test says otherwise. */
function unitsBody(units: Unit[]) {
    const body: any = rmaBody(w, units.map((unit) => ({ serial: unit.serial, date: "2026-02-05" })));
    units.forEach((unit, index) => Object.assign(body.servicedProducts[0].items[index], { inWarranty: false, ...unit, serialNumber: unit.serial, serial: undefined }));
    return body;
}
async function rmaOf(...units: Array<string | Unit>) {
    const created = await (await sr()).createServiceRequest(unitsBody(units.map((unit) => (typeof unit === "string" ? { serial: unit } : unit))), w.firmId, w.emp.id);
    return { id: created._id.toString(), rmaCode: created.rmaCode };
}
async function plantOtp(rmaId: string, serials: string[]) {
    await w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rmaId) }, { $set: { pendingOtp: { code: OTP, expiry: new Date(Date.now() + 600_000), generatedAt: new Date(), attempts: 0, resendCount: 1, serialNumbers: serials } } });
}
const rowsOf = async (rmaId: string, serial: string) => ((await getRma(w, rmaId)).statusUpdates as any[]).filter((u) => u.details?.item === serial);
const lastRow = async (rmaId: string, serial: string, status?: string) => (await rowsOf(rmaId, serial)).filter((u) => !status || u.status === status).at(-1);
const bill = async (rmaId: string) => {
    const { serviceCharge, courierCharge, otherCharges, amountDue, companyBorne } = getCollectibleBreakdown(await getRma(w, rmaId));
    return { serviceCharge, courierCharge, otherCharges, amountDue, companyBorne };
};
const owes = (serviceCharge: number, courierCharge = 0, companyBorne = 0) => ({ serviceCharge, courierCharge, otherCharges: 0, amountDue: serviceCharge + courierCharge, companyBorne });
const centersSaved = () => w.db.collection("service_contacts").find({ firmId: w.firmOid }).sort({ createdAt: 1, _id: 1 }).toArray();
const damageOf = async (rmaId: string, serial: string) => {
    const { waterDamage, physicalDamage } = await rmaItem(w, rmaId, serial);
    return { waterDamage, physicalDamage };
};

// --- The shipped mobile app ----------------------------------------------------------------------------------------

/** What the app's status sheet sends (sheets/status_update_sheet.dart `_submit`): every field, typed or not. */
const app = {
    always: (notes = "") => ({ notes, remarks: notes }),
    registered: () => ({ serviceCenterSource: "registered", serviceCenterId: centerId, serviceCenterName: CENTER.name, serviceCenterPhone: CENTER.phone, serviceCenterAddress: CENTER.address, address: CENTER.address, engineerName: CENTER.name }),
    manual: (name: string, phone = "", address = "") => ({ serviceCenterSource: "manual", serviceCenterName: name, serviceCenterPhone: phone, serviceCenterAddress: address, address, engineerName: name }),
    docket: (docket = "", courierName = "") => ({ docketNumber: docket, trackingNumber: docket, courierName }),
    gone: (charge = 0, docket = "", courier = "") => ({ ...app.always(), ...app.registered(), ...app.docket(docket, courier), outboundCourierCharge: charge }),
    inHouse: () => ({ ...app.always("Fan changed"), ...app.manual("Ravi"), ...app.docket() }),
    back: (courier = 0, service = 0) => ({ ...app.always(), inboundDocketNumber: "R-9", docketNumber: "R-9", courierName: "DTDC", inboundCourierCharge: courier, courierCharge: courier, serviceChargeOnReturn: service }),
    payment: (amount?: number) => ({ ...(amount === undefined ? {} : { amountCollectedNow: amount }), paymentMode: "cash", paymentReference: "" }),
    closedRepaired: (total = 0, collected?: number) => ({ ...app.always("Handed over"), resolution: "repaired", handoverNotes: "Handed over", repairCost: total, totalAmount: total, ...app.payment(collected) }),
    replaced: (serial: string, newSerial: string, charge = 0) => ({ ...app.always(), repairCost: charge, customerPayableCharge: charge, chargeNotes: "", replacements: [{ oldSerial: serial, newSerial }], ...app.payment() }),
};

const APP_PRIMARY_KEYS = [
    "handoverNotes", "partsAndServices", "serviceCharge", "totalAmount", "customerPayableCharge", "chargeNotes", "replacements", "reason", "from", "to",
    "notes", "address", "engineerName", "billDetails", "finalEstimate", "item", "serviceCenterSource", "serviceCenterId", "serviceCenterName", "serviceCenterPhone", "serviceCenterAddress",
];
/**
 * What the app's edit sheet sends for a stored entry (sheets/edit_status_update_sheet.dart `_submit`). Keys it has no
 * field for are shown as text, so they come back as text; its own keys are dropped unless the status writes them.
 * `typed` is what the operator changed in those text fields.
 */
function appEdit(entry: { status: string; details: Details }, typed: Record<string, string> = {}): Details {
    const d = JSON.parse(JSON.stringify(entry.details)) as Details;
    const out: Details = {};
    const text = (value: unknown) => String(value ?? "").trim();
    if (entry.status === "closed") {
        const parts = (d.partsAndServices ?? []).map((p: any) => ({ name: text(p.name), cost: text(p.cost) })).filter((p: any) => p.name && p.cost);
        Object.assign(out, { handoverNotes: text(d.handoverNotes), partsAndServices: parts, totalAmount: parts.reduce((sum: number, p: any) => sum + Number(p.cost), 0).toFixed(2), customerPayableCharge: Number(d.customerPayableCharge ?? 0), chargeNotes: text(d.chargeNotes) });
    } else if (entry.status === "same_day_replacement") {
        Object.assign(out, { replacements: d.replacements ?? [], customerPayableCharge: Number(d.customerPayableCharge ?? 0), chargeNotes: text(d.chargeNotes) });
    } else if (entry.status === "rejected_for_service") {
        out.reason = text(d.reason);
    } else if (entry.status === "gone_for_service" || entry.status === "in_house_repair") {
        const name = text(d.serviceCenterName ?? d.engineerName);
        const address = text(d.serviceCenterAddress ?? d.address);
        if (!name) throw new Error("The app does not save this entry without a service centre name.");
        Object.assign(out, { serviceCenterSource: "manual", serviceCenterName: name, serviceCenterPhone: text(d.serviceCenterPhone), serviceCenterAddress: address, address, engineerName: name });
    } else {
        for (const key of ["address", "engineerName", "billDetails", "finalEstimate"]) if (key in d) out[key] = text(d[key]);
    }
    for (const [key, value] of Object.entries(d)) if (!APP_PRIMARY_KEYS.includes(key)) out[key] = String(value);
    Object.assign(out, typed);
    for (const key of ["from", "to", "item"]) if (d[key] != null) out[key] = d[key];
    return out;
}

// --- The web forms -------------------------------------------------------------------------------------------------

const PARTS = [{ name: "Fan motor", cost: 450 }, { name: "Gas refill", cost: 800 }];
const web = {
    gone: (more: Details = {}) => ({ serviceCenterSource: "registered", serviceCenterId: centerId, serviceCenterName: CENTER.name, serviceCenterPhone: CENTER.phone, serviceCenterAddress: CENTER.address, address: CENTER.address, engineerName: CENTER.name, dispatchMode: "hand_carry", personName: "Suresh", outboundCourierCharge: 60, chargeTo: "customer", ...more }),
    typedCenter: (name: string, more: Details = {}) => ({ serviceCenterSource: "manual", serviceCenterName: name, serviceCenterPhone: "", serviceCenterAddress: "", address: "", engineerName: name, dispatchMode: "courier", courierName: "DTDC", docketNumber: "D-1", trackingNumber: "D-1", outboundCourierCharge: 0, chargeTo: "customer", ...more }),
    inHouse: (more: Details = {}) => ({ engineerName: "Ravi", partsAndServices: PARTS, repairCharge: 1250, chargeTo: "customer", notes: "Ran it for an hour", ...more }),
    back: (more: Details = {}) => ({ receiveMode: "courier", courierName: "DTDC", inboundDocketNumber: "R-9", docketNumber: "R-9", inboundCourierCharge: 80, courierCharge: 80, partsAndServices: PARTS, serviceChargeOnReturn: 1250, repairCost: 1250, billDetails: "INV-7", finalEstimate: "Board is old", chargeTo: "customer", ...more }),
    closed: (more: Details = {}) => ({ resolution: "repaired", handoverNotes: "Tested", partsAndServices: [{ name: "Remote", cost: 200 }], totalAmount: 200, customerPayableCharge: 0, chargeNotes: "", chargeTo: "customer", handoverMode: "person", receivedByName: "Anita", receivedByPhone: "9811111111", paymentMode: "upi", amountCollectedNow: 100, paymentReference: "U-1", ...more }),
};
const SERVER_KEYS = (serial: string, from: string, to: string, requested = to) => ({ item: serial, from, to, requestedStatus: requested });

describe("the shipped mobile app", () => {
    it("every status it sends is still saved, with exactly what it sent, and billed exactly as before this step", async () => {
        const rma = await rmaOf({ serial: "A1001", serviceCharge: 250 }, "A1002", "A1003", "A1004");
        const steps: Array<[string, string, string, Details, ReturnType<typeof owes>]> = [
            // serial, from, status, payload, what the customer owes after it
            ["A1001", "in_for_service", "gone_for_service", app.gone(100, "D-1", "DTDC"), owes(250, 100)],
            // Zeros mean "not typed": the intake estimate stays.
            ["A1001", "gone_for_service", "back_from_service", app.back(), owes(250, 100)],
            ["A1001", "back_from_service", "in_house_repair", app.inHouse(), owes(250, 100)],
            ["A1001", "in_house_repair", "gone_for_service", app.gone(40), owes(250, 40 + 100)],
            ["A1001", "gone_for_service", "back_from_service", app.back(70, 300), owes(300, 140 + 70)],
            ["A1001", "back_from_service", "closed", app.closedRepaired(500), owes(800, 210)],
            ["A1002", "in_for_service", "same_day_replacement", app.replaced("A1002", "B2002", 150), owes(950, 210)],
            ["A1003", "in_for_service", "rejected_for_service", app.always("Customer refused the estimate"), owes(950, 210)],
            ["A1004", "in_for_service", "in_house_repair", app.inHouse(), owes(950, 210)],
        ];
        for (const [serial, from, status, payload, expected] of steps) {
            await setStatus(rma.id, serial, status, payload);
            expect((await rmaItem(w, rma.id, serial)).status).toBe(status);
            const row = await lastRow(rma.id, serial);
            expect({ status: row.status, details: row.details }).toEqual({ status, details: { ...payload, ...SERVER_KEYS(serial, from, status) } });
            expect(await bill(rma.id)).toEqual(expected);
        }
        // Nothing was collected: the app always names a payment mode.
        expect((await getRma(w, rma.id)).payments ?? []).toEqual([]);
    });

    it("one trip and a close give the same figures as the calculation before this step, payment included, also through a batch", async () => {
        const rma = await rmaOf("A1001", "A1002");
        const same = async () => {
            const stored = await getRma(w, rma.id);
            const { companyBorne, ...now } = getCollectibleBreakdown(stored);
            expect(companyBorne).toBe(0);
            expect(now).toEqual(breakdownBeforeThisStep(stored));
            return now;
        };
        await setStatus(rma.id, "A1001", "gone_for_service", app.gone(100, "D-1", "DTDC"));
        await same();
        const batch = (updates: Details[], otp = "") => putBatch(rma.id, { updates, otp });
        expect((await batch([{ serialNumber: "A1001", newStatus: "back_from_service", details: app.back(70, 300) }, { serialNumber: "A1002", newStatus: "in_house_repair", details: app.inHouse() }])).status).toBe(200);
        await same();
        await plantOtp(rma.id, ["A1001", "A1002"]);
        expect((await batch([{ serialNumber: "A1001", newStatus: "closed", details: app.closedRepaired(500, 400) }, { serialNumber: "A1002", newStatus: "closed", details: app.closedRepaired(0) }], OTP)).status).toBe(200);
        expect(await same()).toMatchObject({ serviceCharge: 800, courierCharge: 170, amountDue: 970, amountCollected: 400, balanceDue: 570 });
    });

    it("a close marked replaced is still stored as a same day replacement and charged once", async () => {
        const rma = await rmaOf("A1001");
        await setStatus(rma.id, "A1001", "in_house_repair", app.inHouse());
        await setStatus(rma.id, "A1001", "closed", { ...app.replaced("A1001", "B2001", 150), resolution: "replaced", handoverNotes: "" });
        const row = await lastRow(rma.id, "A1001");
        expect(row.status).toBe("same_day_replacement");
        expect(row.details).toMatchObject(SERVER_KEYS("A1001", "in_house_repair", "same_day_replacement", "closed"));
        expect(await bill(rma.id)).toEqual(owes(150));
    });
});

describe("the web forms", () => {
    it("every status is saved with its new keys, and the unit's bill is built from them", async () => {
        const rma = await rmaOf("A1001", "A1002", "A1003");
        await setStatus(rma.id, "A1001", "gone_for_service", web.gone());
        expect((await lastRow(rma.id, "A1001")).details).toEqual({ ...web.gone(), ...SERVER_KEYS("A1001", "in_for_service", "gone_for_service") });
        await setStatus(rma.id, "A1001", "back_from_service", web.back());
        expect((await lastRow(rma.id, "A1001")).details).toEqual({ ...web.back(), ...SERVER_KEYS("A1001", "gone_for_service", "back_from_service") });
        await setStatus(rma.id, "A1001", "in_house_repair", web.inHouse({ partsAndServices: [{ name: "Capacitor", cost: 90 }], repairCharge: 90, chargeTo: "company", chargeToReason: "Our mistake" }));
        expect((await lastRow(rma.id, "A1001")).details).toMatchObject({ engineerName: "Ravi", repairCharge: 90, chargeTo: "company", chargeToReason: "Our mistake", notes: "Ran it for an hour" });
        await setStatus(rma.id, "A1001", "closed", web.closed());
        expect((await lastRow(rma.id, "A1001")).details).toEqual({ ...web.closed(), ...SERVER_KEYS("A1001", "in_house_repair", "closed") });
        await setStatus(rma.id, "A1002", "same_day_replacement", { replacements: [{ oldSerial: "A1002", newSerial: "B2002" }], customerPayableCharge: 150, chargeTo: "company", chargeToReason: "Goodwill", handoverMode: "courier", handoverCourierName: "BlueDart", handoverDocketNumber: "H-3", paymentMode: "cash" });
        expect((await lastRow(rma.id, "A1002")).details).toMatchObject({ chargeTo: "company", handoverMode: "courier", handoverCourierName: "BlueDart", handoverDocketNumber: "H-3" });
        await setStatus(rma.id, "A1003", "rejected_for_service", { reason: "No parts available", handoverMode: "person", receivedByName: "Anita" });
        expect((await lastRow(rma.id, "A1003")).details).toMatchObject({ reason: "No parts available", receivedByName: "Anita" });

        expect(await bill(rma.id)).toEqual(owes(1250 + 200, 60 + 80, 90 + 150));
        expect((await loaded(rma.id)).collectible).toMatchObject({ serviceCharge: 1450, courierCharge: 140, amountDue: 1590, amountCollected: 100, balanceDue: 1490, companyBorne: 240 });
        expect(unitBill(await getRma(w, rma.id), "A1001").lines.map((l) => [l.label, l.amount, l.payer])).toEqual([
            ["Courier to service center", 60, "customer"],
            ["Courier from service center", 80, "customer"],
            ["Service center repair", 1250, "customer"],
            ["In-house repair", 90, "company"],
            ["Parts and service at close", 200, "customer"],
        ]);
    });

    it("the billed amount follows the repair lines, whatever amount came with them; costs may be text", async () => {
        const rma = await rmaOf("A1001", "A1002", "A1003");
        await setStatus(rma.id, "A1001", "in_house_repair", web.inHouse({ partsAndServices: [{ name: "Fan", cost: "450.50" }, { name: "Labour", cost: 100 }], repairCharge: 1 }));
        expect((await lastRow(rma.id, "A1001")).details.repairCharge).toBe(550.5);
        await setStatus(rma.id, "A1002", "gone_for_service", web.gone({ outboundCourierCharge: 0 }));
        await setStatus(rma.id, "A1002", "back_from_service", web.back({ serviceChargeOnReturn: 1, repairCost: 2, inboundCourierCharge: 0, courierCharge: 0 }));
        expect((await lastRow(rma.id, "A1002")).details).toMatchObject({ serviceChargeOnReturn: 1250, repairCost: 1250 });
        expect(await bill(rma.id)).toEqual(owes(1800.5));
        // No lines, or only an empty form row: the amount that was typed stands.
        await setStatus(rma.id, "A1003", "in_house_repair", web.inHouse({ partsAndServices: [{ name: "", cost: "" }], repairCharge: 75 }));
        expect((await lastRow(rma.id, "A1003")).details.repairCharge).toBe(75);
    });

    it("bad new values are refused with 400 before anything is saved", async () => {
        const rma = await rmaOf("A1001");
        const before = await getRma(w, rma.id);
        const cases: Array<[string, Details, string]> = [
            ["in_house_repair", web.inHouse({ chargeTo: "dealer" }), "Choose who pays: the customer or the company."],
            ["in_house_repair", web.inHouse({ partsAndServices: [], repairCharge: -5 }), "Repair charge must be a number that is zero or more."],
            ["gone_for_service", web.gone({ personName: "  " }), "Enter the name of the person carrying the unit."],
            ["gone_for_service", web.gone({ dispatchMode: "pigeon" }), "Choose how the unit is sent: by courier or hand carry."],
        ];
        for (const [status, details, message] of cases) {
            const response = await patchStatus(rma.id, "A1001", status, details);
            expect(response.status).toBe(400);
            expect(response.body.error).toContain(message);
        }
        expect(await getRma(w, rma.id)).toEqual(before);
    });
});

describe("damage found while repairing", () => {
    it("turns the unit's mark on, for that unit only, and a later entry without it never turns it off", async () => {
        const rma = await rmaOf("A1001", "A1002");
        expect(await damageOf(rma.id, "A1001")).toEqual({ waterDamage: false, physicalDamage: false });
        await setStatus(rma.id, "A1001", "in_house_repair", web.inHouse({ waterDamage: true, physicalDamage: false }));
        expect(await damageOf(rma.id, "A1001")).toEqual({ waterDamage: true, physicalDamage: false });
        expect(await damageOf(rma.id, "A1002")).toEqual({ waterDamage: false, physicalDamage: false });

        await setStatus(rma.id, "A1001", "gone_for_service", web.gone());
        await setStatus(rma.id, "A1001", "back_from_service", web.back({ waterDamage: false, physicalDamage: "true" }));
        expect(await damageOf(rma.id, "A1001")).toEqual({ waterDamage: true, physicalDamage: true });
        await setStatus(rma.id, "A1001", "in_house_repair", web.inHouse({ waterDamage: false, physicalDamage: "false" }));
        expect(await damageOf(rma.id, "A1001")).toEqual({ waterDamage: true, physicalDamage: true });
        // The screens get it.
        expect((await loaded(rma.id)).servicedProducts[0].items.map((i: any) => [i.serialNumber, i.waterDamage, i.physicalDamage])).toEqual([["A1001", true, true], ["A1002", false, false]]);
    });

    it("is read only from the two repair statuses, and not from a check-only call", async () => {
        const rma = await rmaOf("A1001");
        expect(await putBatch(rma.id, { updates: [{ serialNumber: "A1001", newStatus: "in_house_repair", details: web.inHouse({ waterDamage: true }) }], checkOnly: true })).toMatchObject({ status: 200, body: { ok: true, needsOtp: false } });
        await setStatus(rma.id, "A1001", "gone_for_service", web.gone({ waterDamage: true }));
        expect(await damageOf(rma.id, "A1001")).toEqual({ waterDamage: false, physicalDamage: false });
    });

    it("ticked in an edit it marks the unit too; an unrelated edit does not bring back a mark taken off in Edit RMA", async () => {
        const rma = await rmaOf("A1001");
        await setStatus(rma.id, "A1001", "in_house_repair", web.inHouse());
        let row = await lastRow(rma.id, "A1001");
        await saveEntry(rma.id, row._id, { ...row.details, physicalDamage: true });
        expect(await damageOf(rma.id, "A1001")).toEqual({ waterDamage: false, physicalDamage: true });

        await (await sr()).updateServiceRequestInfo(rma.id, w.firmId, w.emp.id, unitsBody([{ serial: "A1001", waterDamage: false, physicalDamage: false }]));
        expect(await damageOf(rma.id, "A1001")).toEqual({ waterDamage: false, physicalDamage: false });
        row = await lastRow(rma.id, "A1001");
        await saveEntry(rma.id, row._id, { ...row.details, notes: "Cleaned" });
        expect(await damageOf(rma.id, "A1001")).toEqual({ waterDamage: false, physicalDamage: false });
    });
});

describe("a service center typed in the form", () => {
    it("is saved once, found again by its name in another case and by its phone, and offered by the picker", async () => {
        const rma = await rmaOf("A1001", "A1002", "A1003", "A1004");
        await setStatus(rma.id, "A1001", "gone_for_service", web.typedCenter("  Cool Care (Pune) ", { serviceCenterPhone: "+91 98220 11223", serviceCenterAddress: "MG Road" }));
        const [, saved, ...more] = await centersSaved();
        expect(more).toEqual([]);
        expect(saved).toMatchObject({ name: "Cool Care (Pune)", phone: "+91 98220 11223", address: "MG Road" });
        const id = saved._id.toString();
        expect((await lastRow(rma.id, "A1001")).details).toMatchObject({ serviceCenterId: id, serviceCenterSource: "manual" });

        await setStatus(rma.id, "A1002", "gone_for_service", web.typedCenter("cool care (PUNE)"));
        await setStatus(rma.id, "A1003", "gone_for_service", web.typedCenter("CC Pune branch", { serviceCenterPhone: "9822011223" }));
        // The app's typed center too.
        await setStatus(rma.id, "A1004", "gone_for_service", { ...app.always(), ...app.manual("Cool Care (Pune)"), ...app.docket(), outboundCourierCharge: 0 });
        for (const serial of ["A1002", "A1003", "A1004"]) expect((await lastRow(rma.id, serial)).details.serviceCenterId).toBe(id);
        expect(await centersSaved()).toHaveLength(2);

        expect((await pickerCenters()).map((c) => [c._id, c.name, c.phone, c.address])).toEqual([[id, "Cool Care (Pune)", "+91 98220 11223", "MG Road"], [centerId, CENTER.name, CENTER.phone, CENTER.address]]);
    });

    it("typed for two units in one save it is saved once, without a phone", async () => {
        const rma = await rmaOf("A1001", "A1002");
        expect((await putBatch(rma.id, { updates: ["A1001", "A1002"].map((serialNumber) => ({ serialNumber, newStatus: "gone_for_service", details: web.typedCenter("New Hands") })) })).status).toBe(200);
        const centers = await centersSaved();
        expect(centers.map((c) => [c.name, c.phone])).toEqual([[CENTER.name, CENTER.phone], ["New Hands", ""]]);
        for (const serial of ["A1001", "A1002"]) expect((await lastRow(rma.id, serial)).details.serviceCenterId).toBe(centers[1]._id.toString());
    });

    it.each(["NA", "-", "0", "0000000000"])("a placeholder phone (%s) is not stored, and does not turn two centers into one", async (serviceCenterPhone) => {
        await w.db.collection("service_contacts").insertOne({ firmId: w.firmOid, name: "Older Center", phone: serviceCenterPhone, address: "", createdAt: new Date() });
        const rma = await rmaOf("A1001", "A1002");
        await setStatus(rma.id, "A1001", "gone_for_service", web.typedCenter("Alpha Repairs", { serviceCenterPhone }));
        await setStatus(rma.id, "A1002", "gone_for_service", web.typedCenter("Beta Electronics", { serviceCenterPhone }));
        const centers = await centersSaved();
        expect(centers.slice(-2).map((c) => [c.name, c.phone])).toEqual([["Alpha Repairs", ""], ["Beta Electronics", ""]]);
        expect((await lastRow(rma.id, "A1002")).details.serviceCenterId).toBe(centers.at(-1)!._id.toString());
    });

    it("a name like a pattern matches only itself, another firm's center is not used, and an old contact is not saved again", async () => {
        const rma = await rmaOf("A1001", "A1002", "A1003");
        const other = await seedFirm("Firm B", "off");
        const theirs = (await w.db.collection("service_contacts").insertOne({ firmId: other.firmOid, name: "Z.*", phone: "", address: "", createdAt: new Date(0) })).insertedId.toString();
        await setStatus(rma.id, "A1001", "gone_for_service", web.typedCenter("Z.*"));
        const mine = (await lastRow(rma.id, "A1001")).details.serviceCenterId;
        expect([centerId, theirs]).not.toContain(mine);

        await w.db.collection("contacts").insertOne({ firmId: w.firmOid, name: "Old Hands", phone: "9000000077", type: "service_center", address: "", createdAt: new Date() });
        await setStatus(rma.id, "A1002", "gone_for_service", web.typedCenter("old hands"));
        expect((await pickerCenters()).map((c) => c.name).sort()).toEqual(["Old Hands", "Z.*", CENTER.name]);
        // One that was picked is not looked up again.
        await setStatus(rma.id, "A1003", "gone_for_service", web.gone({ serviceCenterName: "Renamed since" }));
        expect((await lastRow(rma.id, "A1003")).details.serviceCenterId).toBe(centerId);
        expect(await centersSaved()).toHaveLength(3);
    });

    it("nothing is saved by a check-only call, by a refused change or for an in-house repair", async () => {
        const rma = await rmaOf("A1001", "A1002");
        const updates = [{ serialNumber: "A1001", newStatus: "gone_for_service", details: web.typedCenter("New Hands") }];
        expect((await putBatch(rma.id, { updates, checkOnly: true })).status).toBe(200);
        expect((await putBatch(rma.id, { updates: [...updates, { serialNumber: "A1002", newStatus: "back_from_service", details: {} }] })).status).toBe(409);
        await setStatus(rma.id, "A1002", "in_house_repair", app.inHouse());
        expect(await centersSaved()).toHaveLength(1);
    });

    it("with the Service Centers module off the status is saved and the center is not", async () => {
        const rma = await rmaOf("A1001");
        const { invalidateAll } = await import("@/lib/entitlements/cache");
        const previous = process.env.ENTITLEMENTS_ENFORCEMENT;
        process.env.ENTITLEMENTS_ENFORCEMENT = "on";
        await w.db.collection("firms").updateOne({ _id: w.firmOid }, { $set: { plan: { templateKey: "legacy-advanced" }, entitlements: { modules: { "service-centers": false, "transport-challans": false }, limits: {}, lifecycle: { graceDays: 5, readOnlyDays: 30 }, overrides: { modules: ["service-centers", "transport-challans"], limits: [], lifecycle: false }, version: 1, updatedAt: new Date() } } });
        invalidateAll();
        try {
            await (await sr()).updateServiceRequestItemStatus(rma.id, "A1001", w.firmId, w.emp.id, "gone_for_service", web.typedCenter("New Hands"));
        } finally {
            if (previous === undefined) delete process.env.ENTITLEMENTS_ENFORCEMENT;
            else process.env.ENTITLEMENTS_ENFORCEMENT = previous;
            invalidateAll();
        }
        expect(await centersSaved()).toHaveLength(1);
        const row = await lastRow(rma.id, "A1001");
        expect(row).toMatchObject({ status: "gone_for_service", details: { serviceCenterName: "New Hands" } });
        expect(row.details).not.toHaveProperty("serviceCenterId");
    });

    it("when it cannot be saved the status change still goes through", async () => {
        const rma = await rmaOf("A1001");
        const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
        // The database refuses every new service center.
        await w.db.command({ collMod: "service_contacts", validator: { name: CENTER.name }, validationLevel: "strict", validationAction: "error" });
        try {
            await setStatus(rma.id, "A1001", "gone_for_service", web.typedCenter("New Hands", { outboundCourierCharge: 45 }));
        } finally {
            await w.db.command({ collMod: "service_contacts", validator: {}, validationLevel: "off" });
        }
        expect(logged.mock.calls.map((call) => String(call[0])).join("\n")).toContain('Could not save the service center "New Hands"');
        expect(await centersSaved()).toHaveLength(1);
        expect((await rmaItem(w, rma.id, "A1001")).status).toBe("gone_for_service");
        expect((await lastRow(rma.id, "A1001")).details).not.toHaveProperty("serviceCenterId");
        expect(await bill(rma.id)).toEqual(owes(0, 45));
    });

    it("one saved without a phone works on a transport challan, notifies nobody, and cannot be given a login", async () => {
        const rma = await rmaOf("A1001", "A1002");
        // A service center user whose own phone is missing must not be taken for it.
        const stranger = (await w.db.collection("users").insertOne({ role: "service-center", name: "Stranger", phone: "", email: "s@x.test", status: "active" })).insertedId;
        await setStatus(rma.id, "A1001", "gone_for_service", web.typedCenter("New Hands"));
        const center = (await centersSaved())[1];
        const challan: any = await (await tc()).createTransportChallan({ serviceCenterId: center._id.toString(), serviceCenterName: center.name, items: [challanLine(rma, "A1002")] }, w.firmId, w.admin.id, "Admin");
        await (await tc()).updateTransportChallanStatus(challan._id.toString(), w.firmId, "sent", w.admin.id, COURIER);
        expect((await rmaItem(w, rma.id, "A1002")).status).toBe("gone_for_service");
        expect(await w.db.collection("notifications").countDocuments({ kind: "challan" })).toBe(0);
        expect(await (await import("@/lib/services/serviceCenter.service")).getIncomingChallans(stranger.toString())).toEqual([]);

        const { createServiceCenterAccount } = await import("@/lib/services/serviceCenterAccount.service");
        const login = (phone: string) => rejects(createServiceCenterAccount(w.admin as any, { serviceContactId: center._id.toString(), name: "New Hands", phone, password: "long-enough-1" }));
        for (const phone of ["9811111111", "---"]) expect(await login(phone)).toMatchObject({ status: 400, message: "This service center has no phone number saved, so it cannot have a login yet." });
        expect(await w.db.collection("users").countDocuments({ role: "service-center" })).toBe(1);

        // Typed again with its phone, the saved one gets it.
        const rma2 = await rmaOf("A1003");
        await setStatus(rma2.id, "A1003", "gone_for_service", web.typedCenter("New Hands", { serviceCenterPhone: "9811111111" }));
        expect((await centersSaved()).map((c) => [c.name, c.phone])).toEqual([[CENTER.name, CENTER.phone], ["New Hands", "9811111111"]]);
    });
});

const COURIER = { mode: "courier" as const, courierName: "DTDC", docketNumber: "D-100", totalCourierCharge: 0 };
const challanLine = (rma: { id: string; rmaCode: string }, serialNumber: string) => ({ serviceRequestId: rma.id, rmaCode: rma.rmaCode, customerName: "Rahul", serialNumber, productName: "Split AC", modelNo: "X1", problemDescription: "No power" });

describe("a payment recorded after the close", () => {
    const challanUrl = async (rmaId: string) => (await getRma(w, rmaId)).finalChallanUrl ?? null;
    const pay = async (rmaId: string, amount: number) => (await sr()).recordServiceRequestPayment(rmaId, w.firmId, w.emp.id, { amount, paymentMode: "upi" });

    it("draws the delivery challan again, which prints what was received; before a close there is none to draw", async () => {
        const rma = await rmaOf("A1001");
        await setStatus(rma.id, "A1001", "in_house_repair", web.inHouse());
        await pay(rma.id, 50);
        expect(await challanUrl(rma.id)).toBeNull();
        await setStatus(rma.id, "A1001", "closed", web.closed({ amountCollectedNow: undefined }));
        expect(await challanUrl(rma.id)).toBe("https://files.test/challan.pdf");

        const pdf = vi.spyOn(await import("@/lib/pdf-utils"), "generateDeliveryChallan");
        const result = await pay(rma.id, 1400);
        expect(result.breakdown).toMatchObject({ amountDue: 1450, amountCollected: 1450, balanceDue: 0 });
        expect(Object.keys(result).sort()).toEqual(["breakdown", "payment"]);
        expect(pdf).toHaveBeenCalledTimes(1);
        // The drawing is given the RMA with the new payment in it.
        expect((pdf.mock.calls[0][3] as any).payments.map((p: any) => p.amount)).toEqual([50, 1400]);
        expect(await challanUrl(rma.id)).toMatch(/challan\.pdf\?v=\d+$/);
    });

    it("says who took it in the request, in the list and after the request is deleted", async () => {
        const rma = await rmaOf("A1001");
        await pay(rma.id, 50);
        const s = await sr();
        await s.recordServiceRequestPayment(rma.id, w.firmId, w.admin.id, { amount: 70, paymentMode: "cash" });
        // Taken by someone who was removed since, and one stored without anybody.
        await w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rma.id) }, { $push: { payments: { $each: [
            { _id: new ObjectId(), amount: 5, paymentMode: "cash", collectedAt: new Date(), collectedByUserId: new ObjectId() },
            { _id: new ObjectId(), amount: 6, paymentMode: "cash", collectedAt: new Date() },
        ] } } } as any);
        const nameOf = async (id: string) => (await w.db.collection("users").findOne({ _id: new ObjectId(id) }))!.name;
        const expected = [[50, await nameOf(w.emp.id)], [70, await nameOf(w.admin.id)], [5, undefined], [6, undefined]];
        expect(expected[0][1]).toBeTruthy();
        const taken = (request: any) => request.payments.map((p: any) => [p.amount, p.collectedByName]);
        const one = await s.getServiceRequestById(rma.id, w.firmId);
        expect(taken(one)).toEqual(expected);
        expect(one.collectible.amountCollected).toBe(131);
        expect(taken((await s.getServiceRequestsByFirm(w.firmId)).find((r: any) => r.id === rma.id))).toEqual(expected);
        // The name is looked up, not stored.
        expect((await getRma(w, rma.id)).payments[0]).not.toHaveProperty("collectedByName");

        await s.deleteServiceRequest(rma.id, w.firmId, w.admin.id);
        const log = await w.db.collection("deletedServiceRequests").findOne({ rmaCode: rma.rmaCode });
        expect(taken(await s.getDeletedServiceRequestById(String(log!._id), w.firmId))).toEqual(expected);
    });

    it("leaves an older challan alone when no unit is final any more", async () => {
        const rma = await rmaOf("A1001", "A1002");
        await w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rma.id) }, { $set: { finalChallanUrl: "https://files.test/old.pdf" } });
        const pdf = vi.spyOn(await import("@/lib/pdf-utils"), "generateDeliveryChallan");
        await pay(rma.id, 100);
        expect(pdf).not.toHaveBeenCalled();
        expect(await challanUrl(rma.id)).toBe("https://files.test/old.pdf");
    });

    it("is kept when the challan cannot be drawn", async () => {
        const rma = await rmaOf("A1001");
        await setStatus(rma.id, "A1001", "in_house_repair", web.inHouse());
        await setStatus(rma.id, "A1001", "closed", web.closed({ amountCollectedNow: undefined }));
        vi.spyOn(await import("@/lib/pdf-utils"), "generateDeliveryChallan").mockRejectedValue(new Error("storage is down"));
        const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
        expect((await pay(rma.id, 1450)).breakdown.balanceDue).toBe(0);
        expect((await getRma(w, rma.id)).payments).toHaveLength(1);
        expect(logged).toHaveBeenCalled();
    });
});

describe("who pays on transport challan rows", () => {
    async function challanFor(rma: { id: string; rmaCode: string }, serials: string[]) {
        const created: any = await (await tc()).createTransportChallan({ serviceCenterId: centerId, serviceCenterName: CENTER.name, items: serials.map((serial) => challanLine(rma, serial)) }, w.firmId, w.admin.id, "Admin");
        return created._id.toString() as string;
    }
    const send = async (challanId: string, totalCourierCharge: number) => (await tc()).updateTransportChallanStatus(challanId, w.firmId, "sent", w.admin.id, { ...COURIER, totalCourierCharge });
    const receive = async (challanId: string, serials: string[], repairCost: string, totalCourierCharge: number, action: "repaired" | "returned_unrepaired" = "repaired") =>
        (await tc()).receiveTransportChallanItems(w.firmId, w.emp.id, serials.map((serialNumber) => ({ originChallanId: challanId, serialNumber, action, repairCost, newSerialNumber: "", remarks: "" })), { ...COURIER, docketNumber: "R-5", totalCourierCharge });

    it("the company for a unit in warranty, the customer out of warranty or with damage marked; the amount due follows", async () => {
        const rma = await rmaOf({ serial: "WARR", inWarranty: true }, { serial: "OUT" }, { serial: "WET", inWarranty: true, waterDamage: true }, { serial: "BENT", inWarranty: true, physicalDamage: true });
        const serials = ["WARR", "OUT", "WET", "BENT"];
        const challanId = await challanFor(rma, serials);
        await send(challanId, 400);
        const payers = async (status: string) => Promise.all(serials.map(async (serial) => (await lastRow(rma.id, serial, status)).details.chargeTo));
        expect(await payers("gone_for_service")).toEqual(["company", "customer", "customer", "customer"]);
        expect(await bill(rma.id)).toEqual(owes(0, 300, 100));

        await receive(challanId, serials, "200", 80);
        expect(await payers("back_from_service")).toEqual(["company", "customer", "customer", "customer"]);
        expect(await bill(rma.id)).toEqual(owes(600, 300 + 60, 100 + 20 + 200));
    });

    it("the company for a unit that is already final, whatever its warranty: the customer's amount does not move", async () => {
        const rma = await rmaOf("OUT");
        await setStatus(rma.id, "OUT", "same_day_replacement", { replacements: [{ oldSerial: "OUT", newSerial: "B2002" }], customerPayableCharge: 150, chargeTo: "customer" });
        expect(await bill(rma.id)).toEqual(owes(150));
        const challanId = await challanFor(rma, ["OUT"]);
        await send(challanId, 100);
        await receive(challanId, ["OUT"], "300", 50, "returned_unrepaired");
        const notes = (await rowsOf(rma.id, "OUT")).filter((u) => u.status === "informationUpdated" && u.details.chargeSource);
        expect(notes.map((u) => [u.details.chargeSource, u.details.chargeTo])).toEqual([["transport_challan_dispatch", "company"], ["transport_challan_receive", "company"]]);
        expect(await bill(rma.id)).toEqual(owes(150, 0, 450));
    });

    it("a later trip of a replaced unit leaves the customer's estimate, additional charge and courier on the bill", async () => {
        // Replaced in the app: no payer is named and the estimate is what the customer pays.
        const rma = await rmaOf({ serial: "OUT", serviceCharge: 500 });
        await w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rma.id) }, { $set: { overallServiceCharge: 40 } });
        await setStatus(rma.id, "OUT", "gone_for_service", web.gone({ outboundCourierCharge: 100 }));
        await setStatus(rma.id, "OUT", "same_day_replacement", app.replaced("OUT", "B2002"));
        expect(await bill(rma.id)).toEqual(owes(540, 100));
        const challanId = await challanFor(rma, ["OUT"]);
        await send(challanId, 50);
        expect(await bill(rma.id)).toEqual(owes(540, 100, 50));
        await receive(challanId, ["OUT"], "200", 50, "returned_unrepaired");
        expect(await bill(rma.id)).toEqual(owes(540, 100, 300));
    });

    it("amounts carried over from a return typed by hand keep that entry's payer and its repair lines", async () => {
        const rma = await rmaOf({ serial: "WARR", inWarranty: true }, { serial: "OUT" }, { serial: "OLD", inWarranty: true });
        const serials = ["WARR", "OUT", "OLD"];
        const challanId = await challanFor(rma, serials);
        await send(challanId, 0);
        // Written the way staff could before the challan held the unit.
        const byHand = async (serial: string, details: Details) => {
            const _id = new ObjectId();
            await w.db.collection("serviceRequests").updateOne(
                { _id: new ObjectId(rma.id) },
                { $set: { "servicedProducts.$[].items.$[unit].status": "back_from_service" }, $push: { statusUpdates: { _id, status: "back_from_service", updatedAt: new Date(), updatedByUserId: new ObjectId(w.emp.id), details: { item: serial, from: "gone_for_service", to: "back_from_service", ...details } } } as any },
                { arrayFilters: [{ "unit.serialNumber": serial }] }
            );
            return _id.toString();
        };
        const warr = await byHand("WARR", web.back({ chargeTo: "customer", chargeToReason: "Burnt by surge" }));
        const out = await byHand("OUT", web.back({ chargeTo: "company" }));
        const old = await byHand("OLD", { serviceChargeOnReturn: 300 });
        const before = await bill(rma.id);
        expect(before).toEqual(owes(1250 + 300, 80, 1330));

        await receive(challanId, serials, "0", 0);
        const rows = await Promise.all(serials.map((serial) => lastRow(rma.id, serial, "back_from_service")));
        expect(rows.map((u) => [u.details.chargeSource, u.details.carriedFromUpdateId, u.details.chargeTo, u.details.serviceChargeOnReturn])).toEqual([
            ["transport_challan_receive", warr, "customer", 1250],
            ["transport_challan_receive", out, "company", 1250],
            // No payer on the old entry: it was billed to the customer, and stays so.
            ["transport_challan_receive", old, "customer", 300],
        ]);
        expect(rows.map((u) => u.details.partsAndServices)).toEqual([PARTS, PARTS, undefined]);
        expect(await bill(rma.id)).toEqual(before);
    });
});

describe("the damage ticks at intake and in Edit RMA", () => {
    const putRma = async (rmaId: string, body: Details) => {
        const { PUT } = await import("@/app/api/employee/service-requests/[id]/route");
        expect((await http(PUT, "PUT", { id: rmaId }, body)).status).toBe(200);
    };

    it("are saved at intake; a form without them leaves them off", async () => {
        const rma = await rmaOf({ serial: "A1001", waterDamage: true }, { serial: "A1002", physicalDamage: "true" }, "A1003");
        expect(await damageOf(rma.id, "A1001")).toEqual({ waterDamage: true, physicalDamage: false });
        expect(await damageOf(rma.id, "A1002")).toEqual({ waterDamage: false, physicalDamage: true });
        expect(await damageOf(rma.id, "A1003")).toEqual({ waterDamage: false, physicalDamage: false });
    });

    it("survive an Edit RMA that does not send them (the app), also when it corrects the serial, and are changed by one that does", async () => {
        const rma = await rmaOf({ serial: "A1001", waterDamage: true }, { serial: "A1002", physicalDamage: true });
        const fromApp = unitsBody([{ serial: "A1001-B" }, { serial: "A1002" }]);
        Object.assign(fromApp.servicedProducts[0].items[0], { previousSerialNumber: "A1001", problemDescription: "No cooling at all" });
        fromApp.servicedProducts[0].items[1].previousSerialNumber = "A1002";
        await putRma(rma.id, fromApp);
        expect(await rmaItem(w, rma.id, "A1001-B")).toMatchObject({ problemDescription: "No cooling at all", waterDamage: true, physicalDamage: false });
        expect(await damageOf(rma.id, "A1002")).toEqual({ waterDamage: false, physicalDamage: true });

        await putRma(rma.id, unitsBody([{ serial: "A1001-B", waterDamage: false, physicalDamage: true }, { serial: "A1002", waterDamage: false, physicalDamage: false }]));
        expect(await damageOf(rma.id, "A1001-B")).toEqual({ waterDamage: false, physicalDamage: true });
        expect(await damageOf(rma.id, "A1002")).toEqual({ waterDamage: false, physicalDamage: false });
    });
});

describe("editing an entry from the mobile app", () => {
    it("keeps the lines, the payer and the other new keys of an in-house repair, and the bill", async () => {
        const rma = await rmaOf("A1001");
        await setStatus(rma.id, "A1001", "in_house_repair", web.inHouse({ chargeToReason: "Agreed on phone", waterDamage: true, physicalDamage: false }));
        const row = await lastRow(rma.id, "A1001");
        const fromApp = appEdit(row);
        // The app really drops the list and the note, and sends the amount as text.
        expect(fromApp).not.toHaveProperty("partsAndServices");
        expect(fromApp).not.toHaveProperty("notes");
        expect(fromApp).toMatchObject({ repairCharge: "1250", waterDamage: "true", physicalDamage: "false" });
        await saveEntry(rma.id, row._id, fromApp);
        const edited = (await lastRow(rma.id, "A1001")).details;
        expect(edited).toMatchObject({ partsAndServices: PARTS, repairCharge: 1250, chargeTo: "customer", chargeToReason: "Agreed on phone", notes: "Ran it for an hour", engineerName: "Ravi" });
        expect(await bill(rma.id)).toEqual(owes(1250));
        expect(await damageOf(rma.id, "A1001")).toEqual({ waterDamage: true, physicalDamage: false });
    });

    it("keeps the lines, the payer and the other new keys of a return from the service center, and the bill", async () => {
        const rma = await rmaOf({ serial: "A1001", inWarranty: true });
        await setStatus(rma.id, "A1001", "gone_for_service", web.gone({ chargeTo: "company" }));
        await setStatus(rma.id, "A1001", "back_from_service", web.back({ receiveMode: "hand_carry", personName: "Suresh", chargeTo: "company", informCustomer: false }));
        const row = await lastRow(rma.id, "A1001");
        await saveEntry(rma.id, row._id, appEdit(row, { inboundCourierCharge: "90" }));
        expect((await lastRow(rma.id, "A1001")).details).toMatchObject({ partsAndServices: PARTS, serviceChargeOnReturn: 1250, repairCost: 1250, chargeTo: "company", receiveMode: "hand_carry", personName: "Suresh", billDetails: "INV-7", finalEstimate: "Board is old", inboundCourierCharge: "90" });
        expect(await bill(rma.id)).toEqual(owes(0, 0, 60 + 90 + 1250));
    });

    it("an amount typed there is what is billed: the kept lines become one line with that amount and do not override it", async () => {
        const rma = await rmaOf("A1001", "A1002");
        await setStatus(rma.id, "A1001", "gone_for_service", web.gone({ outboundCourierCharge: 0 }));
        await setStatus(rma.id, "A1001", "back_from_service", web.back({ inboundCourierCharge: 0, courierCharge: 0 }));
        await setStatus(rma.id, "A1002", "in_house_repair", web.inHouse());
        let back = await lastRow(rma.id, "A1001");
        const repair = await lastRow(rma.id, "A1002");

        await saveEntry(rma.id, back._id, appEdit(back, { serviceChargeOnReturn: "500" }));
        await saveEntry(rma.id, repair._id, appEdit(repair, { repairCharge: "99.50" }));
        back = await lastRow(rma.id, "A1001");
        expect(back.details).toMatchObject({ serviceChargeOnReturn: 500, repairCost: 500, partsAndServices: [{ name: "Fan motor, Gas refill", cost: 500 }] });
        expect((await lastRow(rma.id, "A1002")).details).toMatchObject({ repairCharge: 99.5, partsAndServices: [{ name: "Fan motor, Gas refill", cost: 99.5 }] });
        expect(await bill(rma.id)).toEqual(owes(599.5));

        // The next save on the web sends the lines it was given: the typed amount stays.
        await saveEntry(rma.id, back._id, JSON.parse(JSON.stringify({ ...back.details, billDetails: "INV-8" })));
        expect(await bill(rma.id)).toEqual(owes(599.5));

        // The older copy of the amount is a field in the app as well: the one that was changed counts.
        back = await lastRow(rma.id, "A1001");
        await saveEntry(rma.id, back._id, appEdit(back, { repairCost: "640" }));
        expect((await lastRow(rma.id, "A1001")).details).toMatchObject({ serviceChargeOnReturn: 640, repairCost: 640 });
        // Cleared there, nothing is charged.
        back = await lastRow(rma.id, "A1001");
        await saveEntry(rma.id, back._id, appEdit(back, { serviceChargeOnReturn: "" }));
        expect(await bill(rma.id)).toEqual(owes(99.5));
    });

    it("keeps what was added at close, also when the close was stored as a replacement", async () => {
        const rma = await rmaOf("A1001", "A1002");
        await setStatus(rma.id, "A1001", "in_house_repair", web.inHouse({ partsAndServices: [], repairCharge: 0 }));
        await setStatus(rma.id, "A1001", "closed", web.closed());
        await setStatus(rma.id, "A1002", "in_house_repair", web.inHouse({ partsAndServices: [], repairCharge: 0 }));
        await setStatus(rma.id, "A1002", "closed", web.closed({ resolution: "replaced", replacements: [{ oldSerial: "A1002", newSerial: "B2002" }], customerPayableCharge: 150 }));
        const before = await bill(rma.id);
        expect(before).toEqual(owes(200 + 200 + 150));
        for (const [serial, status] of [["A1001", "closed"], ["A1002", "same_day_replacement"]]) {
            const row = await lastRow(rma.id, serial);
            expect(row.status).toBe(status);
            await saveEntry(rma.id, row._id, appEdit(row));
            expect((await lastRow(rma.id, serial)).details).toMatchObject({ chargeTo: "customer", handoverMode: "person", receivedByName: "Anita", receivedByPhone: "9811111111" });
            expect(await bill(rma.id)).toEqual(before);
        }
    });

    it("an entry the app itself wrote is edited as before: what is typed is billed, with no lines and no payer added", async () => {
        const rma = await rmaOf("A1001");
        await setStatus(rma.id, "A1001", "gone_for_service", app.gone(100));
        await setStatus(rma.id, "A1001", "back_from_service", app.back(70, 300));
        const row = await lastRow(rma.id, "A1001");
        await saveEntry(rma.id, row._id, appEdit(row, { serviceChargeOnReturn: "350" }));
        const edited = (await lastRow(rma.id, "A1001")).details;
        expect(edited.serviceChargeOnReturn).toBe("350");
        for (const key of ["partsAndServices", "chargeTo", "repairCost"]) expect(edited).not.toHaveProperty(key);
        expect(await bill(rma.id)).toEqual(owes(350, 170));
    });
});

describe("editing an entry from the web", () => {
    it("the billed amount follows the lines that are sent", async () => {
        const rma = await rmaOf("A1001", "A1002");
        await setStatus(rma.id, "A1001", "in_house_repair", web.inHouse({ partsAndServices: [], repairCharge: 0 }));
        expect(await bill(rma.id)).toEqual(owes(0));
        // The parts are known when the repair ends.
        let row = await lastRow(rma.id, "A1001");
        await saveEntry(rma.id, row._id, { ...row.details, partsAndServices: [{ name: "Fan", cost: "450" }, { name: "Labour", cost: 150 }] });
        expect((await lastRow(rma.id, "A1001")).details.repairCharge).toBe(600);
        await setStatus(rma.id, "A1002", "gone_for_service", web.gone({ outboundCourierCharge: 0 }));
        await setStatus(rma.id, "A1002", "back_from_service", web.back({ inboundCourierCharge: 0, courierCharge: 0 }));
        row = await lastRow(rma.id, "A1002");
        await saveEntry(rma.id, row._id, { ...row.details, partsAndServices: [PARTS[1]], chargeTo: "company", chargeToReason: "Our mistake" });
        expect((await lastRow(rma.id, "A1002")).details).toMatchObject({ serviceChargeOnReturn: 800, repairCost: 800, chargeTo: "company" });
        expect(await bill(rma.id)).toEqual(owes(600, 0, 800));
    });

    it.each([
        ["with the amount at zero", { serviceChargeOnReturn: 0, repairCost: 0 }, { repairCharge: 0 }, 0],
        ["with the old amount still beside it", {}, {}, 0],
        ["with the amount left out", { serviceChargeOnReturn: undefined, repairCost: undefined }, { repairCharge: undefined }, 0],
        ["with another amount typed", { serviceChargeOnReturn: 90 }, { repairCharge: 90 }, 90],
    ])("an empty list clears the lines and their charge, %s", async (_name, onBack, onRepair, left) => {
        const rma = await rmaOf("A1001", "A1002");
        await setStatus(rma.id, "A1001", "gone_for_service", web.gone({ outboundCourierCharge: 0 }));
        await setStatus(rma.id, "A1001", "back_from_service", web.back({ inboundCourierCharge: 0, courierCharge: 0 }));
        await setStatus(rma.id, "A1002", "in_house_repair", web.inHouse());
        for (const [serial, amounts] of [["A1001", onBack], ["A1002", onRepair]] as const) {
            const row = await lastRow(rma.id, serial);
            await saveEntry(rma.id, row._id, { ...row.details, partsAndServices: [], ...amounts });
            expect((await lastRow(rma.id, serial)).details.partsAndServices).toEqual([]);
        }
        expect(await bill(rma.id)).toEqual(owes(left * 2));
    });

    it("a key sent empty is cleared; only a key that is left out is kept", async () => {
        const rma = await rmaOf("A1001");
        await setStatus(rma.id, "A1001", "in_house_repair", web.inHouse({ chargeToReason: "Agreed on phone" }));
        const row = await lastRow(rma.id, "A1001");
        await saveEntry(rma.id, row._id, { engineerName: "Ravi", notes: "", chargeToReason: "" });
        expect((await lastRow(rma.id, "A1001")).details).toEqual({ engineerName: "Ravi", notes: "", chargeToReason: "", chargeTo: "customer", partsAndServices: PARTS, repairCharge: 1250, ...SERVER_KEYS("A1001", "in_for_service", "in_house_repair") });
    });

    it("bad values are refused with 400 and nothing is changed; amounts as text are fine", async () => {
        const rma = await rmaOf("A1001");
        await setStatus(rma.id, "A1001", "gone_for_service", web.gone());
        await setStatus(rma.id, "A1001", "back_from_service", web.back());
        const row = await lastRow(rma.id, "A1001");
        const before = await getRma(w, rma.id);
        const { partsAndServices: _lines, ...withoutLines } = row.details;
        const cases: Array<[Details, string]> = [
            [{ ...row.details, chargeTo: "dealer" }, "Choose who pays: the customer or the company."],
            [{ ...row.details, receiveMode: "pigeon" }, "Choose how the unit came back: by courier or hand carry."],
            [{ ...row.details, dispatchMode: 1 }, "Choose how the unit is sent: by courier or hand carry."],
            [{ ...row.details, handoverMode: "dog" }, "Choose who takes the product: a person or a courier."],
            [{ ...row.details, receiveMode: "hand_carry" }, "Enter the name of the person carrying the unit."],
            [{ ...row.details, inboundCourierCharge: -1 }, "Return courier charge must be a number that is zero or more."],
            [{ ...row.details, partsAndServices: [{ name: "Fan", cost: -450 }] }, "Each part or service cost must be a number that is zero or more."],
            [{ ...row.details, partsAndServices: "Fan" }, "Parts and service charges must be a list."],
            // Also where the lines are kept and only the amount is sent (the app).
            [{ ...withoutLines, serviceChargeOnReturn: "-500" }, "Service charge must be a number that is zero or more."],
            [{ ...withoutLines, serviceChargeOnReturn: "five hundred" }, "Service charge must be a number that is zero or more."],
        ];
        for (const [details, error] of cases) expect(await putEntry(rma.id, row._id, details)).toMatchObject({ status: 400, body: { error } });
        expect(await getRma(w, rma.id)).toEqual(before);

        await saveEntry(rma.id, row._id, { ...row.details, inboundCourierCharge: "95.50", courierCharge: "95.50", serviceChargeOnReturn: "1250" });
        expect(await bill(rma.id)).toEqual(owes(1250, 60 + 95.5));
    });
});

describe("the amount in the customer's WhatsApp", () => {
    beforeEach(async () => {
        await w.db.collection("firms").updateOne({ _id: w.firmOid }, { $set: { enableWhatsApp: true } });
    });
    const line = (message: any) => {
        const template = message.messages[0].template;
        expect(template.name).toBe("service_request_item_update");
        return template.components.find((c: any) => c.type === "body").parameters[2].text as string;
    };
    const resend = async (rmaId: string, targetStatus?: string) => {
        sent.length = 0;
        await (await sr()).resendWhatsAppNotification(rmaId, w.firmId, w.emp.id, targetStatus);
        expect(sent).toHaveLength(1);
        return line(sent[0]);
    };
    async function out(...serials: string[]) {
        const rma = await rmaOf(...serials);
        for (const serial of serials) await setStatus(rma.id, serial, "gone_for_service", web.gone({ outboundCourierCharge: 25 }));
        sent.length = 0;
        return rma;
    }

    it.each([
        ["asked for, the customer pays", { informCustomer: true }, ", charges Rs. 1330"],
        ["as text, and an amount with paise", { informCustomer: "true", inboundCourierCharge: 80.5, courierCharge: 80.5 }, ", charges Rs. 1330.50"],
        ["an entry that names no payer is the customer's", { informCustomer: true, chargeTo: undefined }, ", charges Rs. 1330"],
        ["not asked for", {}, ""],
        ["switched off", { informCustomer: false }, ""],
        ["the company pays", { informCustomer: true, chargeTo: "company" }, ""],
        ["nothing to pay", { informCustomer: true, partsAndServices: [], serviceChargeOnReturn: 0, repairCost: 0, inboundCourierCharge: 0, courierCharge: 0 }, ""],
    ])("%s", async (_name, details, charges) => {
        const rma = await out("A1001");
        await setStatus(rma.id, "A1001", "back_from_service", web.back(details));
        expect(sent).toHaveLength(1);
        const first = line(sent[0]);
        expect(first).toBe(`- Split AC (A1001): Back From Service${charges}`);
        expect(await resend(rma.id)).toBe(first);
        expect(await resend(rma.id, "back_from_service")).toBe(first);
    });

    it("each unit of a batch has its own amount, on one line, and the resend is the same", async () => {
        const rma = await out("A1001", "A1002");
        expect((await putBatch(rma.id, { updates: [
            { serialNumber: "A1001", newStatus: "back_from_service", details: web.back({ informCustomer: true }) },
            { serialNumber: "A1002", newStatus: "back_from_service", details: web.back({ informCustomer: true, chargeTo: "company" }) },
        ] })).status).toBe(200);
        const first = line(sent[0]);
        expect(first).toBe("- Split AC (A1001): Back From Service, charges Rs. 1330, - Split AC (A1002): Back From Service");
        expect((await resend(rma.id)).split(", - ").map((part) => part.replace(/^- /, "")).sort()).toEqual(first.split(", - ").map((part) => part.replace(/^- /, "")).sort());
    });

    it("saved together with a closed unit, the charges asked for are still told; a unit without them is not", async () => {
        const rma = await out("A1001", "A1002", "A1003");
        await setStatus(rma.id, "A1002", "back_from_service", web.back());
        sent.length = 0;
        await plantOtp(rma.id, ["A1002"]);
        expect((await putBatch(rma.id, { otp: OTP, updates: [
            { serialNumber: "A1001", newStatus: "back_from_service", details: web.back({ informCustomer: true }) },
            { serialNumber: "A1002", newStatus: "closed", details: web.closed() },
            { serialNumber: "A1003", newStatus: "back_from_service", details: web.back() },
        ] })).status).toBe(200);
        const updates = sent.filter((message) => message.messages[0].template.name === "service_request_item_update");
        expect(updates).toHaveLength(1);
        expect(line(updates[0])).toBe("- Split AC (A1001): Back From Service, charges Rs. 1330");

        // The resend says the same, and "Back from Service" is not answered with the delivery challan.
        const resent = async (targetStatus?: string) => {
            sent.length = 0;
            await (await sr()).resendWhatsAppNotification(rma.id, w.firmId, w.emp.id, targetStatus);
            return sent.map((message) => message.messages[0].template.name);
        };
        expect(await resent("closed")).toEqual(["delivery"]);
        expect(await resent("back_from_service")).toEqual(["service_request_item_update"]);
        expect(line(sent[0])).toContain("(A1001): Back From Service, charges Rs. 1330");
        const row = await lastRow(rma.id, "A1001");
        await saveEntry(rma.id, row._id, { ...row.details, partsAndServices: [{ name: "Board", cost: 600 }], serviceChargeOnReturn: 600, repairCost: 600 });
        await resent("back_from_service");
        expect(line(sent[0])).toContain("(A1001): Back From Service, charges Rs. 680");
    });

    it("after an edit the latest update still names every unit that was saved together, with the new amount", async () => {
        const rma = await out("A1001", "A1002");
        expect((await putBatch(rma.id, { updates: ["A1001", "A1002"].map((serialNumber) => ({ serialNumber, newStatus: "back_from_service", details: web.back({ informCustomer: true }) })) })).status).toBe(200);
        const row = await lastRow(rma.id, "A1002");
        await saveEntry(rma.id, row._id, { ...row.details, partsAndServices: [{ name: "Board", cost: 600 }], serviceChargeOnReturn: 600, repairCost: 600 });
        const text = await resend(rma.id);
        expect(text).toContain("(A1001): Back From Service, charges Rs. 1330");
        expect(text).toContain("(A1002): Back From Service, charges Rs. 680");
    });

    it("the latest update of a mixed save is told again with both messages", async () => {
        const rma = await out("A1001", "A1002");
        await setStatus(rma.id, "A1002", "back_from_service", web.back());
        await plantOtp(rma.id, ["A1002"]);
        expect((await putBatch(rma.id, { otp: OTP, updates: [
            { serialNumber: "A1001", newStatus: "back_from_service", details: web.back({ informCustomer: true }) },
            { serialNumber: "A1002", newStatus: "closed", details: web.closed() },
        ] })).status).toBe(200);
        sent.length = 0;
        // The time the RMA carries when nothing was saved after it.
        const row = await lastRow(rma.id, "A1001");
        await w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rma.id) }, { $set: { updatedAt: row.updatedAt } });
        await (await sr()).resendWhatsAppNotification(rma.id, w.firmId, w.emp.id);
        expect(sent.map((message) => message.messages[0].template.name)).toEqual(["delivery", "service_request_item_update"]);
        expect(line(sent[1])).toBe("- Split AC (A1001): Back From Service, charges Rs. 1330");
    });

    it("only a return from the service center says an amount; an edit is in the next resend", async () => {
        const rma = await rmaOf("A1001");
        sent.length = 0;
        await setStatus(rma.id, "A1001", "in_house_repair", web.inHouse({ informCustomer: true }));
        expect(line(sent[0])).toBe("- Split AC (A1001): In House Repair");
        await setStatus(rma.id, "A1001", "gone_for_service", web.gone());
        await setStatus(rma.id, "A1001", "back_from_service", web.back({ informCustomer: true }));
        const row = await lastRow(rma.id, "A1001");
        // The app's edit sends the tick back as text.
        await saveEntry(rma.id, row._id, appEdit(row, { serviceChargeOnReturn: "500" }));
        expect(await resend(rma.id, "back_from_service")).toBe("- Split AC (A1001): Back From Service, charges Rs. 580");
    });
});
