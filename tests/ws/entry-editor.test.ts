// The entry editor of the web against the real server: what it sends is saved by editStatusUpdateDetails through the
// route, the bill stays what it was or becomes what was typed, and the unit is marked when damage is found.
import { SignJWT } from "jose";
import { ObjectId } from "mongodb";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { buildEntryDetails, openEntry, type EntryForm } from "@/components/modals/status-entry-edit";
import { computeCharges } from "@/lib/utils/service-charges";
import { getRma, resetAll, rmaBody, rmaItem, seedFirm, type World } from "./helpers";

type Details = Record<string, any>;
let w: World;

beforeEach(async () => {
    await resetAll();
    w = await seedFirm("Firm A", "off");
});

async function http(handler: any, method: string, params: Record<string, string>, body?: unknown) {
    const token = await new SignJWT({ id: w.emp.id, role: w.emp.role, firmId: w.emp.firmId }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode(process.env.JWT_SECRET_KEY!));
    const response: Response = await handler(
        new NextRequest("http://localhost/x", { method, headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }),
        { params: Promise.resolve(params) }
    );
    return { status: response.status, body: await response.json() };
}
async function loaded(id: string) {
    const { GET } = await import("@/app/api/employee/service-requests/[id]/route");
    const response = await http(GET, "GET", { id });
    expect(response.status).toBe(200);
    return response.body;
}
/** An RMA with one unit in warranty and the given history, written straight into the database as older clients left it. */
async function rmaWith(rows: Array<[string, Details]>, unit: Details = {}) {
    const body: any = rmaBody(w, [{ serial: "SN-1001", date: "2026-02-05" }]);
    Object.assign(body.servicedProducts[0].items[0], { inWarranty: true, ...unit });
    const { createServiceRequest } = await import("@/lib/services/serviceRequest.service");
    const created = await createServiceRequest(body, w.firmId, w.emp.id);
    const id = created._id.toString();
    const userId = new ObjectId(w.emp.id);
    const entries = rows.map(([status, details], minute) => ({ _id: new ObjectId(), status, updatedAt: new Date(Date.now() + (minute + 1) * 60_000), updatedByUserId: userId, details: { item: "SN-1001", ...details } }));
    await w.db.collection("serviceRequests").updateOne({ _id: created._id }, { $push: { statusUpdates: { $each: entries } } as any, $set: { "servicedProducts.0.items.0.status": rows.at(-1)![0] } });
    return { id, entryIds: entries.map((entry) => entry._id.toString()) };
}
/** Opens the entry as the editor does (on the RMA as loaded), changes the form, and sends it. */
async function editEntry(id: string, entryId: string, change: (form: EntryForm) => Partial<EntryForm> = () => ({})) {
    const service = await loaded(id);
    const opened = openEntry(service, service.statusUpdates.find((update: any) => update.id === entryId), []);
    const result = buildEntryDetails(opened, { ...opened.opening, ...change(opened.opening) }, []);
    if (!result.ok) throw new Error(result.error);
    const { PUT } = await import("@/app/api/employee/service-requests/[id]/status/[statusUpdateId]/route");
    return http(PUT, "PUT", { id, statusUpdateId: entryId }, { details: result.details });
}
const storedDetails = async (id: string, entryId: string) => ((await getRma(w, id)).statusUpdates as any[]).find((update) => update._id.toString() === entryId).details as Details;
const bill = async (id: string) => {
    const { amountDue, companyBorne, lines } = computeCharges(await getRma(w, id));
    return { amountDue, companyBorne, lines: lines.map(({ kind, amount, payer, detail }) => [kind, amount, payer, detail]) };
};

const APP_CENTER = { serviceCenterSource: "manual", serviceCenterName: "Ravi", serviceCenterPhone: "", serviceCenterAddress: "", address: "", engineerName: "Ravi" };
const HISTORY: Array<[string, Details]> = [
    ["in_house_repair", { from: "in_for_service", to: "in_house_repair", requestedStatus: "in_house_repair", notes: "Checked", remarks: "Checked", ...APP_CENTER, docketNumber: "", trackingNumber: "", courierName: "" }],
    ["in_house_repair", { from: "in_for_service", to: "in_house_repair", requestedStatus: "in_house_repair", engineerName: "Amit", partsAndServices: [{ name: "Fan", cost: 450 }], repairCharge: 450, chargeTo: "customer", chargeToReason: "Agreed", physicalDamage: false, notes: "x" }],
    ["gone_for_service", { from: "in_for_service", to: "gone_for_service", requestedStatus: "gone_for_service", note: "Dispatched", challanNumber: "TC-9", serviceCenterSource: "registered", serviceCenterId: "665f00000000000000000009", serviceCenterName: "Zoel", dispatchMode: "hand_carry", personName: "Amit", courierName: "", docketNumber: "", trackingNumber: "", outboundCourierCharge: 33.34, batchTotalCourierCharge: 100, batchItemCount: 3, chargeSource: "transport_challan_dispatch", chargeTo: "company" }],
    ["back_from_service", { inboundDocketNumber: "R1", docketNumber: "R1", courierName: "DTDC", inboundCourierCharge: "60", courierCharge: "60", serviceChargeOnReturn: "700", serviceCenterRemarks: "Board repaired" }],
    ["closed", { notes: "Given", remarks: "Given", handoverNotes: "Given", resolution: "repaired", repairCost: 500, totalAmount: 500, paymentMode: "cash", paymentReference: "" }],
];

describe("the entry editor against the server", () => {
    it("every entry of an older RMA is opened and saved unchanged: the bill does not move and the server's marks stay", async () => {
        const { id, entryIds } = await rmaWith(HISTORY, { serviceCharge: 250 });
        const before = await bill(id);
        const stored = await Promise.all(entryIds.map((entryId) => storedDetails(id, entryId)));
        for (const entryId of entryIds) expect(await editEntry(id, entryId)).toMatchObject({ status: 200 });
        expect(await bill(id)).toEqual(before);
        for (const [index, entryId] of entryIds.entries()) {
            const now = await storedDetails(id, entryId);
            for (const [key, value] of Object.entries(stored[index])) {
                if (value === "") continue;
                expect(typeof now[key] === "number" ? [key, now[key]] : [key, now[key]]).toEqual([key, typeof now[key] === "number" ? Number(value) : value]);
            }
        }
    });

    it("Update repair: parts and water damage found at the end of the repair are billed to the customer and mark the unit", async () => {
        const { id, entryIds } = await rmaWith([["in_house_repair", { requestedStatus: "in_house_repair", engineerName: "Amit", partsAndServices: [], repairCharge: 0, chargeTo: "company" }]]);
        const change = (form: EntryForm) => ({ lines: [{ name: "Fan motor", cost: "450" }, { name: "Gas", cost: "800.50" }], damage: { ...form.damage, waterDamage: true } });
        expect(await editEntry(id, entryIds[0], change)).toMatchObject({ status: 200 });
        expect(await storedDetails(id, entryIds[0])).toMatchObject({ repairCharge: 1250.5, chargeTo: "customer", waterDamage: true });
        expect((await rmaItem(w, id, "SN-1001")).waterDamage).toBe(true);
        expect(await bill(id)).toEqual({ amountDue: 1250.5, companyBorne: 0, lines: [["in_house_repair", 1250.5, "customer", "Fan motor, Gas"]] });

        // Cleared again in the next edit: nothing the server keeps brings the amount back.
        expect(await editEntry(id, entryIds[0], () => ({ lines: [] }))).toMatchObject({ status: 200 });
        expect((await bill(id)).amountDue).toBe(0);
    });

    it("the company's close is given back to the customer: the payer is gone from the row and the estimate is billed", async () => {
        const { id, entryIds } = await rmaWith([["closed", { requestedStatus: "closed", resolution: "repaired", partsAndServices: [], totalAmount: 0, chargeTo: "company", handoverMode: "person", receivedByName: "Rahul" }]], { serviceCharge: 500 });
        expect((await bill(id)).amountDue).toBe(0);
        expect(await editEntry(id, entryIds[0], () => ({ payer: "customer", payerReason: "Agreed" }))).toMatchObject({ status: 200 });
        expect((await bill(id)).amountDue).toBe(500);
        expect(await storedDetails(id, entryIds[0])).toMatchObject({ chargeTo: "", chargeToReason: "Agreed", receivedByName: "Rahul" });
    });

    it("an entry that was undone meanwhile is refused with a message the editor can show", async () => {
        const { id, entryIds } = await rmaWith([["in_house_repair", { engineerName: "Amit" }]]);
        const service = await loaded(id);
        await w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(id), "statusUpdates._id": new ObjectId(entryIds[0]) }, { $set: { "statusUpdates.$.details.reversed": true } });
        const { PUT } = await import("@/app/api/employee/service-requests/[id]/status/[statusUpdateId]/route");
        const opened = openEntry(service, service.statusUpdates.find((update: any) => update.id === entryIds[0]), []);
        const result = buildEntryDetails(opened, opened.opening, []);
        expect(result.ok && await http(PUT, "PUT", { id, statusUpdateId: entryIds[0] }, { details: result.details })).toEqual({ status: 409, body: expect.objectContaining({ error: "This entry was undone and can no longer be edited." }) });
    });
});
