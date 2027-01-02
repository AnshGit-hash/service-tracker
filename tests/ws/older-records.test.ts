// Older records found in the live data before this release (2 January 2027), rebuilt here: a unit stored without a
// status, and a challan line whose serial has a stray space that its trip was stored without.
import { SignJWT } from "jose";
import { ObjectId } from "mongodb";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { allocateEvenly, getCollectibleBreakdown } from "@/lib/utils/service-charges";
import { challanLockMessage } from "@/lib/utils/service-status-rules";
import { connectToDatabase } from "@/lib/mongodb";
import { createRma, editRma, getRma, rejects, replaceSameDay, resetAll, rmaBody, rmaItem, seedFirm, type World } from "./helpers";

type Rma = { id: string; rmaCode: string };
type Logistics = { mode: "courier" | "hand_carry"; courierName?: string; docketNumber?: string; personName?: string; totalCourierCharge?: number };

let w: World;
let center: ObjectId;
const OTP = "123456";
const COURIER: Logistics = { mode: "courier", courierName: "DTDC", docketNumber: "D-100", totalCourierCharge: 0 };

const tc = () => import("@/lib/services/transportChallan.service");
const sr = () => import("@/lib/services/serviceRequest.service");

beforeEach(async () => {
    await resetAll();
    w = await seedFirm("Firm A", "off");
    center = new ObjectId();
    await w.db.collection("service_contacts").insertOne({ _id: center, firmId: w.firmOid, name: "Zoel India", phone: "9598640640", address: "Shivpur", createdAt: new Date() });
});

/** The units' fields as the intake form posts them; out of warranty unless a test says otherwise. */
const unitsBody = (serials: string[], inWarranty = false) => {
    const body = rmaBody(w, serials.map((serial) => ({ serial, date: "2026-02-05" })));
    for (const product of body.servicedProducts) for (const item of product.items) item.inWarranty = inWarranty;
    return body;
};
/**
 * An RMA whose units are out of warranty: what a transport challan posts for a live unit is then billed to the
 * customer. (For a unit under warranty with no damage marked the company bears it: tests/ws/status-forms.test.ts.)
 */
async function rmaOf(serials: string[]) {
    const created = await (await sr()).createServiceRequest(unitsBody(serials), w.firmId, w.emp.id);
    return { id: created._id.toString(), rmaCode: created.rmaCode, items: created.servicedProducts.flatMap((p) => p.items) };
}
const line = (rma: Rma, serialNumber: string, status?: string) => ({ serviceRequestId: rma.id, rmaCode: rma.rmaCode, customerName: "Rahul", serialNumber, productName: "Split AC", modelNo: "X1", problemDescription: "No power", ...(status ? { status } : {}) });

async function makeChallan(lines: Array<Record<string, unknown>>) {
    const created: any = await (await tc()).createTransportChallan({ serviceCenterId: center.toString(), serviceCenterName: "Zoel India", items: lines }, w.firmId, w.admin.id, "Admin");
    return { id: created._id.toString() as string, number: created.challanNumber as string };
}
const send = async (challanId: string, logistics: Logistics = COURIER) => (await tc()).updateTransportChallanStatus(challanId, w.firmId, "sent", w.admin.id, logistics);
const receive = async (challanId: string, serials: string[], opts: { action?: "repaired" | "replaced" | "returned_unrepaired"; repairCost?: string; logistics?: Logistics } = {}) =>
    (await tc()).receiveTransportChallanItems(
        w.firmId, w.emp.id,
        serials.map((serialNumber) => ({ originChallanId: challanId, serialNumber, action: opts.action ?? "repaired", repairCost: opts.repairCost ?? "0", newSerialNumber: "", remarks: "" })),
        opts.logistics ?? COURIER
    );
const editLines = async (challanId: string, lines: Array<Record<string, unknown>>) => (await tc()).updateTransportChallan(challanId, w.firmId, { items: lines }, w.admin.id);
const challanDoc = (challanId: string) => w.db.collection("transportChallans").findOne({ _id: new ObjectId(challanId) }) as Promise<any>;

async function plantOtp(rmaId: string, serials: string[]) {
    await w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rmaId) }, { $set: { pendingOtp: { code: OTP, expiry: new Date(Date.now() + 600_000), generatedAt: new Date(), attempts: 0, resendCount: 1, serialNumbers: serials } } });
}
/** A status picked in the service request form by staff. */
const move = async (rmaId: string, serial: string, status: string, details: Record<string, unknown> = {}, otp?: string) =>
    (await sr()).updateServiceRequestItemStatus(rmaId, serial, w.firmId, w.emp.id, status as any, details, otp, false);
/** A final status: the customer's OTP is planted first, then used. */
async function finish(rmaId: string, serial: string, status: string, details: Record<string, unknown> = {}) {
    await plantOtp(rmaId, [serial]);
    await move(rmaId, serial, status, details, OTP);
}
const undo = async (rmaId: string, serial: string, role: "firmAdmin" | "employee" = "firmAdmin", reason = "Entered by mistake") =>
    (await sr()).undoLastStatusChange(rmaId, serial, w.firmId, { id: role === "firmAdmin" ? w.admin.id : w.emp.id, role }, reason);

const statusOf = async (rmaId: string, serial: string) => (await rmaItem(w, rmaId, serial)).status as string;

/** Changes the stored units of an RMA the way old versions left them. */
async function rewriteUnits(rmaId: string, change: (unit: any) => void) {
    const doc: any = await w.db.collection("serviceRequests").findOne({ _id: new ObjectId(rmaId) });
    for (const product of doc.servicedProducts) for (const unit of product.items) change(unit);
    await w.db.collection("serviceRequests").updateOne({ _id: doc._id }, { $set: { servicedProducts: doc.servicedProducts } });
}
const dropStatus = (rmaId: string, serial: string) => rewriteUnits(rmaId, (unit) => { if (unit.serialNumber === serial) delete unit.status; });
const storedStatus = async (rmaId: string, serial: string) => {
    const doc: any = await w.db.collection("serviceRequests").findOne({ _id: new ObjectId(rmaId) });
    return doc.servicedProducts.flatMap((p: any) => p.items).find((i: any) => i.serialNumber === serial).status;
};
const shownStatus = async (rmaId: string, serial: string) => {
    const doc = await (await sr()).getServiceRequestById(rmaId, w.firmId);
    return doc.servicedProducts.flatMap((p: any) => p.items).find((i: any) => i.serialNumber === serial).status;
};

describe("a challan line with a stray space in its serial", () => {
    async function spaced() {
        const rma = await rmaOf(["36 pcs", "Z9"]);
        const challan = await makeChallan([line(rma, "36 pcs"), line(rma, "Z9")]);
        await send(challan.id, { ...COURIER, totalCourierCharge: 0 });
        await rewriteUnits(rma.id, (unit) => { if (unit.serialNumber === "36 pcs") unit.serialNumber = "36 pcs "; });
        await w.db.collection("transportChallans").updateOne({ _id: new ObjectId(challan.id) }, { $set: { "items.0.serialNumber": "36 pcs " } });
        return { rma, challan };
    }
    const trips = () => w.db.collection("repairCycles").find({ originalSerialNumber: "36 pcs" }).toArray();

    for (const sent of ["36 pcs ", "36 pcs"]) {
        it(`is received, reversed and received again when the caller sends ${JSON.stringify(sent)}`, async () => {
            const { rma, challan } = await spaced();
            await receive(challan.id, [sent], { repairCost: "150" });
            expect(await statusOf(rma.id, "36 pcs ")).toBe("back_from_service");
            expect((await challanDoc(challan.id)).items[0]).toMatchObject({ received: true, receiveDetails: { repairCost: 150 } });
            expect(await trips()).toMatchObject([{ status: "received" }]);

            await (await tc()).reverseReceivedTransportChallanItem({ firmId: w.firmId, userId: w.admin.id, challanId: challan.id, serialNumber: sent, reason: "Wrong unit" });
            expect((await challanDoc(challan.id)).items[0].received).toBe(false);
            expect(await statusOf(rma.id, "36 pcs ")).toBe("gone_for_service");
            expect(await trips()).toMatchObject([{ status: "in_transit" }]);

            await receive(challan.id, [sent], { repairCost: "150" });
            await finish(rma.id, "36 pcs ", "closed", { resolution: "repaired" });
            expect(await statusOf(rma.id, "36 pcs ")).toBe("closed");
            expect((await challanDoc(challan.id)).items[1].received).not.toBe(true);
        });
    }

    it("as the faulty unit of a replacement it goes to stock, back out, and is received again", async () => {
        const { rma, challan } = await spaced();
        await finish(rma.id, "36 pcs ", "same_day_replacement", { replacements: [{ oldSerial: "36 pcs", newSerial: "NEW-1" }] });
        await receive(challan.id, ["36 pcs "], { action: "returned_unrepaired" });
        const shelf = () => w.db.collection("replacementStock").find({ originalSerialNumber: /36 pcs/ }).toArray();
        expect(await shelf()).toMatchObject([{ originalSerialNumber: "36 pcs", serialNumber: "36 pcs" }]);

        // A reversal finds the record the receive wrote.
        await (await tc()).reverseReceivedTransportChallanItem({ firmId: w.firmId, userId: w.admin.id, challanId: challan.id, serialNumber: "36 pcs ", reason: "Wrong unit" });
        expect(await shelf()).toEqual([]);
        await receive(challan.id, ["36 pcs "], { action: "returned_unrepaired" });

        // An older stock record can have the space too, and characters that mean something in a pattern stay plain.
        await w.db.collection("replacementStock").updateOne({ originalSerialNumber: "36 pcs" }, { $set: { originalSerialNumber: "36 pcs " } });
        const second = await makeChallan([line(rma, "36 pcs ", "same_day_replacement")]);
        await send(second.id);
        await receive(second.id, ["36 pcs"]);
        expect((await challanDoc(second.id)).items[0].received).toBe(true);
        expect(await shelf()).toHaveLength(1);
    });

    it("a serial with pattern characters is matched as plain text", async () => {
        const { addReturnedItemToReplacementStock, getReturnedItemStockRecord } = await import("@/lib/services/replacementStock.service");
        const serviceRequestId = new ObjectId().toString();
        const unit = (serial: string) => ({ firmId: w.firmId, userId: w.admin.id, productId: new ObjectId().toString(), productName: "AC", modelNo: "X", companyName: "C", serialNumber: serial, action: "repaired" as const, serviceRequestId, originalSerialNumber: serial });
        await addReturnedItemToReplacementStock(unit("A.1(2)+"));
        await addReturnedItemToReplacementStock(unit("AX1(2)+"));
        expect(await w.db.collection("replacementStock").distinct("originalSerialNumber")).toEqual(["A.1(2)+", "AX1(2)+"]);
        expect(await getReturnedItemStockRecord({ firmId: w.firmId, serviceRequestId, originalSerialNumber: " A.1(2)+" })).toMatchObject({ serialNumber: "A.1(2)+", repairCycleCount: 1 });
    });

    it("leaves no open trip behind when the line is taken off or the challan is deleted", async () => {
        const first = await spaced();
        await editLines(first.challan.id, [line(first.rma, "Z9")]);
        expect(await trips()).toEqual([]);
        expect(await statusOf(first.rma.id, "36 pcs ")).toBe("in_for_service");
        await move(first.rma.id, "36 pcs ", "in_house_repair");

        await (await tc()).deleteTransportChallan(first.challan.id, w.firmId, w.admin.id);
        expect(await w.db.collection("repairCycles").countDocuments({})).toBe(0);
    });

    it("is not offered for, or added to, a second challan while it is out", async () => {
        const { rma } = await spaced();
        await w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rma.id) }, { $set: { "servicedProducts.$[].items.$[u].status": "in_for_service" } }, { arrayFilters: [{ "u.serialNumber": "36 pcs " }] });
        expect((await (await tc()).getServiceStock(w.firmId)).map((unit: any) => unit.serialNumber)).not.toContain("36 pcs ");
        expect((await rejects(makeChallan([line(rma, "36 pcs ")]))).message).toMatch(/already out/);
    });
});

describe("a unit stored without a status", () => {
    it("with no history of its own it is In for Service: shown, offered for a challan, and moved as usual", async () => {
        const rma = await rmaOf(["A1", "B1"]);
        await dropStatus(rma.id, "A1");
        expect(await shownStatus(rma.id, "A1")).toBe("in_for_service");
        expect((await (await sr()).getServiceRequestsByFirm(w.firmId))[0].servicedProducts.flatMap((p: any) => p.items).map((i: any) => i.status)).toEqual(["in_for_service", "in_for_service"]);
        expect((await (await tc()).getServiceStock(w.firmId)).find((unit: any) => unit.serialNumber === "A1")).toMatchObject({ status: "in_for_service" });
        expect(await (await sr()).checkServiceRequestStatusChanges(rma.id, w.firmId, [{ serialNumber: "A1", newStatus: "in_house_repair", details: {} } as any])).toEqual({ needsOtp: false });
        expect(await storedStatus(rma.id, "A1")).toBeUndefined(); // looking changes nothing

        await move(rma.id, "A1", "in_house_repair");
        await finish(rma.id, "A1", "closed", { resolution: "repaired" });
        expect(await statusOf(rma.id, "A1")).toBe("closed");
        await undo(rma.id, "A1");
        expect(await statusOf(rma.id, "A1")).toBe("in_house_repair");
        expect(await statusOf(rma.id, "B1")).toBe("in_for_service");
    });

    it("a change of another unit does not disturb it, and a refused change saves nothing", async () => {
        const rma = await rmaOf(["A1", "B1"]);
        await dropStatus(rma.id, "A1");
        expect((await rejects(move(rma.id, "A1", "back_from_service"))).message).toMatch(/A unit that is In for Service cannot be moved/);
        expect(await storedStatus(rma.id, "A1")).toBeUndefined();
        await move(rma.id, "B1", "in_house_repair");
        expect(await storedStatus(rma.id, "A1")).toBe("in_for_service");
    });

    it("goes out on a transport challan and comes back", async () => {
        const rma = await rmaOf(["A1"]);
        await dropStatus(rma.id, "A1");
        const challan = await makeChallan([line(rma, "A1")]);
        await send(challan.id);
        expect(await statusOf(rma.id, "A1")).toBe("gone_for_service");
        await receive(challan.id, ["A1"]);
        expect(await statusOf(rma.id, "A1")).toBe("back_from_service");
    });

    it("with a closed entry it is Closed: no new status, no OTP, not offered for a challan, and a firm admin can reopen it", async () => {
        const rma = await rmaOf(["A1", "B1"]);
        await move(rma.id, "A1", "in_house_repair");
        await finish(rma.id, "A1", "closed", { resolution: "repaired" });
        await dropStatus(rma.id, "A1");
        expect(await shownStatus(rma.id, "A1")).toBe("closed");
        expect((await rejects(move(rma.id, "A1", "in_house_repair"))).message).toMatch(/Closed, which is final/);
        expect((await rejects((await sr()).generateAndSendOtp(rma.id, w.firmId, ["A1"]))).message).toMatch(/already Closed/);
        expect((await (await tc()).getServiceStock(w.firmId)).map((unit: any) => unit.serialNumber)).toEqual(["B1"]);
        await undo(rma.id, "A1", "firmAdmin", "Came back");
        expect(await statusOf(rma.id, "A1")).toBe("in_house_repair");
    });

    it("an undone entry does not count, and a value that is no status is not guessed", async () => {
        const rma = await rmaOf(["A1", "B1"]);
        await move(rma.id, "A1", "in_house_repair");
        await undo(rma.id, "A1");
        await dropStatus(rma.id, "A1");
        expect(await shownStatus(rma.id, "A1")).toBe("in_for_service");
        await rewriteUnits(rma.id, (unit) => { if (unit.serialNumber === "B1") unit.status = "lost"; });
        expect((await rejects(move(rma.id, "B1", "in_house_repair"))).message).toMatch(/"lost" is not a status/);
    });

    it("two units with one placeholder serial move together", async () => {
        const rma = await rmaOf(["A1", "B1"]);
        await rewriteUnits(rma.id, (unit) => { unit.serialNumber = "0000"; delete unit.status; });
        await move(rma.id, "0000", "in_house_repair");
        const doc: any = await w.db.collection("serviceRequests").findOne({ _id: new ObjectId(rma.id) });
        expect(doc.servicedProducts.flatMap((p: any) => p.items).map((i: any) => i.status)).toEqual(["in_house_repair", "in_house_repair"]);
    });
});
