// The transport challan and the service request under the strict status rules: a unit on a challan moves only
// through the challan (send, receive, reverse), the one thing staff may still do from the service request is give
// the customer a replacement, and a unit sent by hand keeps the whole manual path.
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
const rowsOf = async (rmaId: string, serial: string) => ((await getRma(w, rmaId)).statusUpdates as any[]).filter((u) => u.details?.item === serial);
const lastRow = async (rmaId: string, serial: string, status: string) => (await rowsOf(rmaId, serial)).filter((u) => u.status === status).at(-1);
const breakdown = async (rmaId: string) => getCollectibleBreakdown(await getRma(w, rmaId));
/** What the screens get: `onChallan` on the unit, or undefined when it is free. */
async function lockOf(rmaId: string, serial: string) {
    const request = await (await sr()).getServiceRequestById(rmaId, w.firmId);
    return request.servicedProducts.flatMap((p: any) => p.items).find((i: any) => i.serialNumber === serial).onChallan;
}
/** Everything a refused change must leave alone. */
async function snapshot(rmaId: string) {
    const rma = await getRma(w, rmaId);
    return JSON.stringify({ status: rma.status, items: rma.servicedProducts.flatMap((p: any) => p.items).map((i: any) => [i.serialNumber, i.status]), rows: rma.statusUpdates.map((u: any) => [String(u._id), u.status, u.details]), pendingOtp: rma.pendingOtp ?? null, payments: rma.payments ?? [] });
}
const stockOf = (rmaId: string, originalSerialNumber: string) => w.db.collection("replacementStock").findOne({ firmId: w.firmOid, serviceRequestId: new ObjectId(rmaId), originalSerialNumber }) as Promise<any>;
const openCycles = (rmaId: string) => w.db.collection("repairCycles").countDocuments({ serviceRequestId: new ObjectId(rmaId), status: "in_transit" });
const stockSvc = () => import("@/lib/services/replacementStock.service");
const reverse = async (challanId: string, serialNumber: string, reason = "Wrong unit scanned") =>
    (await tc()).reverseReceivedTransportChallanItem({ firmId: w.firmId, userId: w.admin.id, challanId, serialNumber, reason });
const removeChallan = async (challanId: string) => (await tc()).deleteTransportChallan(challanId, w.firmId, w.admin.id);
const stockById = (id: unknown) => w.db.collection("replacementStock").findOne({ _id: new ObjectId(String(id)) }) as Promise<any>;
/** A challan line for a unit that is sent from replacement stock. */
const stockLine = (stock: any) => ({ replacementStockId: String(stock._id), serialNumber: stock.serialNumber, productName: stock.productName, modelNo: stock.modelNo, problemDescription: "" });
const lineOf = async (challanId: string, serial: string) => (await challanDoc(challanId)).items.find((i: any) => i.serialNumber === serial);
const statusesOf = async (rmaId: string) => (await getRma(w, rmaId)).servicedProducts.flatMap((p: any) => p.items).map((i: any) => i.status as string);
const stockShelf = async () => (await w.db.collection("replacementStock").find({ firmId: w.firmOid }).toArray()).map((d) => [d.serialNumber, d.status, d.currentChallanId ? String(d.currentChallanId) : null, d.repairCycleCount ?? 0]);
const plainStock = async (serialNumber: string) =>
    (await w.db.collection("replacementStock").insertOne({ firmId: w.firmOid, productId: new ObjectId(w.productId), productName: "Split AC", modelNo: "X1", companyName: "Acme", serialNumber, status: "available", addedAt: new Date(), addedByUserId: new ObjectId(w.admin.id), currentChallanId: null })).insertedId;

/**
 * A status written on the RMA the way staff could before the challan lock existed: straight into the history,
 * with no rules. Returns the id of the row.
 */
async function byHandBeforeTheLock(rmaId: string, serial: string, status: string, details: Record<string, unknown> = {}) {
    const from = await statusOf(rmaId, serial);
    const _id = new ObjectId();
    await w.db.collection("serviceRequests").updateOne(
        { _id: new ObjectId(rmaId) },
        {
            $set: { "servicedProducts.$[].items.$[unit].status": status },
            $push: { statusUpdates: { _id, status, updatedAt: new Date(), updatedByUserId: new ObjectId(w.emp.id), details: { item: serial, from, to: status, ...details } } } as any,
        },
        { arrayFilters: [{ "unit.serialNumber": serial }] }
    );
    return _id.toString();
}

/**
 * A rule at the seam between replacements and the transport challan. `arrange` does the steps (asserting what
 * must hold on the way) and returns the final expectation.
 */
function knownGap(name: string, arrange: () => Promise<() => void>) {
    it(name, async () => {
        const expectation = await arrange();
        expectation();
    });
}

describe("1. a unit on a transport challan is locked on the service request", () => {
    it("is refused with 409 while the challan is not sent, naming the challan; nothing is written and the OTP is not used", async () => {
        const rma = await rmaOf(["A1001", "A1002"]);
        const challan = await makeChallan([line(rma, "A1001")]);
        await plantOtp(rma.id, ["A1001"]);
        const before = await snapshot(rma.id);
        const notSent = `A1001 is on transport challan ${challan.number}, which has not been sent yet. Send the challan, or remove the unit from it, first.`;
        expect(challanLockMessage("A1001", { challanNumber: challan.number, sent: false })).toBe(notSent);

        const single = await rejects(move(rma.id, "A1001", "in_house_repair"));
        expect(single.status).toBe(409);
        expect(single.message).toBe(notSent);
        expect(single.extra.errors).toEqual([{ serialNumber: "A1001", code: "on_challan", reason: notSent }]);

        // A final status with the right OTP is refused before the OTP is looked at.
        const withOtp = await rejects(move(rma.id, "A1001", "rejected_for_service", { reason: "Burnt board" }, OTP));
        expect(withOtp.status).toBe(409);
        expect(withOtp.message).toBe(notSent);

        // One locked unit stops the whole batch: the free unit is not moved either.
        const svc = await sr();
        const batch = await rejects(svc.batchUpdateServiceRequestItemStatus(rma.id, w.firmId, w.emp.id, [
            { serialNumber: "A1002", newStatus: "in_house_repair", details: {} },
            { serialNumber: "A1001", newStatus: "in_house_repair", details: {} },
        ], undefined, false));
        expect(batch.status).toBe(409);
        expect(batch.message).toBe(notSent);

        const dryRun = await rejects(svc.checkServiceRequestStatusChanges(rma.id, w.firmId, [{ serialNumber: "A1001", newStatus: "gone_for_service", details: { serviceCenterName: "Zoel India" } }]));
        expect(dryRun.status).toBe(409);
        expect(dryRun.message).toBe(notSent);

        expect(await snapshot(rma.id)).toBe(before);
        expect((await getRma(w, rma.id)).pendingOtp).toMatchObject({ code: OTP, attempts: 0 });
        expect(await statusOf(rma.id, "A1001")).toBe("in_for_service");
        expect(await statusOf(rma.id, "A1002")).toBe("in_for_service");
    });

    it("after the challan is sent the refusal says to receive it on the challan first, also for a close with the OTP", async () => {
        const rma = await rmaOf(["A1001", "A1002"]);
        const challan = await makeChallan([line(rma, "A1001")]);
        await send(challan.id);
        expect(await statusOf(rma.id, "A1001")).toBe("gone_for_service");
        await plantOtp(rma.id, ["A1001"]);
        const before = await snapshot(rma.id);
        const out = `A1001 is out on transport challan ${challan.number}. Receive it on the challan first, then update it here.`;

        const back = await rejects(move(rma.id, "A1001", "back_from_service", { serviceChargeOnReturn: 100 }));
        expect(back.status).toBe(409);
        expect(back.message).toBe(out);

        const close = await rejects(move(rma.id, "A1001", "closed", { resolution: "repaired" }, OTP));
        expect(close.status).toBe(409);
        expect(close.message).toBe(out);

        const inHouse = await rejects(move(rma.id, "A1001", "in_house_repair"));
        expect(inHouse.status).toBe(409);
        expect(inHouse.message).toBe(out);

        const svc = await sr();
        const batch = await rejects(svc.batchUpdateServiceRequestItemStatus(rma.id, w.firmId, w.emp.id, [
            { serialNumber: "A1001", newStatus: "back_from_service", details: {} },
            { serialNumber: "A1002", newStatus: "in_house_repair", details: {} },
        ], OTP, false));
        expect(batch.status).toBe(409);
        expect(batch.message).toBe(out);

        expect(await snapshot(rma.id)).toBe(before);
        expect((await getRma(w, rma.id)).pendingOtp).toMatchObject({ code: OTP, attempts: 0 });
        expect(await statusOf(rma.id, "A1002")).toBe("in_for_service");
    });

    it("the unit carries onChallan (sent false, then true) until its line is received; then it can be closed with the OTP", async () => {
        const rma = await rmaOf(["A1001", "A1002"]);
        expect(await lockOf(rma.id, "A1001")).toBeUndefined();
        const challan = await makeChallan([line(rma, "A1001")]);
        expect(await lockOf(rma.id, "A1001")).toEqual({ challanNumber: challan.number, challanId: challan.id, sent: false });
        expect(await lockOf(rma.id, "A1002")).toBeUndefined();

        await send(challan.id);
        expect(await lockOf(rma.id, "A1001")).toEqual({ challanNumber: challan.number, challanId: challan.id, sent: true });
        // The same answer on a plain list of requests, and by RMA id for the rules.
        const svc = await sr();
        const [listed] = await svc.attachChallanLocks(w.firmId, [await getRma(w, rma.id)]);
        expect(listed.servicedProducts[0].items.map((i: any) => i.onChallan?.sent)).toEqual([true, undefined]);
        const locks = await svc.getChallanLocks(w.db, w.firmId, [new ObjectId(rma.id)]);
        expect([...locks.get(rma.id)!.keys()]).toEqual(["A1001"]);

        await receive(challan.id, ["A1001"]);
        expect(await statusOf(rma.id, "A1001")).toBe("back_from_service");
        expect(await lockOf(rma.id, "A1001")).toBeUndefined();
        expect((await svc.getChallanLocks(w.db, w.firmId, [new ObjectId(rma.id)])).size).toBe(0);
        expect(await svc.checkServiceRequestStatusChanges(rma.id, w.firmId, [{ serialNumber: "A1001", newStatus: "closed", details: { resolution: "repaired" } }])).toEqual({ needsOtp: true });

        await finish(rma.id, "A1001", "closed", { resolution: "repaired" });
        expect(await statusOf(rma.id, "A1001")).toBe("closed");
        expect((await lastRow(rma.id, "A1001", "closed")).details).toMatchObject({ from: "back_from_service", to: "closed" });
        expect((await getRma(w, rma.id)).pendingOtp).toBeNull();
    });
});

describe("2. marking the challan sent", () => {
    it("moves in_for_service, in_house_repair and unrepaired-return units to gone_for_service with the challan's details and courier share", async () => {
        const rma = await rmaOf(["S1", "S2", "S3"]);
        await move(rma.id, "S2", "in_house_repair");
        // S3 went out once and came back unrepaired.
        const first = await makeChallan([line(rma, "S3")]);
        await send(first.id);
        await receive(first.id, ["S3"], { action: "returned_unrepaired" });
        expect(await statusOf(rma.id, "S3")).toBe("back_from_service");

        const challan = await makeChallan([line(rma, "S1"), line(rma, "S2"), line(rma, "S3")]);
        await send(challan.id, { mode: "courier", courierName: "DTDC", docketNumber: "D-100", totalCourierCharge: 100 });
        const shares = allocateEvenly(100, 3);
        expect(shares).toEqual([33.34, 33.33, 33.33]);

        const from: Record<string, string> = { S1: "in_for_service", S2: "in_house_repair", S3: "back_from_service" };
        for (const [index, serial] of ["S1", "S2", "S3"].entries()) {
            expect(await statusOf(rma.id, serial)).toBe("gone_for_service");
            const row = await lastRow(rma.id, serial, "gone_for_service");
            expect(row.details).toMatchObject({
                item: serial, from: from[serial], to: "gone_for_service", requestedStatus: "gone_for_service",
                chargeSource: "transport_challan_dispatch", challanNumber: challan.number,
                serviceCenterId: center.toString(), serviceCenterName: "Zoel India",
                dispatchMode: "courier", courierName: "DTDC", docketNumber: "D-100", personName: "",
                outboundCourierCharge: shares[index], batchTotalCourierCharge: 100, batchItemCount: 3,
            });
            expect(String(row.updatedByUserId)).toBe(w.admin.id);
        }
        expect((await getRma(w, rma.id)).status).toBe("gone_for_service");
        expect((await challanDoc(challan.id)).items.map((i: any) => i.allocatedOutboundCourierCharge)).toEqual(shares);

        const bill = await breakdown(rma.id);
        expect(bill.courierCharge).toBeCloseTo(100, 2);
        expect(bill.balanceDue).toBeCloseTo(100, 2);
        // S3 went out twice: its first trip, which came back, is listed too (it was sent at no charge).
        expect(bill.docketOutbound.map((d) => [d.serial, d.docketNumber, d.courierName, d.outboundCourierCharge]).sort()).toEqual([
            ["S1", "D-100", "DTDC", 33.34], ["S2", "D-100", "DTDC", 33.33], ["S3", "D-100", "DTDC", 0], ["S3", "D-100", "DTDC", 33.33],
        ]);
    });

    it("writes the carrier's name for a hand carry; a hand carry without a name sends nothing", async () => {
        const rma = await rmaOf(["S1"]);
        const challan = await makeChallan([line(rma, "S1")]);
        await expect(send(challan.id, { mode: "hand_carry", totalCourierCharge: 0 })).rejects.toThrow(/name of the person carrying/);
        expect((await challanDoc(challan.id)).status).toBe("open");
        expect(await statusOf(rma.id, "S1")).toBe("in_for_service");

        await send(challan.id, { mode: "hand_carry", personName: "Ramesh", totalCourierCharge: 0 });
        expect((await challanDoc(challan.id)).status).toBe("sent");
        expect(await statusOf(rma.id, "S1")).toBe("gone_for_service");
        expect((await lastRow(rma.id, "S1", "gone_for_service")).details).toMatchObject({
            from: "in_for_service", to: "gone_for_service", chargeSource: "transport_challan_dispatch", challanNumber: challan.number,
            serviceCenterId: center.toString(), serviceCenterName: "Zoel India", dispatchMode: "hand_carry", personName: "Ramesh", courierName: "", docketNumber: "", outboundCourierCharge: 0,
        });
        expect((await breakdown(rma.id)).courierCharge).toBe(0);
    });
});

describe("3. receiving a challan line", () => {
    it("moves the unit to back_from_service with the repair cost and the return courier share; a manual 'back' while it is out is refused", async () => {
        const rma = await rmaOf(["R1", "R2"]);
        const challan = await makeChallan([line(rma, "R1"), line(rma, "R2")]);
        await send(challan.id, { mode: "courier", courierName: "DTDC", docketNumber: "D-100", totalCourierCharge: 50 });

        const manual = await rejects(move(rma.id, "R1", "back_from_service", { serviceChargeOnReturn: 450, inboundCourierCharge: 60 }));
        expect(manual.status).toBe(409);
        expect(manual.message).toBe(`R1 is out on transport challan ${challan.number}. Receive it on the challan first, then update it here.`);
        expect(await statusOf(rma.id, "R1")).toBe("gone_for_service");
        expect(await lastRow(rma.id, "R1", "back_from_service")).toBeUndefined();

        await receive(challan.id, ["R1"], { repairCost: "450", logistics: { mode: "courier", courierName: "BlueDart", docketNumber: "B-7", totalCourierCharge: 60 } });
        expect(await statusOf(rma.id, "R1")).toBe("back_from_service");
        const row = await lastRow(rma.id, "R1", "back_from_service");
        expect(row.details).toMatchObject({
            item: "R1", from: "gone_for_service", to: "back_from_service", chargeSource: "transport_challan_receive", challanNumber: challan.number,
            serviceCenterAction: "repaired", repairCost: 450, serviceChargeOnReturn: 450, inboundCourierCharge: 60, courierCharge: 60,
            receiveMode: "courier", courierName: "BlueDart", inboundDocketNumber: "B-7",
        });
        expect(String(row.updatedByUserId)).toBe(w.emp.id);
        expect((await rowsOf(rma.id, "R1")).filter((u) => u.status === "back_from_service")).toHaveLength(1);

        // R2 is still out and still locked; the challan is part received.
        expect(await statusOf(rma.id, "R2")).toBe("gone_for_service");
        expect(await lockOf(rma.id, "R2")).toMatchObject({ challanNumber: challan.number, sent: true });
        expect(await lockOf(rma.id, "R1")).toBeUndefined();
        expect((await challanDoc(challan.id)).status).toBe("partially_received");
        expect((await getRma(w, rma.id)).status).toBe("gone_for_service");

        const bill = await breakdown(rma.id);
        expect(bill).toMatchObject({ serviceCharge: 450, courierCharge: 110, otherCharges: 0, amountDue: 560, amountCollected: 0, balanceDue: 560 });
        expect(bill.returnDetails).toEqual([{ serial: "R1", inboundDocketNumber: "B-7", courierName: "BlueDart", inboundCourierCharge: 60, serviceChargeOnReturn: 450 }]);

        await receive(challan.id, ["R2"], { action: "returned_unrepaired" });
        expect(await statusOf(rma.id, "R2")).toBe("back_from_service");
        expect((await lastRow(rma.id, "R2", "back_from_service")).details).toMatchObject({ from: "gone_for_service", chargeSource: "transport_challan_receive", serviceCenterAction: "returned_unrepaired", repairCost: 0, inboundCourierCharge: 0 });
        expect((await challanDoc(challan.id)).status).toBe("fully_received");
        expect(await openCycles(rma.id)).toBe(0);
        expect((await breakdown(rma.id)).balanceDue).toBe(560);
    });

    it("a line cannot be received twice", async () => {
        const rma = await rmaOf(["R1"]);
        const challan = await makeChallan([line(rma, "R1")]);
        await send(challan.id);
        await receive(challan.id, ["R1"], { repairCost: "100" });
        await expect(receive(challan.id, ["R1"], { repairCost: "100" })).rejects.toThrow(/already marked received/);
        expect((await rowsOf(rma.id, "R1")).filter((u) => u.status === "back_from_service")).toHaveLength(1);
        expect((await breakdown(rma.id)).serviceCharge).toBe(100);
    });
});

describe("4. a replacement given while the unit is away on a sent challan", () => {
    it("is allowed from the service request with the OTP; the returned unit goes into replacement stock and the RMA unit stays replaced", async () => {
        const rma = await rmaOf(["W1"]);
        const challan = await makeChallan([line(rma, "W1")]);
        await send(challan.id, { mode: "courier", courierName: "DTDC", docketNumber: "D-100", totalCourierCharge: 30 });
        expect(await statusOf(rma.id, "W1")).toBe("gone_for_service");

        // The OTP is still required: without it nothing changes.
        const noOtp = await rejects(move(rma.id, "W1", "same_day_replacement", { replacements: [{ oldSerial: "W1", newSerial: "N1" }] }));
        expect(noOtp.status).toBe(400);
        expect(noOtp.message).toMatch(/OTP is required/);
        expect(await statusOf(rma.id, "W1")).toBe("gone_for_service");

        // The dry run the forms make before asking for the OTP agrees: a replacement is the one change the lock lets through.
        expect(await (await sr()).checkServiceRequestStatusChanges(rma.id, w.firmId, [{ serialNumber: "W1", newStatus: "same_day_replacement", details: { replacements: [{ oldSerial: "W1", newSerial: "N1" }] } }])).toEqual({ needsOtp: true });

        await replaceSameDay(w, rma.id, "W1", "N1");
        expect(await statusOf(rma.id, "W1")).toBe("same_day_replacement");
        const replaced = await lastRow(rma.id, "W1", "same_day_replacement");
        expect(replaced.details).toMatchObject({ item: "W1", from: "gone_for_service", to: "same_day_replacement", replacements: [{ oldSerial: "W1", newSerial: "N1" }] });
        expect((await getRma(w, rma.id)).status).toBe("closed");
        expect((await getRma(w, rma.id)).pendingOtp).toBeNull();
        // The faulty unit is still at the service center: its trip is open and the challan line can be received.
        expect(await openCycles(rma.id)).toBe(1);
        expect(await stockOf(rma.id, "W1")).toBeNull();

        await receive(challan.id, ["W1"], { repairCost: "200", logistics: { mode: "courier", courierName: "BlueDart", docketNumber: "B-7", totalCourierCharge: 40 } });
        expect(await statusOf(rma.id, "W1")).toBe("same_day_replacement");
        expect(await lastRow(rma.id, "W1", "back_from_service")).toBeUndefined();
        expect(await stockOf(rma.id, "W1")).toMatchObject({ serialNumber: "W1", status: "available", productName: "Split AC", currentChallanId: null, repairCycleCount: 1 });
        expect((await challanDoc(challan.id)).status).toBe("fully_received");
        expect(await openCycles(rma.id)).toBe(0);
        expect(await lockOf(rma.id, "W1")).toBeUndefined();

        const charge = (await rowsOf(rma.id, "W1")).filter((u) => u.status === "informationUpdated" && u.details.chargeSource === "transport_challan_receive");
        expect(charge).toHaveLength(1);
        expect(charge[0].details).toMatchObject({ challanNumber: challan.number, repairCost: 200, serviceChargeOnReturn: 200, inboundCourierCharge: 40, chargeTo: "company" });
        // The customer already has the replacement: what the faulty unit's return cost is borne by the company.
        // The courier that took the unit out while it was still the customer's (30) stays on the bill.
        expect(await breakdown(rma.id)).toMatchObject({ serviceCharge: 0, courierCharge: 30, amountDue: 30, companyBorne: 240 });
    });

    it("a close recorded as 'replaced' while the unit is away is stored as a same day replacement; an unrepaired return lands in stock as unrepaired", async () => {
        const rma = await rmaOf(["W1", "W2"]);
        const challan = await makeChallan([line(rma, "W1"), line(rma, "W2")]);
        await send(challan.id);

        // A plain close is refused (the unit is out); a close that hands over a replacement is not.
        await plantOtp(rma.id, ["W1"]);
        const plain = await rejects(move(rma.id, "W1", "closed", { resolution: "repaired" }, OTP));
        expect(plain.status).toBe(409);
        expect(plain.message).toMatch(/Receive it on the challan first/);
        expect((await getRma(w, rma.id)).pendingOtp).toMatchObject({ code: OTP, attempts: 0 });

        await move(rma.id, "W1", "closed", { resolution: "replaced", replacements: [{ oldSerial: "W1", newSerial: "N1" }] }, OTP);
        expect(await statusOf(rma.id, "W1")).toBe("same_day_replacement");
        expect((await lastRow(rma.id, "W1", "same_day_replacement")).details).toMatchObject({ from: "gone_for_service", to: "same_day_replacement", requestedStatus: "closed", closedAsReplaced: true });
        expect(await statusOf(rma.id, "W2")).toBe("gone_for_service");

        await receive(challan.id, ["W1", "W2"], { action: "returned_unrepaired" });
        expect(await statusOf(rma.id, "W1")).toBe("same_day_replacement");
        expect(await stockOf(rma.id, "W1")).toMatchObject({ serialNumber: "W1", status: "unrepaired" });
        // The unit that was not replaced comes back to the customer's job, not to stock.
        expect(await statusOf(rma.id, "W2")).toBe("back_from_service");
        expect(await stockOf(rma.id, "W2")).toBeNull();
    });

    it("a replacement given while the unit is on a challan that is not sent yet: the challan then only posts the courier share and the unit is received into stock", async () => {
        const rma = await rmaOf(["W1"]);
        const challan = await makeChallan([line(rma, "W1")]);
        await replaceSameDay(w, rma.id, "W1", "N1");
        expect(await statusOf(rma.id, "W1")).toBe("same_day_replacement");
        expect((await lastRow(rma.id, "W1", "same_day_replacement")).details).toMatchObject({ from: "in_for_service", to: "same_day_replacement" });
        expect(await openCycles(rma.id)).toBe(1);

        await send(challan.id, { mode: "courier", courierName: "DTDC", docketNumber: "D-100", totalCourierCharge: 60 });
        expect(await statusOf(rma.id, "W1")).toBe("same_day_replacement");
        expect(await lastRow(rma.id, "W1", "gone_for_service")).toBeUndefined();
        expect((await lastRow(rma.id, "W1", "informationUpdated")).details).toMatchObject({ chargeSource: "transport_challan_dispatch", challanNumber: challan.number, outboundCourierCharge: 60, chargeTo: "company" });
        // The unit was already replaced when it went out: the share is recorded, and the company bears it.
        expect(await breakdown(rma.id)).toMatchObject({ courierCharge: 0, amountDue: 0, companyBorne: 60 });

        await receive(challan.id, ["W1"]);
        expect(await statusOf(rma.id, "W1")).toBe("same_day_replacement");
        expect(await stockOf(rma.id, "W1")).toMatchObject({ serialNumber: "W1", status: "available" });
        expect(await openCycles(rma.id)).toBe(0);
        expect((await challanDoc(challan.id)).status).toBe("fully_received");
    });

    knownGap("a replacement picked from stock keeps its own stock record when the faulty unit comes back from the challan", async () => {
        const rma = await rmaOf(["W1"]);
        const picked = await w.db.collection("replacementStock").insertOne({ firmId: w.firmOid, productId: new ObjectId(w.productId), productName: "Split AC", modelNo: "X1", companyName: "Acme", serialNumber: "STK-001", status: "available", addedAt: new Date(), currentChallanId: null });
        const challan = await makeChallan([line(rma, "W1")]);
        await send(challan.id);
        await plantOtp(rma.id, ["W1"]);
        await move(rma.id, "W1", "same_day_replacement", { replacementStockId: picked.insertedId.toString() }, OTP);
        expect(await statusOf(rma.id, "W1")).toBe("same_day_replacement");
        expect((await lastRow(rma.id, "W1", "same_day_replacement")).details.replacements).toEqual([{ oldSerial: "W1", newSerial: "STK-001" }]);
        expect(await w.db.collection("replacementStock").findOne({ _id: picked.insertedId })).toMatchObject({ serialNumber: "STK-001", status: "used" });

        await receive(challan.id, ["W1"]);
        expect(await statusOf(rma.id, "W1")).toBe("same_day_replacement");
        const records = (await w.db.collection("replacementStock").find({ firmId: w.firmOid }).toArray()).map((doc) => [doc.serialNumber, doc.status]).sort();
        return () => expect(records).toEqual([["STK-001", "used"], ["W1", "available"]]);
    });

    knownGap("reversing the receive of a replaced unit takes it out of replacement stock again", async () => {
        const rma = await rmaOf(["W1"]);
        const challan = await makeChallan([line(rma, "W1")]);
        await send(challan.id);
        await replaceSameDay(w, rma.id, "W1", "N1");
        await receive(challan.id, ["W1"]);
        expect(await stockOf(rma.id, "W1")).toMatchObject({ serialNumber: "W1", status: "available" });

        await (await tc()).reverseReceivedTransportChallanItem({ firmId: w.firmId, userId: w.admin.id, challanId: challan.id, serialNumber: "W1", reason: "Wrong unit scanned" });
        expect(await statusOf(rma.id, "W1")).toBe("same_day_replacement");
        expect(await lockOf(rma.id, "W1")).toEqual({ challanNumber: challan.number, challanId: challan.id, sent: true });
        expect(await openCycles(rma.id)).toBe(1);
        const offered = (await (await tc()).getServiceStock(w.firmId)).filter((i: any) => i.serialNumber === "W1").map((i: any) => [i.source, i.status]);
        return () => expect(offered).toEqual([]);
    });
});

describe("5. a replacement first, then the faulty unit on a challan", () => {
    it("the unit stays same_day_replacement when sent (courier share posted as a note) and is received into replacement stock", async () => {
        const rma = await rmaOf(["P1", "P2"]);
        await replaceSameDay(w, rma.id, "P1", "N2");
        expect(await statusOf(rma.id, "P1")).toBe("same_day_replacement");
        const stock = await (await tc()).getServiceStock(w.firmId);
        expect(stock.find((i: any) => i.serialNumber === "P1")).toMatchObject({ status: "same_day_replacement", source: "service_request", customerNewSerial: "N2" });

        const challan = await makeChallan([line(rma, "P1", "same_day_replacement"), line(rma, "P2", "in_for_service")]);
        await send(challan.id, { mode: "courier", courierName: "DTDC", docketNumber: "D-100", totalCourierCharge: 80 });
        expect(await statusOf(rma.id, "P1")).toBe("same_day_replacement");
        expect(await statusOf(rma.id, "P2")).toBe("gone_for_service");
        expect(await lastRow(rma.id, "P1", "gone_for_service")).toBeUndefined();
        const note = (await rowsOf(rma.id, "P1")).filter((u) => u.status === "informationUpdated");
        expect(note).toHaveLength(1);
        expect(note[0].details).toMatchObject({ item: "P1", chargeSource: "transport_challan_dispatch", challanNumber: challan.number, serviceCenterName: "Zoel India", courierName: "DTDC", docketNumber: "D-100", outboundCourierCharge: 40, chargeTo: "company" });
        // P2 is still the customer's unit and pays its share; the share of P1, already replaced, is borne by the company.
        expect(await breakdown(rma.id)).toMatchObject({ courierCharge: 40, companyBorne: 40 });

        await receive(challan.id, ["P1"], { logistics: { mode: "courier", courierName: "BlueDart", docketNumber: "B-7", totalCourierCharge: 20 } });
        expect(await statusOf(rma.id, "P1")).toBe("same_day_replacement");
        expect(await lastRow(rma.id, "P1", "back_from_service")).toBeUndefined();
        expect(await stockOf(rma.id, "P1")).toMatchObject({ serialNumber: "P1", status: "available", currentChallanId: null });
        expect((await rowsOf(rma.id, "P1")).filter((u) => u.details.chargeSource === "transport_challan_receive").map((u) => [u.status, u.details.inboundCourierCharge, u.details.chargeTo])).toEqual([["informationUpdated", 20, "company"]]);
        expect(await breakdown(rma.id)).toMatchObject({ courierCharge: 40, companyBorne: 60 });
        expect((await challanDoc(challan.id)).status).toBe("partially_received");
        expect((await getRma(w, rma.id)).status).toBe("gone_for_service");
    });
});

describe("6. what a challan may carry", () => {
    it("refuses a unit marked Gone for Service by hand, a closed (not replaced) unit and a rejected unit; accepts an in-house repair", async () => {
        const rma = await rmaOf(["G1", "C1", "J1", "H1"]);
        await move(rma.id, "G1", "gone_for_service", { serviceCenterName: "Zoel India" });
        await move(rma.id, "C1", "in_house_repair");
        await finish(rma.id, "C1", "closed", { resolution: "repaired" });
        await finish(rma.id, "J1", "rejected_for_service", { reason: "Water damage" });
        await move(rma.id, "H1", "in_house_repair");
        expect(await Promise.all(["G1", "C1", "J1", "H1"].map((s) => statusOf(rma.id, s)))).toEqual(["gone_for_service", "closed", "rejected_for_service", "in_house_repair"]);

        const stock = await (await tc()).getServiceStock(w.firmId);
        expect(stock.map((i: any) => i.serialNumber)).toEqual(["H1"]);
        expect(stock[0]).toMatchObject({ status: "in_house_repair", source: "service_request", rmaCode: rma.rmaCode });

        await expect(makeChallan([line(rma, "G1")])).rejects.toThrow("G1 is already marked Gone for Service on its service request. Mark it Back from Service there first.");
        await expect(makeChallan([line(rma, "C1")])).rejects.toThrow("C1 is Closed and cannot be sent to a service center.");
        await expect(makeChallan([line(rma, "J1")])).rejects.toThrow("J1 is Rejected for Service and cannot be sent to a service center.");
        // One bad unit refuses the whole challan.
        await expect(makeChallan([line(rma, "H1"), line(rma, "J1")])).rejects.toThrow(/J1 is Rejected for Service/);
        expect(await w.db.collection("transportChallans").countDocuments()).toBe(0);
        expect(await w.db.collection("repairCycles").countDocuments()).toBe(0);

        const challan = await makeChallan([line(rma, "H1")]);
        expect((await challanDoc(challan.id)).items.map((i: any) => i.serialNumber)).toEqual(["H1"]);
        expect(await lockOf(rma.id, "H1")).toMatchObject({ challanNumber: challan.number, sent: false });
        // On a challan now, so no longer offered for another one.
        expect((await (await tc()).getServiceStock(w.firmId)).map((i: any) => i.serialNumber)).toEqual([]);
        await expect(makeChallan([line(rma, "H1")])).rejects.toThrow(/already out on another open transport challan: H1/);

        await send(challan.id);
        expect(await statusOf(rma.id, "H1")).toBe("gone_for_service");
        expect((await lastRow(rma.id, "H1", "gone_for_service")).details).toMatchObject({ from: "in_house_repair", chargeSource: "transport_challan_dispatch" });
    });
});

describe("7. changing the lines of a challan", () => {
    it("a line added to a challan that was already sent makes the unit gone_for_service with a dispatch row, and locks it", async () => {
        const rma = await rmaOf(["L1", "L2", "L3"]);
        const challan = await makeChallan([line(rma, "L1"), line(rma, "L2")]);
        await send(challan.id, { mode: "courier", courierName: "DTDC", docketNumber: "D-100", totalCourierCharge: 40 });
        expect(await statusOf(rma.id, "L3")).toBe("in_for_service");

        await editLines(challan.id, [line(rma, "L1"), line(rma, "L2"), line(rma, "L3")]);
        expect(await statusOf(rma.id, "L3")).toBe("gone_for_service");
        expect((await lastRow(rma.id, "L3", "gone_for_service")).details).toMatchObject({
            from: "in_for_service", to: "gone_for_service", chargeSource: "transport_challan_dispatch", challanNumber: challan.number,
            serviceCenterId: center.toString(), serviceCenterName: "Zoel India", dispatchMode: "courier", courierName: "DTDC", docketNumber: "D-100", outboundCourierCharge: 0,
        });
        expect(await lockOf(rma.id, "L3")).toEqual({ challanNumber: challan.number, challanId: challan.id, sent: true });
        const manual = await rejects(move(rma.id, "L3", "back_from_service"));
        expect(manual.status).toBe(409);
        expect(manual.message).toBe(`L3 is out on transport challan ${challan.number}. Receive it on the challan first, then update it here.`);

        // The units that were already out are untouched: one dispatch row each, same shares.
        for (const serial of ["L1", "L2"]) expect((await rowsOf(rma.id, serial)).filter((u) => u.status === "gone_for_service")).toHaveLength(1);
        const saved = await challanDoc(challan.id);
        expect(saved.status).toBe("sent");
        expect(saved.items.map((i: any) => [i.serialNumber, i.cycleNumber])).toEqual([["L1", 1], ["L2", 1], ["L3", 1]]);
        expect((await breakdown(rma.id)).courierCharge).toBe(40);

        // The added line is received like any other.
        await receive(challan.id, ["L3"]);
        expect(await statusOf(rma.id, "L3")).toBe("back_from_service");
        expect(await lockOf(rma.id, "L3")).toBeUndefined();
    });

    it("a line removed from a sent challan takes the unit back to its earlier status, reverses the dispatch row and frees the unit", async () => {
        const rma = await rmaOf(["L1", "L2"]);
        await move(rma.id, "L2", "in_house_repair");
        const challan = await makeChallan([line(rma, "L1"), line(rma, "L2")]);
        await send(challan.id, { mode: "courier", courierName: "DTDC", docketNumber: "D-100", totalCourierCharge: 40 });
        expect((await breakdown(rma.id)).courierCharge).toBe(40);

        await editLines(challan.id, [line(rma, "L1")]);
        expect(await statusOf(rma.id, "L2")).toBe("in_house_repair");
        const dispatch = await lastRow(rma.id, "L2", "gone_for_service");
        expect(dispatch.details).toMatchObject({ chargeSource: "transport_challan_dispatch", challanNumber: challan.number, outboundCourierCharge: 20, reversed: true, voided: true, reversalReason: `Removed from transport challan ${challan.number}` });
        const note = (await rowsOf(rma.id, "L2")).at(-1);
        expect(note.status).toBe("informationUpdated");
        expect(note.details).toMatchObject({ undoneStatus: "gone_for_service", restoredStatus: "in_house_repair", undoOfUpdateId: String(dispatch._id) });
        expect(note.details.note).toBe(`Removed from transport challan ${challan.number}: L2 is In House Repair again.`);

        // Its courier share no longer counts; the unit that stayed keeps its own.
        const bill = await breakdown(rma.id);
        expect(bill.courierCharge).toBe(20);
        expect(bill.docketOutbound.map((d) => d.serial)).toEqual(["L1"]);

        expect(await lockOf(rma.id, "L2")).toBeUndefined();
        expect(await w.db.collection("repairCycles").countDocuments({ serviceRequestId: new ObjectId(rma.id), originalSerialNumber: "L2" })).toBe(0);
        expect((await challanDoc(challan.id)).items.map((i: any) => i.serialNumber)).toEqual(["L1"]);
        // Free again: staff can carry on from the service request, and it can go on another challan.
        await finish(rma.id, "L2", "closed", { resolution: "repaired" });
        expect(await statusOf(rma.id, "L2")).toBe("closed");

        // The unit that stayed is still out and locked.
        expect(await statusOf(rma.id, "L1")).toBe("gone_for_service");
        expect((await lastRow(rma.id, "L1", "gone_for_service")).details.reversed).toBeUndefined();
        expect(await lockOf(rma.id, "L1")).toMatchObject({ sent: true });
    });

    it("deleting a sent challan takes every unreceived unit back and leaves a received one where it is", async () => {
        const rma = await rmaOf(["D1", "D2", "D3"]);
        await move(rma.id, "D2", "in_house_repair");
        const challan = await makeChallan([line(rma, "D1"), line(rma, "D2"), line(rma, "D3")]);
        await send(challan.id, { mode: "courier", courierName: "DTDC", docketNumber: "D-100", totalCourierCharge: 90 });
        await receive(challan.id, ["D3"], { repairCost: "150" });
        expect(await breakdown(rma.id)).toMatchObject({ courierCharge: 90, serviceCharge: 150 });

        // A received line is not dropped by editing the challan: its receive has to be reversed first.
        await expect(editLines(challan.id, [line(rma, "D1"), line(rma, "D2")])).rejects.toThrow("Cannot remove already-received serial D3 from this challan. Reverse the receive entry first.");
        expect((await challanDoc(challan.id)).items.map((i: any) => i.serialNumber)).toEqual(["D1", "D2", "D3"]);
        expect(await statusOf(rma.id, "D3")).toBe("back_from_service");

        await (await tc()).deleteTransportChallan(challan.id, w.firmId, w.admin.id);
        expect(await challanDoc(challan.id)).toBeNull();
        expect(await statusOf(rma.id, "D1")).toBe("in_for_service");
        expect(await statusOf(rma.id, "D2")).toBe("in_house_repair");
        expect(await statusOf(rma.id, "D3")).toBe("back_from_service");
        for (const serial of ["D1", "D2"]) {
            expect((await lastRow(rma.id, serial, "gone_for_service")).details).toMatchObject({ reversed: true, voided: true, challanNumber: challan.number });
            expect(await lockOf(rma.id, serial)).toBeUndefined();
        }
        expect((await lastRow(rma.id, "D3", "gone_for_service")).details.reversed).toBeUndefined();
        expect((await lastRow(rma.id, "D3", "back_from_service")).details.reversed).toBeUndefined();
        expect(await openCycles(rma.id)).toBe(0);
        expect((await getRma(w, rma.id)).status).toBe("in_house_repair");
        // Only the received unit's charges are left.
        expect(await breakdown(rma.id)).toMatchObject({ courierCharge: 30, serviceCharge: 150, amountDue: 180 });

        // The freed units move again from the service request.
        await move(rma.id, "D1", "in_house_repair");
        expect(await statusOf(rma.id, "D1")).toBe("in_house_repair");
    });

    it("removing a line from a challan that was not sent, or deleting it, changes nothing on the RMA and frees the unit", async () => {
        const rma = await rmaOf(["U1", "U2"]);
        const challan = await makeChallan([line(rma, "U1"), line(rma, "U2")]);
        const before = await snapshot(rma.id);

        await editLines(challan.id, [line(rma, "U1")]);
        expect(await snapshot(rma.id)).toBe(before);
        expect(await statusOf(rma.id, "U2")).toBe("in_for_service");
        expect(await lockOf(rma.id, "U2")).toBeUndefined();
        expect(await lockOf(rma.id, "U1")).toMatchObject({ challanNumber: challan.number, sent: false });

        await (await tc()).deleteTransportChallan(challan.id, w.firmId, w.admin.id);
        expect(await snapshot(rma.id)).toBe(before);
        expect(await lockOf(rma.id, "U1")).toBeUndefined();
        expect(await w.db.collection("repairCycles").countDocuments()).toBe(0);

        await move(rma.id, "U1", "in_house_repair");
        await move(rma.id, "U2", "gone_for_service", { serviceCenterName: "Zoel India" });
        expect(await statusOf(rma.id, "U1")).toBe("in_house_repair");
        expect(await statusOf(rma.id, "U2")).toBe("gone_for_service");
    });

    it("deleting a sent challan after its receive was reversed takes the unit back to where it was before the challan", async () => {
        const rma = await rmaOf(["X1"]);
        const challan = await makeChallan([line(rma, "X1")]);
        await send(challan.id, { mode: "courier", courierName: "DTDC", docketNumber: "D-100", totalCourierCharge: 25 });
        await receive(challan.id, ["X1"], { repairCost: "300" });
        await (await tc()).reverseReceivedTransportChallanItem({ firmId: w.firmId, userId: w.admin.id, challanId: challan.id, serialNumber: "X1", reason: "Wrong unit scanned" });
        expect(await statusOf(rma.id, "X1")).toBe("gone_for_service");

        await (await tc()).deleteTransportChallan(challan.id, w.firmId, w.admin.id);
        expect(await statusOf(rma.id, "X1")).toBe("in_for_service");
        expect((await rowsOf(rma.id, "X1")).filter((u) => u.details.chargeSource === "transport_challan_dispatch").map((u) => u.details.reversed)).toEqual([true]);
        expect(await lockOf(rma.id, "X1")).toBeUndefined();
        expect(await breakdown(rma.id)).toMatchObject({ serviceCharge: 0, courierCharge: 0, amountDue: 0 });
        expect((await getRma(w, rma.id)).status).toBe("in_for_service");
        await move(rma.id, "X1", "in_house_repair");
        expect(await statusOf(rma.id, "X1")).toBe("in_house_repair");
    });

    knownGap("a unit replaced while it was away and then taken off the sent challan no longer carries that challan's courier share", async () => {
        const rma = await rmaOf(["W1", "W2"]);
        const challan = await makeChallan([line(rma, "W1"), line(rma, "W2")]);
        await send(challan.id, { mode: "courier", courierName: "DTDC", docketNumber: "D-100", totalCourierCharge: 60 });
        await replaceSameDay(w, rma.id, "W1", "N1");
        expect((await breakdown(rma.id)).courierCharge).toBe(60);

        await editLines(challan.id, [line(rma, "W2")]);
        expect((await challanDoc(challan.id)).items.map((i: any) => i.serialNumber)).toEqual(["W2"]);
        expect(await statusOf(rma.id, "W1")).toBe("same_day_replacement"); // a replacement is final: only the trip is taken back
        expect(await lockOf(rma.id, "W1")).toBeUndefined();
        expect(await openCycles(rma.id)).toBe(1); // W2's
        const bill = await breakdown(rma.id);
        return () => expect(bill.courierCharge).toBe(30);
    });

    knownGap("deleting a sent challan takes back the courier share it posted on a unit that was already replaced", async () => {
        const rma = await rmaOf(["P1"]);
        await replaceSameDay(w, rma.id, "P1", "N2");
        const challan = await makeChallan([line(rma, "P1", "same_day_replacement")]);
        await send(challan.id, { mode: "courier", courierName: "DTDC", docketNumber: "D-100", totalCourierCharge: 80 });
        // The share of a unit that was already replaced is borne by the company, not billed to the customer.
        expect(await breakdown(rma.id)).toMatchObject({ courierCharge: 0, companyBorne: 80 });

        await (await tc()).deleteTransportChallan(challan.id, w.firmId, w.admin.id);
        expect(await challanDoc(challan.id)).toBeNull();
        expect(await statusOf(rma.id, "P1")).toBe("same_day_replacement");
        expect(await openCycles(rma.id)).toBe(0);
        const bill = await breakdown(rma.id);
        return () => expect(bill).toMatchObject({ courierCharge: 0, companyBorne: 0 });
    });
});

describe("8. undo and the challan", () => {
    it("a send or a receive made by a challan is not undone from the service request", async () => {
        const rma = await rmaOf(["X1"]);
        const challan = await makeChallan([line(rma, "X1")]);
        await send(challan.id, { mode: "courier", courierName: "DTDC", docketNumber: "D-100", totalCourierCharge: 25 });
        let before = await snapshot(rma.id);

        const sent = await rejects(undo(rma.id, "X1"));
        expect(sent.status).toBe(409);
        expect(sent.message).toBe(`X1 was sent on transport challan ${challan.number}. Receive it on the challan; a sent challan is not undone here.`);
        expect(await snapshot(rma.id)).toBe(before);
        expect(await statusOf(rma.id, "X1")).toBe("gone_for_service");

        await receive(challan.id, ["X1"], { repairCost: "300" });
        before = await snapshot(rma.id);
        const received = await rejects(undo(rma.id, "X1"));
        expect(received.status).toBe(409);
        expect(received.message).toBe(`X1 was received on transport challan ${challan.number}. Undo the receive on the challan.`);
        expect(await snapshot(rma.id)).toBe(before);
        expect(await statusOf(rma.id, "X1")).toBe("back_from_service");
    });

    it("a manual change made before the unit went on an unsent challan is not undone while it is on the challan", async () => {
        const rma = await rmaOf(["X1"]);
        await move(rma.id, "X1", "in_house_repair");
        const challan = await makeChallan([line(rma, "X1")]);
        const locked = await rejects(undo(rma.id, "X1", "employee"));
        expect(locked.status).toBe(409);
        expect(locked.message).toBe(`X1 is on transport challan ${challan.number}, which has not been sent yet. Send the challan, or remove the unit from it, first.`);
        expect(await statusOf(rma.id, "X1")).toBe("in_house_repair");

        // Off the challan again, the same undo goes through.
        await (await tc()).deleteTransportChallan(challan.id, w.firmId, w.admin.id);
        expect(await undo(rma.id, "X1", "employee")).toEqual({ serialNumber: "X1", undoneStatus: "in_house_repair", restoredStatus: "in_for_service", reopened: false });
        expect(await statusOf(rma.id, "X1")).toBe("in_for_service");
    });

    it("reversing the receive on the challan puts the unit back to gone_for_service and locks it again; it can then be received again", async () => {
        const rma = await rmaOf(["X1"]);
        const challan = await makeChallan([line(rma, "X1")]);
        await send(challan.id, { mode: "courier", courierName: "DTDC", docketNumber: "D-100", totalCourierCharge: 25 });
        await receive(challan.id, ["X1"], { repairCost: "300", logistics: { mode: "courier", courierName: "BlueDart", docketNumber: "B-7", totalCourierCharge: 15 } });
        expect(await breakdown(rma.id)).toMatchObject({ serviceCharge: 300, courierCharge: 40 });
        expect(await lockOf(rma.id, "X1")).toBeUndefined();

        await (await tc()).reverseReceivedTransportChallanItem({ firmId: w.firmId, userId: w.admin.id, challanId: challan.id, serialNumber: "X1", reason: "Wrong unit scanned" });
        expect(await statusOf(rma.id, "X1")).toBe("gone_for_service");
        expect((await getRma(w, rma.id)).status).toBe("gone_for_service");
        expect((await lastRow(rma.id, "X1", "back_from_service")).details).toMatchObject({ reversed: true, voided: true, reversalReason: "Wrong unit scanned" });
        expect((await lastRow(rma.id, "X1", "gone_for_service")).details).toMatchObject({ from: "back_from_service", to: "gone_for_service", reversalReason: "Wrong unit scanned" });
        expect((await challanDoc(challan.id)).status).toBe("sent");
        expect((await challanDoc(challan.id)).items[0].received).toBe(false);
        // The receive's charges are gone; the dispatch share still counts.
        expect(await breakdown(rma.id)).toMatchObject({ serviceCharge: 0, courierCharge: 25, amountDue: 25 });

        // Out again, so locked again: the RMA cannot mark it back, close it or undo the send.
        expect(await lockOf(rma.id, "X1")).toEqual({ challanNumber: challan.number, challanId: challan.id, sent: true });
        const manual = await rejects(move(rma.id, "X1", "back_from_service"));
        expect(manual.status).toBe(409);
        expect(manual.message).toBe(`X1 is out on transport challan ${challan.number}. Receive it on the challan first, then update it here.`);
        const undone = await rejects(undo(rma.id, "X1"));
        expect(undone.status).toBe(409);
        expect(undone.message).toMatch(new RegExp(`transport challan ${challan.number}`));
        expect(await statusOf(rma.id, "X1")).toBe("gone_for_service");

        await receive(challan.id, ["X1"], { repairCost: "120", logistics: { mode: "courier", courierName: "BlueDart", docketNumber: "B-8", totalCourierCharge: 10 } });
        expect(await statusOf(rma.id, "X1")).toBe("back_from_service");
        const live = (await rowsOf(rma.id, "X1")).filter((u) => u.status === "back_from_service" && !u.details.reversed);
        expect(live).toHaveLength(1);
        expect(live[0].details).toMatchObject({ from: "gone_for_service", to: "back_from_service", chargeSource: "transport_challan_receive", repairCost: 120, inboundCourierCharge: 10, inboundDocketNumber: "B-8" });
        expect(await breakdown(rma.id)).toMatchObject({ serviceCharge: 120, courierCharge: 35, amountDue: 155 });
        expect(await lockOf(rma.id, "X1")).toBeUndefined();
        expect((await challanDoc(challan.id)).status).toBe("fully_received");

        await finish(rma.id, "X1", "closed", { resolution: "repaired" });
        expect(await statusOf(rma.id, "X1")).toBe("closed");
    });
});

describe("9. the manual path is still whole", () => {
    it("a unit sent by hand is not locked, is marked back by hand and closed", async () => {
        const rma = await rmaOf(["M1", "M2"]);
        await move(rma.id, "M1", "gone_for_service", { serviceCenterSource: "registered", serviceCenterId: center.toString(), serviceCenterName: "Zoel India", dispatchMode: "courier", courierName: "DTDC", docketNumber: "D-9", outboundCourierCharge: 70 });
        expect(await statusOf(rma.id, "M1")).toBe("gone_for_service");
        expect((await lastRow(rma.id, "M1", "gone_for_service")).details).toMatchObject({ item: "M1", from: "in_for_service", to: "gone_for_service", serviceCenterId: center.toString(), serviceCenterName: "Zoel India", courierName: "DTDC", docketNumber: "D-9", outboundCourierCharge: 70 });
        expect((await lastRow(rma.id, "M1", "gone_for_service")).details.chargeSource).toBeUndefined();

        expect(await lockOf(rma.id, "M1")).toBeUndefined();
        expect((await (await sr()).getChallanLocks(w.db, w.firmId, [new ObjectId(rma.id)])).size).toBe(0);
        expect(await w.db.collection("repairCycles").countDocuments()).toBe(0);

        // The rules still hold by hand: it cannot be closed while it is out, or be marked gone twice.
        await plantOtp(rma.id, ["M1"]);
        const close = await rejects(move(rma.id, "M1", "closed", { resolution: "repaired" }, OTP));
        expect(close.status).toBe(409);
        // The refusal goes on to list where the unit can go; only its first sentence is pinned here.
        expect(close.message).toMatch(/^M1: A unit that is Gone for Service cannot be moved to Closed\./);
        const twice = await rejects(move(rma.id, "M1", "gone_for_service", { serviceCenterName: "Zoel India" }));
        expect(twice.status).toBe(409);
        expect(twice.message).toMatch(/already Gone for Service/);
        expect((await getRma(w, rma.id)).pendingOtp).toMatchObject({ code: OTP, attempts: 0 });

        await move(rma.id, "M1", "back_from_service", { serviceChargeOnReturn: 300, inboundCourierCharge: 30, inboundDocketNumber: "B-1" });
        expect(await statusOf(rma.id, "M1")).toBe("back_from_service");
        expect((await lastRow(rma.id, "M1", "back_from_service")).details).toMatchObject({ from: "gone_for_service", to: "back_from_service", serviceChargeOnReturn: 300, inboundCourierCharge: 30 });

        await move(rma.id, "M1", "closed", { resolution: "repaired" }, OTP);
        expect(await statusOf(rma.id, "M1")).toBe("closed");
        expect((await lastRow(rma.id, "M1", "closed")).details).toMatchObject({ from: "back_from_service", to: "closed" });
        expect((await rowsOf(rma.id, "M1")).map((u) => u.status)).toEqual(["gone_for_service", "back_from_service", "closed"]);
        expect(await breakdown(rma.id)).toMatchObject({ serviceCharge: 300, courierCharge: 100, amountDue: 400, balanceDue: 400 });
        expect(await statusOf(rma.id, "M2")).toBe("in_for_service");
    });

    it("a manual send can be undone by hand (no challan involved), and the unit can then go on a challan", async () => {
        const rma = await rmaOf(["M1"]);
        await move(rma.id, "M1", "gone_for_service", { serviceCenterName: "Zoel India", outboundCourierCharge: 70 });
        await expect(makeChallan([line(rma, "M1")])).rejects.toThrow(/already marked Gone for Service/);

        expect(await undo(rma.id, "M1", "employee")).toEqual({ serialNumber: "M1", undoneStatus: "gone_for_service", restoredStatus: "in_for_service", reopened: false });
        expect(await statusOf(rma.id, "M1")).toBe("in_for_service");
        expect((await breakdown(rma.id)).courierCharge).toBe(0);

        const challan = await makeChallan([line(rma, "M1")]);
        await send(challan.id);
        expect(await statusOf(rma.id, "M1")).toBe("gone_for_service");
        expect(await lockOf(rma.id, "M1")).toMatchObject({ challanNumber: challan.number, sent: true });
    });
});

describe("10. reopening a replaced unit", () => {
    it("is refused with 409 naming the challan once its faulty unit has been put on a transport challan", async () => {
        const rma = await rmaOf(["Z1"]);
        await replaceSameDay(w, rma.id, "Z1", "N9");
        await new Promise((resolve) => setTimeout(resolve, 15)); // the challan is made after the replacement, not in the same millisecond
        const challan = await makeChallan([line(rma, "Z1", "same_day_replacement")]);
        const before = await snapshot(rma.id);

        const open = await rejects(undo(rma.id, "Z1", "firmAdmin", "Customer wants the old unit back"));
        expect(open.status).toBe(409);
        expect(open.message).toBe(`Z1 has since been put on transport challan ${challan.number}, so this status can no longer be undone.`);
        expect(await snapshot(rma.id)).toBe(before);

        // Still refused once the unit is out, and after it has come back into replacement stock.
        await send(challan.id);
        expect((await rejects(undo(rma.id, "Z1"))).status).toBe(409);
        await receive(challan.id, ["Z1"]);
        expect(await stockOf(rma.id, "Z1")).toMatchObject({ serialNumber: "Z1", status: "available" });
        const after = await rejects(undo(rma.id, "Z1"));
        expect(after.status).toBe(409);
        expect(after.message).toMatch(new RegExp(`put on transport challan ${challan.number}`));
        expect(await statusOf(rma.id, "Z1")).toBe("same_day_replacement");
        expect((await lastRow(rma.id, "Z1", "same_day_replacement")).details.reversed).toBeUndefined();
    });

    it("without a challan a firm admin can reopen it, and an employee cannot", async () => {
        const rma = await rmaOf(["Z1"]);
        await replaceSameDay(w, rma.id, "Z1", "N9");
        const employee = await rejects(undo(rma.id, "Z1", "employee"));
        expect(employee.status).toBe(403);
        expect(await statusOf(rma.id, "Z1")).toBe("same_day_replacement");

        expect(await undo(rma.id, "Z1", "firmAdmin")).toEqual({ serialNumber: "Z1", undoneStatus: "same_day_replacement", restoredStatus: "in_for_service", reopened: true });
        expect(await statusOf(rma.id, "Z1")).toBe("in_for_service");
        expect((await lastRow(rma.id, "Z1", "same_day_replacement")).details).toMatchObject({ reversed: true, voided: true });
    });

    it("a replacement given while the unit is away can be reopened by a firm admin: the unit is out on the challan again", async () => {
        const rma = await rmaOf(["Z1"]);
        const challan = await makeChallan([line(rma, "Z1")]);
        await send(challan.id);
        await replaceSameDay(w, rma.id, "Z1", "N9");
        expect((await rejects(undo(rma.id, "Z1", "employee"))).status).toBe(403);

        expect(await undo(rma.id, "Z1", "firmAdmin")).toEqual({ serialNumber: "Z1", undoneStatus: "same_day_replacement", restoredStatus: "gone_for_service", reopened: true });
        expect(await statusOf(rma.id, "Z1")).toBe("gone_for_service");
        expect((await getRma(w, rma.id)).status).toBe("gone_for_service");
        expect(await lockOf(rma.id, "Z1")).toEqual({ challanNumber: challan.number, challanId: challan.id, sent: true });
        const manual = await rejects(move(rma.id, "Z1", "back_from_service"));
        expect(manual.status).toBe(409);
        expect(manual.message).toBe(`Z1 is out on transport challan ${challan.number}. Receive it on the challan first, then update it here.`);

        // No longer a replacement: the unit comes back to the customer's job, not into replacement stock.
        await receive(challan.id, ["Z1"]);
        expect(await statusOf(rma.id, "Z1")).toBe("back_from_service");
        expect(await stockOf(rma.id, "Z1")).toBeNull();
    });

    knownGap("a unit replaced while away and since received into replacement stock is not reopened into a live unit as well", async () => {
        const rma = await rmaOf(["Z1"]);
        const challan = await makeChallan([line(rma, "Z1")]);
        await send(challan.id);
        await replaceSameDay(w, rma.id, "Z1", "N9");
        await receive(challan.id, ["Z1"]);
        expect(await statusOf(rma.id, "Z1")).toBe("same_day_replacement");
        expect(await stockOf(rma.id, "Z1")).toMatchObject({ serialNumber: "Z1", status: "available" });
        expect(await lockOf(rma.id, "Z1")).toBeUndefined();

        const result = await undo(rma.id, "Z1", "firmAdmin").then((done) => `reopened to ${done.restoredStatus}`, (error) => `refused ${error.status}`);
        const unit = await statusOf(rma.id, "Z1");
        const inStock = (await stockOf(rma.id, "Z1"))?.status ?? "not in stock";
        // Either the reopen is refused, or the unit leaves replacement stock: never a live unit that is also on the shelf.
        return () => expect({ result, liveOnRma: unit !== "same_day_replacement", inStock }).not.toMatchObject({ liveOnRma: true, inStock: "available" });
    });
});

describe("11. a replacement stock unit remembers where it came from", () => {
    it("a unit with no origin is released without the RMA link: nothing is stored as null, and only the RMA that took it can release it", async () => {
        const rma = await rmaOf(["B1"]);
        const other = await rmaOf(["C1"]);
        const id = (await plainStock("STK-1")).toString();
        const svc = await stockSvc();

        const used: any = await svc.markReplacementStockAsUsed(id, w.firmId, rma.id, "B1");
        expect(used).toMatchObject({ status: "used", originalSerialNumber: "B1" });
        expect(String(used.serviceRequestId)).toBe(rma.id);
        expect(used.usedAt).toBeInstanceOf(Date);
        expect("origin" in used).toBe(false);
        // Taken once: a second RMA cannot take the same unit.
        expect(await svc.markReplacementStockAsUsed(id, w.firmId, other.id, "C1")).toBeNull();

        expect(await svc.releaseReplacementStockFromRma(id, w.firmId, other.id)).toBe(false);
        expect(await stockById(id)).toMatchObject({ status: "used", originalSerialNumber: "B1" });

        expect(await svc.releaseReplacementStockFromRma(id, w.firmId, rma.id)).toBe(true);
        const released = await stockById(id);
        expect(released).toMatchObject({ status: "available", serialNumber: "STK-1", currentChallanId: null });
        for (const key of ["serviceRequestId", "originalSerialNumber", "usedAt", "origin"]) expect(key in released).toBe(false);
        expect(await svc.releaseReplacementStockFromRma(id, w.firmId, rma.id)).toBe(false);

        // A serial is stored as typed, also when it starts with "$".
        const odd: any = await svc.markReplacementStockAsUsed(id, w.firmId, rma.id, "$serialNumber");
        expect(odd.originalSerialNumber).toBe("$serialNumber");
    });

    it("a returned faulty unit taken as a replacement and then released goes back to the RMA and serial it came from, so its receive can still be reversed", async () => {
        const rmaA = await rmaOf(["R1001"]);
        const challan = await makeChallan([line(rmaA, "R1001")]);
        await send(challan.id);
        await replaceSameDay(w, rmaA.id, "R1001", "N1");
        await receive(challan.id, ["R1001"]);
        const returned = await stockOf(rmaA.id, "R1001");
        expect(returned).toMatchObject({ serialNumber: "R1001", status: "available", originalSerialNumber: "R1001" });
        const id = String(returned._id);

        // RMA B takes it as a replacement, and the save then fails: the unit is released.
        const rmaB = await rmaOf(["B1"]);
        const svc = await stockSvc();
        const used: any = await svc.markReplacementStockAsUsed(id, w.firmId, rmaB.id, "B1");
        expect(used).toMatchObject({ status: "used", originalSerialNumber: "B1", origin: { originalSerialNumber: "R1001" } });
        expect(String(used.serviceRequestId)).toBe(rmaB.id);
        expect(String(used.origin.serviceRequestId)).toBe(rmaA.id);

        expect(await svc.releaseReplacementStockFromRma(id, w.firmId, rmaB.id)).toBe(true);
        const back = await stockById(id);
        expect(back).toMatchObject({ status: "available", serialNumber: "R1001", originalSerialNumber: "R1001", repairCycleCount: 1 });
        expect(String(back.serviceRequestId)).toBe(rmaA.id);
        expect("origin" in back).toBe(false);
        expect("usedAt" in back).toBe(false);

        // The receive that stocked it still finds it: reversed, the unit leaves the shelf, and it can be received again.
        await reverse(challan.id, "R1001");
        expect(await stockById(id)).toBeNull();
        expect(await openCycles(rmaA.id)).toBe(1);
        await receive(challan.id, ["R1001"]);
        expect(await stockOf(rmaA.id, "R1001")).toMatchObject({ serialNumber: "R1001", status: "available", repairCycleCount: 1 });
        expect((await challanDoc(challan.id)).status).toBe("fully_received");
    });

    it("the release takes part in the caller's transaction: rolled back with it, saved with it", async () => {
        const rma = await rmaOf(["B1"]);
        const id = (await plainStock("STK-1")).toString();
        const svc = await stockSvc();
        await svc.markReplacementStockAsUsed(id, w.firmId, rma.id, "B1");

        const { client } = await connectToDatabase();
        const session = client.startSession();
        try {
            await expect(
                session.withTransaction(async () => {
                    expect(await svc.releaseReplacementStockFromRma(id, w.firmId, rma.id, session)).toBe(true);
                    throw new Error("the save failed");
                })
            ).rejects.toThrow("the save failed");
            expect(await stockById(id)).toMatchObject({ status: "used", originalSerialNumber: "B1" });

            await session.withTransaction(async () => {
                await svc.releaseReplacementStockFromRma(id, w.firmId, rma.id, session);
            });
            expect((await stockById(id)).status).toBe("available");
        } finally {
            await session.endSession();
        }
    });
});

describe("12. the challan stock list and replacements that were taken back", () => {
    it("shows the serial the customer holds now, not the one of a replacement that was reopened; a search by the undone serial finds nothing", async () => {
        const rma = await rmaOf(["L1"]);
        await replaceSameDay(w, rma.id, "L1", "TYPO-9");
        await undo(rma.id, "L1", "firmAdmin", "Wrong serial typed");
        await replaceSameDay(w, rma.id, "L1", "REAL-9");
        expect((await rowsOf(rma.id, "L1")).filter((u) => u.status === "same_day_replacement").map((u) => [u.details.replacements[0].newSerial, u.details.reversed === true])).toEqual([["TYPO-9", true], ["REAL-9", false]]);

        const listed = (await (await tc()).getServiceStock(w.firmId)).filter((i: any) => i.serialNumber === "L1");
        expect(listed).toHaveLength(1);
        expect(listed[0]).toMatchObject({ source: "service_request", status: "same_day_replacement", customerNewSerial: "REAL-9" });

        expect((await (await tc()).getServiceStock(w.firmId, "REAL-9")).map((i: any) => [i.serialNumber, i.customerNewSerial])).toEqual([["L1", "REAL-9"]]);
        expect(await (await tc()).getServiceStock(w.firmId, "TYPO-9")).toEqual([]);
    });

    it("a unit whose replacement was reopened and which was then repaired and closed is not offered; the list and the challan agree", async () => {
        const rma = await rmaOf(["Q1", "Q2"]);
        await replaceSameDay(w, rma.id, "Q1", "NEWQ");
        await undo(rma.id, "Q1", "firmAdmin", "Customer kept the old unit");
        await move(rma.id, "Q1", "in_house_repair");
        await finish(rma.id, "Q1", "closed", { resolution: "repaired" });
        expect(await statusOf(rma.id, "Q1")).toBe("closed");

        expect((await (await tc()).getServiceStock(w.firmId)).map((i: any) => i.serialNumber)).toEqual(["Q2"]);
        await expect(makeChallan([line(rma, "Q1")])).rejects.toThrow("Q1 is Closed and cannot be sent to a service center.");
    });

    it("an older unit closed as replaced is still offered with the customer's serial, until that close is marked undone (also as the text \"true\")", async () => {
        const rma = await rmaOf(["K1"]);
        const rowId = await byHandBeforeTheLock(rma.id, "K1", "closed", { resolution: "replaced", closedAsReplaced: true, replacements: [{ oldSerial: "K1", newSerial: "NEWK" }] });
        const offered = await (await tc()).getServiceStock(w.firmId);
        expect(offered.map((i: any) => [i.serialNumber, i.status, i.customerNewSerial])).toEqual([["K1", "closed", "NEWK"]]);

        // The history form saves flags back as text.
        await w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rma.id), "statusUpdates._id": new ObjectId(rowId) }, { $set: { "statusUpdates.$.details.reversed": "true" } });
        expect(await (await tc()).getServiceStock(w.firmId)).toEqual([]);
        await expect(makeChallan([line(rma, "K1")])).rejects.toThrow("K1 is Closed and cannot be sent to a service center.");

        await w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rma.id), "statusUpdates._id": new ObjectId(rowId) }, { $set: { "statusUpdates.$.details.reversed": false, "statusUpdates.$.details.voided": true } });
        expect(await (await tc()).getServiceStock(w.firmId)).toEqual([]);
    });
});

describe("13. taking a unit off a sent challan", () => {
    it("a closed, paid RMA keeps its bill when a line is removed from the old challan and when the challan is deleted", async () => {
        const rma = await rmaOf(["A1001", "A1002"]);
        const challan = await makeChallan([line(rma, "A1001"), line(rma, "A1002")]);
        await send(challan.id, { mode: "courier", courierName: "DTDC", docketNumber: "D-100", totalCourierCharge: 100 });
        // Before the lock existed staff brought the units back and closed them from the RMA; the lines were never received.
        for (const serial of ["A1001", "A1002"]) {
            await byHandBeforeTheLock(rma.id, serial, "back_from_service", { serviceChargeOnReturn: 300, inboundCourierCharge: 40 });
            await byHandBeforeTheLock(rma.id, serial, "closed", { resolution: "repaired" });
        }
        await w.db.collection("serviceRequests").updateOne(
            { _id: new ObjectId(rma.id) },
            { $set: { status: "closed", payments: [{ _id: new ObjectId(), amount: 780, paymentMode: "cash", collectedAt: new Date() }] } }
        );
        const paid = await breakdown(rma.id);
        expect(paid).toMatchObject({ serviceCharge: 600, courierCharge: 180, amountDue: 780, amountCollected: 780, balanceDue: 0 });
        const historyBefore = (await getRma(w, rma.id)).statusUpdates.map((u: any) => [String(u._id), u.status, u.details]);
        expect(await openCycles(rma.id)).toBe(2);
        const leftNote = `Taken off transport challan ${challan.number}. Charges already recorded were left as they were.`;

        await editLines(challan.id, [line(rma, "A1001")]);
        expect((await challanDoc(challan.id)).items.map((i: any) => i.serialNumber)).toEqual(["A1001"]);
        expect(await breakdown(rma.id)).toEqual(paid);
        expect(await statusesOf(rma.id)).toEqual(["closed", "closed"]);
        const dispatch = await lastRow(rma.id, "A1002", "gone_for_service");
        expect(dispatch.details).toMatchObject({ chargeSource: "transport_challan_dispatch", challanNumber: challan.number, outboundCourierCharge: 50 });
        expect(dispatch.details.reversed).toBeUndefined();
        expect(dispatch.details.voided).toBeUndefined();
        const note = (await rowsOf(rma.id, "A1002")).at(-1);
        expect(note.status).toBe("informationUpdated");
        expect(note.details.note).toBe(leftNote);
        // The unit is free of the challan.
        expect(await lockOf(rma.id, "A1002")).toBeUndefined();
        expect(await openCycles(rma.id)).toBe(1);

        await removeChallan(challan.id);
        expect(await challanDoc(challan.id)).toBeNull();
        expect(await breakdown(rma.id)).toEqual(paid);
        expect(await openCycles(rma.id)).toBe(0);
        const after = await getRma(w, rma.id);
        expect(after.status).toBe("closed");
        expect(after.payments).toHaveLength(1);
        // Every row that was there is as it was; the only additions are the two notes.
        expect(after.statusUpdates.slice(0, historyBefore.length).map((u: any) => [String(u._id), u.status, u.details])).toEqual(historyBefore);
        expect(after.statusUpdates.slice(historyBefore.length).map((u: any) => [u.status, u.details.item, u.details.note])).toEqual([
            ["informationUpdated", "A1002", leftNote],
            ["informationUpdated", "A1001", leftNote],
        ]);
    });

    it("a unit brought back by hand and not closed yet also keeps its dispatch row and courier share, and is free to be closed", async () => {
        const rma = await rmaOf(["B1", "B2"]);
        const challan = await makeChallan([line(rma, "B1"), line(rma, "B2")]);
        await send(challan.id, { mode: "courier", courierName: "DTDC", docketNumber: "D-100", totalCourierCharge: 60 });
        await byHandBeforeTheLock(rma.id, "B1", "back_from_service", { serviceChargeOnReturn: 200 });
        const before = await breakdown(rma.id);
        expect(before).toMatchObject({ serviceCharge: 200, courierCharge: 60, amountDue: 260 });
        expect(await lockOf(rma.id, "B1")).toMatchObject({ challanNumber: challan.number, sent: true });

        await editLines(challan.id, [line(rma, "B2")]);
        expect(await statusOf(rma.id, "B1")).toBe("back_from_service");
        expect(await breakdown(rma.id)).toEqual(before);
        expect((await lastRow(rma.id, "B1", "gone_for_service")).details.reversed).toBeUndefined();
        expect((await rowsOf(rma.id, "B1")).at(-1).details.note).toBe(`Taken off transport challan ${challan.number}. Charges already recorded were left as they were.`);
        expect(await lockOf(rma.id, "B1")).toBeUndefined();

        await finish(rma.id, "B1", "closed", { resolution: "repaired" });
        expect(await statusOf(rma.id, "B1")).toBe("closed");
        // The unit that stayed on the challan is untouched.
        expect(await statusOf(rma.id, "B2")).toBe("gone_for_service");
        expect(await lockOf(rma.id, "B2")).toMatchObject({ sent: true });
    });

    it("a unit that was already final when the challan was sent, and has not moved since, loses only the courier share the challan posted", async () => {
        const rma = await rmaOf(["K1"]);
        // An older RMA kept a replaced unit as "closed"; its faulty unit is sent to the service center later.
        await byHandBeforeTheLock(rma.id, "K1", "closed", { resolution: "replaced", closedAsReplaced: true, replacements: [{ oldSerial: "K1", newSerial: "NEWK" }], customerPayableCharge: 250 });
        const challan = await makeChallan([line(rma, "K1", "closed")]);
        await send(challan.id, { mode: "courier", courierName: "DTDC", docketNumber: "D-100", totalCourierCharge: 80 });
        expect(await statusOf(rma.id, "K1")).toBe("closed");
        // The unit was already final: the courier share is recorded as borne by the company, and the bill stays 250.
        expect(await breakdown(rma.id)).toMatchObject({ serviceCharge: 250, courierCharge: 0, amountDue: 250, companyBorne: 80 });

        await removeChallan(challan.id);
        expect(await statusOf(rma.id, "K1")).toBe("closed");
        const share = (await rowsOf(rma.id, "K1")).find((u) => u.status === "informationUpdated" && u.details.chargeSource === "transport_challan_dispatch");
        expect(share.details).toMatchObject({ challanNumber: challan.number, outboundCourierCharge: 80, chargeTo: "company", reversed: true, voided: true });
        expect(await breakdown(rma.id)).toMatchObject({ serviceCharge: 250, courierCharge: 0, amountDue: 250, companyBorne: 0 });
        expect((await rowsOf(rma.id, "K1")).some((u) => String(u.details.note || "").startsWith("Taken off transport challan"))).toBe(false);
        expect(await openCycles(rma.id)).toBe(0);
    });

    it("units that share a placeholder serial all come back when their sent challan is deleted", async () => {
        const rma = await rmaOf(["NA", "NA"]);
        const challan = await makeChallan([line(rma, "NA")]);
        await send(challan.id, { mode: "courier", courierName: "DTDC", docketNumber: "D-100", totalCourierCharge: 40 });
        expect(await statusesOf(rma.id)).toEqual(["gone_for_service", "gone_for_service"]);
        expect((await breakdown(rma.id)).courierCharge).toBe(40);

        await removeChallan(challan.id);
        expect(await statusesOf(rma.id)).toEqual(["in_for_service", "in_for_service"]);
        expect((await getRma(w, rma.id)).status).toBe("in_for_service");
        expect((await lastRow(rma.id, "NA", "gone_for_service")).details).toMatchObject({ reversed: true, voided: true, challanNumber: challan.number });
        expect(await openCycles(rma.id)).toBe(0);
        expect((await breakdown(rma.id)).courierCharge).toBe(0);

        // Not stuck: they move on from the service request, and can go on another challan.
        await move(rma.id, "NA", "in_house_repair");
        expect(await statusesOf(rma.id)).toEqual(["in_house_repair", "in_house_repair"]);
        const again = await makeChallan([line(rma, "NA")]);
        await send(again.id);
        expect(await statusesOf(rma.id)).toEqual(["gone_for_service", "gone_for_service"]);
    });

    it("units that share a placeholder serial all come back when their line is removed from a sent challan", async () => {
        const rma = await rmaOf(["NA", "NA", "K9"]);
        const challan = await makeChallan([line(rma, "NA"), line(rma, "K9")]);
        await send(challan.id);
        expect(await statusesOf(rma.id)).toEqual(["gone_for_service", "gone_for_service", "gone_for_service"]);

        await editLines(challan.id, [line(rma, "K9")]);
        expect(await statusesOf(rma.id)).toEqual(["in_for_service", "in_for_service", "gone_for_service"]);
        expect((await lastRow(rma.id, "NA", "gone_for_service")).details).toMatchObject({ reversed: true, voided: true });
        expect(await openCycles(rma.id)).toBe(1);
    });
});

describe("14. receiving a unit that staff had already marked Back from Service by hand", () => {
    /** A1001 went out on a challan with a Rs 100 courier; staff then marked it back by hand with the charges. */
    async function backByHandWhileOut() {
        const rma = await rmaOf(["A1001"]);
        const challan = await makeChallan([line(rma, "A1001")]);
        await send(challan.id, { mode: "courier", courierName: "DTDC", docketNumber: "D-100", totalCourierCharge: 100 });
        const handRowId = await byHandBeforeTheLock(rma.id, "A1001", "back_from_service", { serviceChargeOnReturn: 300, inboundCourierCharge: 80, inboundDocketNumber: "B-1", courierName: "BlueDart" });
        return { rma, challan, handRowId };
    }
    const liveBackRows = async (rmaId: string) => (await rowsOf(rmaId, "A1001")).filter((u) => u.status === "back_from_service" && !u.details.reversed);

    it("a receive left at zero carries the amounts typed by hand, so the bill is the same before and after", async () => {
        const { rma, challan, handRowId } = await backByHandWhileOut();
        const before = await breakdown(rma.id);
        expect(before).toMatchObject({ serviceCharge: 300, courierCharge: 180, amountDue: 480 });
        // The unit is locked: it has to be received on the challan before it can be closed.
        await plantOtp(rma.id, ["A1001"]);
        expect((await rejects(move(rma.id, "A1001", "closed", { resolution: "repaired" }, OTP))).status).toBe(409);

        // The receive form is left as it opens: no cost, no courier.
        await receive(challan.id, ["A1001"], { logistics: { mode: "courier", totalCourierCharge: 0 } });
        expect(await statusOf(rma.id, "A1001")).toBe("back_from_service");
        const bill = await breakdown(rma.id);
        expect({ serviceCharge: bill.serviceCharge, courierCharge: bill.courierCharge, otherCharges: bill.otherCharges, amountDue: bill.amountDue, balanceDue: bill.balanceDue })
            .toEqual({ serviceCharge: before.serviceCharge, courierCharge: before.courierCharge, otherCharges: before.otherCharges, amountDue: before.amountDue, balanceDue: before.balanceDue });
        expect(bill.returnDetails).toEqual([{ serial: "A1001", inboundDocketNumber: "B-1", courierName: "BlueDart", inboundCourierCharge: 80, serviceChargeOnReturn: 300 }]);

        // The receive row is written (the challan finds it again to reverse it) and says where its amounts came from.
        const rows = await liveBackRows(rma.id);
        expect(rows.map((u) => u.details.chargeSource ?? "by hand")).toEqual(["by hand", "transport_challan_receive"]);
        expect(rows[1].details).toMatchObject({
            from: "back_from_service", to: "back_from_service", challanNumber: challan.number, carriedFromUpdateId: handRowId,
            serviceChargeOnReturn: 300, repairCost: 300, inboundCourierCharge: 80, courierCharge: 80,
        });
        // The challan keeps what the receive form itself said.
        expect((await lineOf(challan.id, "A1001")).receiveDetails).toMatchObject({ repairCost: 0, inboundCourierCharge: 0 });

        expect(await lockOf(rma.id, "A1001")).toBeUndefined();
        await move(rma.id, "A1001", "closed", { resolution: "repaired" }, OTP);
        expect(await statusOf(rma.id, "A1001")).toBe("closed");
        expect((await breakdown(rma.id)).amountDue).toBe(480);
    });

    it("reversing that receive leaves the unit Back from Service with the hand-made row billed again; amounts typed in the next receive win", async () => {
        const { rma, challan, handRowId } = await backByHandWhileOut();
        await receive(challan.id, ["A1001"]);

        await reverse(challan.id, "A1001");
        expect(await statusOf(rma.id, "A1001")).toBe("back_from_service");
        expect((await liveBackRows(rma.id)).map((u) => String(u._id))).toEqual([handRowId]);
        expect(await breakdown(rma.id)).toMatchObject({ serviceCharge: 300, courierCharge: 180, amountDue: 480 });
        expect(await lockOf(rma.id, "A1001")).toMatchObject({ challanNumber: challan.number, sent: true });
        expect((await challanDoc(challan.id)).status).toBe("sent");

        await receive(challan.id, ["A1001"], { repairCost: "500", logistics: { mode: "courier", courierName: "Delhivery", docketNumber: "DL-5", totalCourierCharge: 50 } });
        const rows = await liveBackRows(rma.id);
        expect(rows).toHaveLength(2);
        expect(rows[1].details).toMatchObject({ chargeSource: "transport_challan_receive", serviceChargeOnReturn: 500, repairCost: 500, inboundCourierCharge: 50, courierCharge: 50, inboundDocketNumber: "DL-5", courierName: "Delhivery" });
        expect(rows[1].details.carriedFromUpdateId).toBeUndefined();
        expect(await breakdown(rma.id)).toMatchObject({ serviceCharge: 500, courierCharge: 150, amountDue: 650 });
    });

    it("each amount is carried on its own: a repair cost typed in the receive wins while the return courier left at zero is carried", async () => {
        const { rma, challan, handRowId } = await backByHandWhileOut();
        await receive(challan.id, ["A1001"], { repairCost: "500" });
        const row = (await liveBackRows(rma.id)).at(-1);
        expect(row.details).toMatchObject({ serviceChargeOnReturn: 500, repairCost: 500, inboundCourierCharge: 80, courierCharge: 80, carriedFromUpdateId: handRowId });
        expect(await breakdown(rma.id)).toMatchObject({ serviceCharge: 500, courierCharge: 180, amountDue: 680 });
    });

    it("nothing is carried from a hand-made return that is older than this challan's dispatch", async () => {
        const rma = await rmaOf(["A1001"]);
        // An earlier trip by hand, with its charges.
        await move(rma.id, "A1001", "gone_for_service", { serviceCenterName: "Zoel India" });
        await move(rma.id, "A1001", "back_from_service", { serviceChargeOnReturn: 300, inboundCourierCharge: 80 });
        const challan = await makeChallan([line(rma, "A1001")]);
        await send(challan.id);
        expect(await statusOf(rma.id, "A1001")).toBe("gone_for_service");

        await receive(challan.id, ["A1001"]);
        const row = (await liveBackRows(rma.id)).at(-1);
        expect(row.details).toMatchObject({ chargeSource: "transport_challan_receive", from: "gone_for_service", serviceChargeOnReturn: 0, inboundCourierCharge: 0 });
        expect(row.details.carriedFromUpdateId).toBeUndefined();
    });
});

describe("15. reversing the receive of a replaced unit touches only the stock record that receive wrote", () => {
    /** W1 is replaced, its faulty unit goes out on a challan and comes back into replacement stock. */
    async function replacedAndReceived(action: "repaired" | "returned_unrepaired" = "returned_unrepaired") {
        const rma = await rmaOf(["W1"]);
        await replaceSameDay(w, rma.id, "W1", "N1");
        const first = await makeChallan([line(rma, "W1", "same_day_replacement")]);
        await send(first.id);
        await receive(first.id, ["W1"], { action });
        const record = await stockOf(rma.id, "W1");
        return { rma, first, record };
    }

    it("the receive writes down the record it created", async () => {
        const { first, record } = await replacedAndReceived();
        expect(record).toMatchObject({ serialNumber: "W1", status: "unrepaired", currentChallanId: null, repairCycleCount: 1 });
        const received = (await lineOf(first.id, "W1")).receiveDetails;
        expect(String(received.stockRecordId)).toBe(String(record._id));
        expect(received.stockRecordCreated).toBe(true);
        expect(received.stockRecordBefore).toBeNull();
    });

    it("is refused with 409 when the record has since been sent again from replacement stock; nothing changes, and the other challan can still be received", async () => {
        const { rma, first, record } = await replacedAndReceived();
        const second = await makeChallan([stockLine(record)]);
        await send(second.id);
        expect(String((await stockById(record._id)).currentChallanId)).toBe(second.id);
        const rmaBefore = await snapshot(rma.id);
        const firstBefore = JSON.stringify(await challanDoc(first.id));

        const refused = await rejects(reverse(first.id, "W1"));
        expect(refused.status).toBe(409);
        expect(refused.message).toBe(`W1 has since been sent again from replacement stock on transport challan ${second.number}. Receive it or remove it there first.`);
        // The whole reversal is refused: the record, the RMA, the line and its trip are as they were.
        expect(await stockById(record._id)).toMatchObject({ serialNumber: "W1", status: "unrepaired", repairCycleCount: 1 });
        expect(String((await stockById(record._id)).currentChallanId)).toBe(second.id);
        expect(await snapshot(rma.id)).toBe(rmaBefore);
        expect(JSON.stringify(await challanDoc(first.id))).toBe(firstBefore);
        expect(await openCycles(rma.id)).toBe(0);

        await receive(second.id, ["W1"], { action: "repaired" });
        expect((await challanDoc(second.id)).status).toBe("fully_received");
        expect(await stockById(record._id)).toMatchObject({ serialNumber: "W1", status: "available", currentChallanId: null, repairCycleCount: 2 });

        // Back on the shelf after that second trip: the first receive still cannot be undone under it.
        const later = await rejects(reverse(first.id, "W1"));
        expect(later.status).toBe(409);
        expect(later.message).toBe(`W1 has since been sent again from replacement stock on transport challan ${second.number}. Undo its receive there and remove it from that challan first.`);
        expect(await stockById(record._id)).toMatchObject({ status: "available", repairCycleCount: 2 });
    });

    it("is refused with 409 when the unit has since been given to another customer; after that replacement is reopened it goes through", async () => {
        const { rma, first, record } = await replacedAndReceived("repaired");
        const other = await rmaOf(["B1"]);
        await plantOtp(other.id, ["B1"]);
        await move(other.id, "B1", "same_day_replacement", { replacementStockId: String(record._id) }, OTP);
        expect(await stockById(record._id)).toMatchObject({ status: "used", originalSerialNumber: "B1" });

        const refused = await rejects(reverse(first.id, "W1"));
        expect(refused.status).toBe(409);
        expect(refused.message).toBe(`W1 has since been given out from replacement stock as the replacement on ${other.rmaCode}. Reopen that replacement first, then undo this receive.`);
        expect(await stockById(record._id)).toMatchObject({ status: "used" });
        expect((await lineOf(first.id, "W1")).received).toBe(true);
        expect(await openCycles(rma.id)).toBe(0);

        // Reopened on the other RMA, the unit is back on the shelf under the RMA it came from.
        await undo(other.id, "B1", "firmAdmin", "Customer kept the old unit");
        const back = await stockById(record._id);
        expect(back).toMatchObject({ status: "available", originalSerialNumber: "W1" });
        expect(String(back.serviceRequestId)).toBe(rma.id);

        await reverse(first.id, "W1");
        expect(await stockById(record._id)).toBeNull();
        expect(await openCycles(rma.id)).toBe(1);
        expect((await lineOf(first.id, "W1")).received).toBe(false);
    });

    it("reversing an earlier receive that stocked nothing leaves alone the record a later trip created", async () => {
        const rma = await rmaOf(["W1"]);
        const first = await makeChallan([line(rma, "W1")]);
        await send(first.id);
        await receive(first.id, ["W1"], { action: "returned_unrepaired" });
        expect(await statusOf(rma.id, "W1")).toBe("back_from_service");
        expect(await stockOf(rma.id, "W1")).toBeNull();
        expect((await lineOf(first.id, "W1")).receiveDetails.stockRecordId).toBeUndefined();

        await replaceSameDay(w, rma.id, "W1", "N1");
        const second = await makeChallan([line(rma, "W1", "same_day_replacement")]);
        await send(second.id);
        await receive(second.id, ["W1"], { action: "repaired" });
        const record = await stockOf(rma.id, "W1");
        expect(record).toMatchObject({ serialNumber: "W1", status: "available", repairCycleCount: 1, currentChallanId: null });

        await reverse(first.id, "W1");
        expect(await stockById(record._id)).toMatchObject({ serialNumber: "W1", status: "available", repairCycleCount: 1, currentChallanId: null });
        expect(await statusOf(rma.id, "W1")).toBe("same_day_replacement");
        expect((await lineOf(first.id, "W1")).received).toBe(false);
    });

    it("a second trip is put back exactly (status, count, away on the challan); removing the line then returns the unit to the shelf", async () => {
        const { rma, record } = await replacedAndReceived("returned_unrepaired");
        const spare = await rmaOf(["S9"]);
        const second = await makeChallan([line(rma, "W1", "same_day_replacement"), line(spare, "S9")]);
        await send(second.id);
        await receive(second.id, ["W1"], { action: "repaired" });
        expect(await stockById(record._id)).toMatchObject({ status: "available", currentChallanId: null, repairCycleCount: 2 });
        const received = (await lineOf(second.id, "W1")).receiveDetails;
        expect(String(received.stockRecordId)).toBe(String(record._id));
        expect(received.stockRecordCreated).toBe(false);
        expect(received.stockRecordBefore).toEqual({ status: "unrepaired", serialNumber: "W1", repairCycleCount: 1 });

        await reverse(second.id, "W1");
        const away = await stockById(record._id);
        expect(away).toMatchObject({ serialNumber: "W1", status: "unrepaired", repairCycleCount: 1 });
        expect(String(away.currentChallanId)).toBe(second.id);
        // Away, so not offered as stock to send or to hand out.
        expect((await (await stockSvc()).getReshippableReplacementStock(w.firmId)).map((d) => d.serialNumber)).toEqual([]);

        await editLines(second.id, [line(spare, "S9")]);
        expect(await stockById(record._id)).toMatchObject({ serialNumber: "W1", status: "unrepaired", currentChallanId: null, repairCycleCount: 1 });
        expect((await (await stockSvc()).getReshippableReplacementStock(w.firmId)).map((d) => d.serialNumber)).toEqual(["W1"]);
        expect(await openCycles(rma.id)).toBe(0);
    });

    it("deleting the challan after its second trip was reversed also returns the unit to the shelf", async () => {
        const { rma, record } = await replacedAndReceived("returned_unrepaired");
        const second = await makeChallan([line(rma, "W1", "same_day_replacement")]);
        await send(second.id);
        await receive(second.id, ["W1"], { action: "repaired" });
        await reverse(second.id, "W1");
        expect(String((await stockById(record._id)).currentChallanId)).toBe(second.id);

        await removeChallan(second.id);
        expect(await stockShelf()).toEqual([["W1", "unrepaired", null, 1]]);
        expect((await (await tc()).getServiceStock(w.firmId)).filter((i: any) => i.source === "replacement_stock").map((i: any) => [i.serialNumber, i.status])).toEqual([["W1", "unrepaired"]]);
        expect(await openCycles(rma.id)).toBe(0);
    });

    describe("a receive made before the stock record was written down", () => {
        /** Takes the new fields off the line, as an older receive left it. */
        const asOlderReceive = (challanId: string) =>
            w.db.collection("transportChallans").updateOne(
                { _id: new ObjectId(challanId), "items.serialNumber": "W1" },
                { $unset: { "items.$.receiveDetails.stockRecordId": "", "items.$.receiveDetails.stockRecordCreated": "", "items.$.receiveDetails.stockRecordBefore": "" } }
            );

        it("a record that has made earlier trips is kept and marked as away, with one trip less", async () => {
            const { rma, record } = await replacedAndReceived("returned_unrepaired");
            const second = await makeChallan([line(rma, "W1", "same_day_replacement")]);
            await send(second.id);
            await receive(second.id, ["W1"], { action: "repaired" });
            await asOlderReceive(second.id);

            await reverse(second.id, "W1");
            const kept = await stockById(record._id);
            expect(kept).toMatchObject({ serialNumber: "W1", repairCycleCount: 1 });
            expect(String(kept.currentChallanId)).toBe(second.id);
            expect(await openCycles(rma.id)).toBe(1);
        });

        it("a record on its first trip is removed; a record that is no longer on the shelf is left alone", async () => {
            const { rma, first, record } = await replacedAndReceived("returned_unrepaired");
            await asOlderReceive(first.id);
            // Sent again from replacement stock meanwhile: not on the shelf, so the old reversal does not touch it.
            const second = await makeChallan([stockLine(record)]);
            await reverse(first.id, "W1");
            expect(String((await stockById(record._id)).currentChallanId)).toBe(second.id);
            expect(await stockById(record._id)).toMatchObject({ status: "unrepaired", repairCycleCount: 1 });

            await removeChallan(second.id);
            await receive(first.id, ["W1"], { action: "returned_unrepaired" });
            await asOlderReceive(first.id);
            expect(await stockShelf()).toEqual([["W1", "unrepaired", null, 2]]);
            await w.db.collection("replacementStock").updateOne({ _id: record._id }, { $set: { repairCycleCount: 1 } });
            await reverse(first.id, "W1");
            expect(await stockShelf()).toEqual([]);
            expect(await openCycles(rma.id)).toBe(1);
        });
    });

    it("removeReturnedItemFromReplacementStock: more than one trip keeps the record, one trip deletes it, and only the named record is touched", async () => {
        const svc = await stockSvc();
        const rma = await rmaOf(["W1"]);
        const challanId = new ObjectId();
        const insert = async (fields: Record<string, unknown>) =>
            (await w.db.collection("replacementStock").insertOne({ firmId: w.firmOid, productId: new ObjectId(w.productId), productName: "Split AC", modelNo: "X1", companyName: "Acme", serviceRequestId: new ObjectId(rma.id), originalSerialNumber: "W1", serialNumber: "W1", status: "available", addedAt: new Date(), currentChallanId: null, ...fields })).insertedId;
        const common = { firmId: w.firmId, serviceRequestId: new ObjectId(rma.id), originalSerialNumber: "W1", challanId };

        // Older receive (nothing written down): three trips, so kept, marked away and counted down.
        const older = await insert({ repairCycleCount: 3 });
        await svc.removeReturnedItemFromReplacementStock(common);
        expect(await stockById(older)).toMatchObject({ status: "available", repairCycleCount: 2 });
        expect(String((await stockById(older)).currentChallanId)).toBe(String(challanId));
        // Away now, so a second call finds nothing on the shelf and changes nothing.
        await svc.removeReturnedItemFromReplacementStock(common);
        expect(await stockById(older)).toMatchObject({ repairCycleCount: 2 });
        await w.db.collection("replacementStock").deleteMany({});

        // Written down, record was already there: put back as it was before, and marked away.
        const existing = await insert({ repairCycleCount: 4, status: "available", serialNumber: "W1-NEW" });
        const bystander = await insert({ repairCycleCount: 1, originalSerialNumber: "W2", serialNumber: "W2" });
        await svc.removeReturnedItemFromReplacementStock({ ...common, recorded: { stockRecordId: existing, created: false, before: { status: "unrepaired", serialNumber: "W1", repairCycleCount: 3 } } });
        expect(await stockById(existing)).toMatchObject({ status: "unrepaired", serialNumber: "W1", repairCycleCount: 3 });
        expect(String((await stockById(existing)).currentChallanId)).toBe(String(challanId));

        // Written down, record was created by the receive: deleted, whatever its count says.
        await svc.removeReturnedItemFromReplacementStock({ ...common, recorded: { stockRecordId: bystander, created: true } });
        expect(await stockById(bystander)).toBeNull();
        expect(await stockById(existing)).not.toBeNull();
    });
});

describe("16. units that share a placeholder serial, through receive and reverse", () => {
    it("a reversed receive puts every unit the receive moved back, so the line can be received again", async () => {
        const rma = await rmaOf(["NA", "NA"]);
        const challan = await makeChallan([line(rma, "NA")]);
        await send(challan.id);
        expect(await statusesOf(rma.id)).toEqual(["gone_for_service", "gone_for_service"]);
        await receive(challan.id, ["NA"], { repairCost: "100" });
        expect(await statusesOf(rma.id)).toEqual(["back_from_service", "back_from_service"]);

        await reverse(challan.id, "NA");
        expect(await statusesOf(rma.id)).toEqual(["gone_for_service", "gone_for_service"]);
        expect((await getRma(w, rma.id)).status).toBe("gone_for_service");
        expect((await challanDoc(challan.id)).status).toBe("sent");
        expect(await openCycles(rma.id)).toBe(1);

        await receive(challan.id, ["NA"], { repairCost: "120" });
        expect(await statusesOf(rma.id)).toEqual(["back_from_service", "back_from_service"]);
        expect((await challanDoc(challan.id)).status).toBe("fully_received");
        expect(await openCycles(rma.id)).toBe(0);
        expect((await rowsOf(rma.id, "NA")).filter((u) => u.status === "back_from_service").map((u) => [u.details.repairCost, u.details.reversed === true])).toEqual([[100, true], [120, false]]);
        expect((await breakdown(rma.id)).serviceCharge).toBe(120);
    });
});

describe("17. deleting a challan leaves no open trip behind", () => {
    it("a line flagged as received whose trip was never closed (older data) is freed too; a trip that was closed is kept", async () => {
        const rma = await rmaOf(["F1", "F2", "F3"]);
        const spare = await stockById(await plainStock("STK-7"));
        const challan = await makeChallan([line(rma, "F1"), line(rma, "F2"), line(rma, "F3"), stockLine(spare)]);
        await send(challan.id);
        await receive(challan.id, ["F3"]);
        // The way the old item-status route and the first data load left some lines: the flag, no details, trip still open.
        await w.db.collection("transportChallans").updateOne({ _id: new ObjectId(challan.id) }, { $set: { "items.0.received": true, "items.3.received": true } });
        expect(await openCycles(rma.id)).toBe(2);
        expect(await w.db.collection("repairCycles").countDocuments({ status: "in_transit" })).toBe(3);

        await removeChallan(challan.id);
        expect(await challanDoc(challan.id)).toBeNull();
        expect(await w.db.collection("repairCycles").countDocuments({ status: "in_transit" })).toBe(0);
        // The received trip stays on record.
        expect((await w.db.collection("repairCycles").find({}).toArray()).map((c) => [c.originalSerialNumber, c.status])).toEqual([["F3", "received"]]);
        expect(await lockOf(rma.id, "F1")).toBeUndefined();
        // The stock unit is on the shelf again, and can be sent on a new challan.
        expect(await stockById(spare._id)).toMatchObject({ status: "available", currentChallanId: null });
        const again = await makeChallan([stockLine(spare)]);
        expect((await challanDoc(again.id)).items.map((i: any) => i.serialNumber)).toEqual(["STK-7"]);
        // F2 was simply out: taken back as before.
        expect(await statusOf(rma.id, "F2")).toBe("in_for_service");
    });
});

describe("18. adding a line to an existing challan", () => {
    it("refuses a unit that cannot be sent, on an open and on a sent challan; the challan and the units are left as they were", async () => {
        const rma = await rmaOf(["H1", "J1", "G1", "C1", "H2"]);
        await finish(rma.id, "J1", "rejected_for_service", { reason: "Water damage" });
        await move(rma.id, "G1", "gone_for_service", { serviceCenterName: "Zoel India" });
        await move(rma.id, "C1", "in_house_repair");
        await finish(rma.id, "C1", "closed", { resolution: "repaired" });
        const challan = await makeChallan([line(rma, "H1")]);
        const untouched = async () => {
            expect((await challanDoc(challan.id)).items.map((i: any) => i.serialNumber)).toEqual(["H1"]);
            expect(await w.db.collection("repairCycles").countDocuments()).toBe(1);
            expect(await statusesOf(rma.id)).toEqual([expect.any(String), "rejected_for_service", "gone_for_service", "closed", "in_for_service"]);
        };

        await expect(editLines(challan.id, [line(rma, "H1"), line(rma, "J1")])).rejects.toThrow("J1 is Rejected for Service and cannot be sent to a service center.");
        await expect(editLines(challan.id, [line(rma, "H1"), line(rma, "C1")])).rejects.toThrow("C1 is Closed and cannot be sent to a service center.");
        await expect(editLines(challan.id, [line(rma, "H1"), line(rma, "G1")])).rejects.toThrow("G1 is already marked Gone for Service on its service request. Mark it Back from Service there first.");
        // One refused unit refuses the whole edit: the good unit sent with it is not added either.
        await expect(editLines(challan.id, [line(rma, "H1"), line(rma, "H2"), line(rma, "J1")])).rejects.toThrow(/J1 is Rejected for Service/);
        await untouched();
        expect(await lockOf(rma.id, "H2")).toBeUndefined();

        await send(challan.id);
        const before = await snapshot(rma.id);
        await expect(editLines(challan.id, [line(rma, "H1"), line(rma, "J1")])).rejects.toThrow("J1 is Rejected for Service and cannot be sent to a service center.");
        await expect(editLines(challan.id, [line(rma, "H1"), line(rma, "G1")])).rejects.toThrow(/G1 is already marked Gone for Service/);
        await untouched();
        expect(await snapshot(rma.id)).toBe(before);
        expect((await challanDoc(challan.id)).status).toBe("sent");

        // A unit that can be sent is still added.
        await editLines(challan.id, [line(rma, "H1"), line(rma, "H2")]);
        expect(await statusOf(rma.id, "H2")).toBe("gone_for_service");
    });
});

describe("19. what the second check found", () => {
    const COURIER_100: Logistics = { mode: "courier", courierName: "DTDC", docketNumber: "D-100", totalCourierCharge: 100 };

    it("a unit brought back by hand with charges and then replaced keeps its bill when its line is taken off the challan", async () => {
        const rma = await rmaOf(["R1", "R2"]);
        const challan = await makeChallan([line(rma, "R1"), line(rma, "R2")]);
        await send(challan.id, COURIER_100);
        // The service center returned R1 unrepaired; staff entered that by hand and then gave the customer a replacement.
        await byHandBeforeTheLock(rma.id, "R1", "back_from_service", { serviceChargeOnReturn: 300, inboundCourierCharge: 40 });
        await byHandBeforeTheLock(rma.id, "R1", "same_day_replacement", { replacements: [{ oldSerial: "R1", newSerial: "N-R1" }] });
        const before = await breakdown(rma.id);
        expect(before).toMatchObject({ serviceCharge: 300, courierCharge: 140, amountDue: 440 });

        await editLines(challan.id, [line(rma, "R2")]);
        expect(await breakdown(rma.id)).toEqual(before);
        const dispatch = await lastRow(rma.id, "R1", "gone_for_service");
        expect(dispatch.details).toMatchObject({ challanNumber: challan.number, outboundCourierCharge: 50 });
        expect(dispatch.details.reversed).toBeUndefined();
        expect((await rowsOf(rma.id, "R1")).at(-1).details.note).toBe(`Taken off transport challan ${challan.number}. Charges already recorded were left as they were.`);
        expect(await lockOf(rma.id, "R1")).toBeUndefined();

        await removeChallan(challan.id);
        // R2 was still out: it goes back and its own share goes with it. R1's bill stands.
        expect(await statusOf(rma.id, "R2")).toBe("in_for_service");
        expect(await breakdown(rma.id)).toMatchObject({ serviceCharge: 300, courierCharge: 90, amountDue: 390 });
    });

    it("a unit replaced while away after a reversed receive goes back to where it was before the challan when the challan is deleted and the replacement reopened", async () => {
        const rma = await rmaOf(["H1"]);
        await move(rma.id, "H1", "in_house_repair");
        const challan = await makeChallan([line(rma, "H1")]);
        await send(challan.id);
        await receive(challan.id, ["H1"]);
        await reverse(challan.id, "H1");
        expect(await statusOf(rma.id, "H1")).toBe("gone_for_service");
        await finish(rma.id, "H1", "same_day_replacement", { replacements: [{ oldSerial: "H1", newSerial: "N-H1" }] });
        await removeChallan(challan.id);

        const result: any = await undo(rma.id, "H1");
        expect(result).toMatchObject({ undoneStatus: "same_day_replacement", restoredStatus: "in_house_repair" });
        expect(await statusOf(rma.id, "H1")).toBe("in_house_repair");
        expect(await openCycles(rma.id)).toBe(0);
        // It is an ordinary unit again: it can go on a new challan.
        const again = await makeChallan([line(rma, "H1")]);
        await send(again.id);
        expect(await statusOf(rma.id, "H1")).toBe("gone_for_service");
    });

    it("a new unit cannot take the serial of a unit that is out on a challan", async () => {
        const rma = await rmaOf(["NA"]);
        const challan = await makeChallan([line(rma, "NA")]);
        await send(challan.id);
        const before = await snapshot(rma.id);
        const refused = await rejects(editRma(w, rma.id, [{ serial: "NA", date: "2026-02-05" }, { serial: "NA", date: "2026-02-05" }]));
        expect({ status: refused.status, message: refused.message }).toEqual({ status: 409, message: `NA is out on transport challan ${challan.number}. Give the new unit another serial number.` });
        expect(await snapshot(rma.id)).toEqual(before);
        // With its own serial the new unit is added, and the challan still receives its unit.
        await editRma(w, rma.id, [{ serial: "NA", date: "2026-02-05" }, { serial: "NB", date: "2026-02-05" }]);
        await receive(challan.id, ["NA"]);
        expect((await getRma(w, rma.id)).servicedProducts[0].items.map((i: any) => [i.serialNumber, i.status])).toEqual([["NA", "back_from_service"], ["NB", "in_for_service"]]);
    });

    it("where a second unit already shares the serial of a unit that is out, the one still In for Service can be given its own serial and the receive then works", async () => {
        const rma = await rmaOf(["NA"]);
        const challan = await makeChallan([line(rma, "NA")]);
        await send(challan.id);
        // Data from before this rule: a second unit with the same placeholder serial, added after the challan left.
        const stored = await getRma(w, rma.id);
        await w.db.collection("serviceRequests").updateOne(
            { _id: new ObjectId(rma.id) },
            { $push: { "servicedProducts.0.items": { ...stored.servicedProducts[0].items[0], status: "in_for_service" } } as any }
        );
        const jammed = await rejects(receive(challan.id, ["NA"]));
        expect(jammed.message).toContain("they are in different statuses");

        const body = rmaBody(w, [{ serial: "NA", date: "2026-02-05" }, { serial: "NB", date: "2026-02-05" }]);
        (body.servicedProducts[0].items[0] as any).previousSerialNumber = "NA";
        (body.servicedProducts[0].items[1] as any).previousSerialNumber = "NA";
        await (await sr()).updateServiceRequestInfo(rma.id, w.firmId, w.emp.id, body);
        expect((await getRma(w, rma.id)).servicedProducts[0].items.map((i: any) => [i.serialNumber, i.status])).toEqual([["NA", "gone_for_service"], ["NB", "in_for_service"]]);
        // The trip stays with the unit the challan holds.
        expect((await lockOf(rma.id, "NA"))?.challanNumber).toBe(challan.number);
        expect(await lockOf(rma.id, "NB")).toBeUndefined();

        await receive(challan.id, ["NA"], { repairCost: "100" });
        expect((await getRma(w, rma.id)).servicedProducts[0].items.map((i: any) => [i.serialNumber, i.status])).toEqual([["NA", "back_from_service"], ["NB", "in_for_service"]]);
        expect(await openCycles(rma.id)).toBe(0);
    });

    it("the unit the challan holds still cannot be given another serial, even when a second unit shares its serial", async () => {
        const rma = await rmaOf(["NA", "NA"]);
        const challan = await makeChallan([line(rma, "NA")]);
        await send(challan.id);
        expect(await statusesOf(rma.id)).toEqual(["gone_for_service", "gone_for_service"]);
        const body = rmaBody(w, [{ serial: "NA", date: "2026-02-05" }, { serial: "NB", date: "2026-02-05" }]);
        (body.servicedProducts[0].items[0] as any).previousSerialNumber = "NA";
        (body.servicedProducts[0].items[1] as any).previousSerialNumber = "NA";
        const refused = await rejects((await sr()).updateServiceRequestInfo(rma.id, w.firmId, w.emp.id, body));
        expect({ status: refused.status, message: refused.message }).toEqual({ status: 409, message: `NA is out on transport challan ${challan.number}. Receive it on the challan first, then correct its serial number.` });
    });

    it("swapping two serials in one save, when one has been on a challan, is refused and says how to do it", async () => {
        const rma = await rmaOf(["A1", "A2"]);
        const challan = await makeChallan([line(rma, "A2")]);
        await send(challan.id);
        await receive(challan.id, ["A2"]);
        const body = rmaBody(w, [{ serial: "A2", date: "2026-02-05" }, { serial: "A1", date: "2026-02-05" }]);
        (body.servicedProducts[0].items[0] as any).previousSerialNumber = "A1";
        (body.servicedProducts[0].items[1] as any).previousSerialNumber = "A2";
        const refused = await rejects((await sr()).updateServiceRequestInfo(rma.id, w.firmId, w.emp.id, body));
        expect(refused.status).toBe(409);
        expect(refused.message).toBe(
            `A2 has already been on transport challan ${challan.number} for this service request, so A1 cannot be given that serial number. Correct one serial number at a time; to swap two, go through a temporary serial number.`
        );
    });

    it("the reverse-receive route answers a refusal with 409, not 500, and says which replacement to reopen on the same service request", async () => {
        const rma = await rmaOf(["W1", "W2"]);
        await replaceSameDay(w, rma.id, "W1", "N1");
        const first = await makeChallan([line(rma, "W1", "same_day_replacement")]);
        await send(first.id);
        await receive(first.id, ["W1"], { action: "repaired" });
        const record = await stockOf(rma.id, "W1");
        // The returned unit is given to the same customer for their other unit.
        await plantOtp(rma.id, ["W2"]);
        await move(rma.id, "W2", "same_day_replacement", { replacementStockId: String(record._id) }, OTP);

        const { POST } = await import("@/app/api/firm-admin/transport-challans/reverse-receive/route");
        const token = await new SignJWT({ id: w.admin.id, role: w.admin.role, firmId: w.admin.firmId }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode(process.env.JWT_SECRET_KEY!));
        const call = async () => {
            const request = new NextRequest("http://localhost/x", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify({ challanId: first.id, serialNumber: "W1", reason: "Wrong cost" }) });
            const response = await (POST as any)(request, { params: Promise.resolve({}) });
            return { status: response.status as number, body: await response.json() };
        };
        expect(await call()).toEqual({ status: 409, body: expect.objectContaining({ error: "W1 has since been given out from replacement stock as a replacement on this service request. Reopen that replacement first, then undo this receive." }) });
        expect((await lineOf(first.id, "W1")).received).toBe(true);

        // Reopening that replacement frees the unit, and the receive can then be reversed.
        await undo(rma.id, "W2");
        expect((await call()).status).toBe(200);
        expect((await lineOf(first.id, "W1")).received).toBe(false);
    });
});
