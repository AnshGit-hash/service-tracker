// The side doors around the strict status rules: the single-item status route's extras, the undo and batch
// routes, every place that changes a unit's serial number, the Edit RMA form, and what the server alone may
// write on a history entry.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SignJWT } from "jose";
import { ObjectId } from "mongodb";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getCollectibleBreakdown } from "@/lib/utils/service-charges";
import { rmaReplacementSerials } from "@/lib/utils/replacement-serials";
import { challanLockMessage, challanSerialLockMessage } from "@/lib/utils/service-status-rules";
import { createRma, editRma, getRma, rejects, resetAll, rmaBody, rmaItem, seedContact, seedFirm, type Actor, type World } from "./helpers";

let w: World;
let centerId: string;
beforeEach(async () => {
    await resetAll();
    w = await seedFirm("Firm A", "off");
    const center = new ObjectId();
    await w.db.collection("service_contacts").insertOne({ _id: center, firmId: w.firmOid, name: "Zoel India", phone: "9598640640", address: "Shivpur", createdAt: new Date() });
    centerId = center.toString();
});
afterEach(() => {
    vi.restoreAllMocks();
});

const OTP = "123456";
const COURIER = { mode: "courier" as const, courierName: "DTDC", docketNumber: "D-100", totalCourierCharge: 0 };
const svc = () => import("@/lib/services/serviceRequest.service");
const challans = () => import("@/lib/services/transportChallan.service");

const rmaWith = (...serials: string[]) => createRma(w, serials.map((serial) => ({ serial, date: "2026-02-05" })));
const unitsOf = async (rmaId: string) => (await getRma(w, rmaId)).servicedProducts.flatMap((p: any) => p.items) as any[];
const statusOf = async (rmaId: string, serial: string) => (await rmaItem(w, rmaId, serial)).status as string;
const rowsOf = async (rmaId: string, serial: string) => ((await getRma(w, rmaId)).statusUpdates as any[]).filter((u) => u.details?.item === serial);
const lastRow = async (rmaId: string, serial: string) => (await rowsOf(rmaId, serial)).filter((u) => u.status !== "informationUpdated").at(-1);

async function plantOtp(rmaId: string, serials: string[]) {
    await w.db.collection("serviceRequests").updateOne(
        { _id: new ObjectId(rmaId) },
        { $set: { pendingOtp: { code: OTP, expiry: new Date(Date.now() + 600_000), generatedAt: new Date(Date.now() - 120_000), attempts: 0, resendCount: 1, serialNumbers: serials } } }
    );
}
/** One status change by hand. A final status gets the customer's OTP planted first. */
async function move(rmaId: string, serial: string, status: string, details: Record<string, any> = {}) {
    const final = ["closed", "same_day_replacement", "rejected_for_service"].includes(status);
    if (final) await plantOtp(rmaId, [serial]);
    return (await svc()).updateServiceRequestItemStatus(rmaId, serial, w.firmId, w.emp.id, status as any, details, final ? OTP : undefined, false);
}
const replace = (rmaId: string, serial: string, newSerial: string) => move(rmaId, serial, "same_day_replacement", { replacements: [{ oldSerial: serial, newSerial }] });
const undo = async (rmaId: string, serial: string, actor: { id: string; role?: string } = w.admin, reason = "Entered by mistake") =>
    (await svc()).undoLastStatusChange(rmaId, serial, w.firmId, { id: actor.id, role: actor.role }, reason);
const editEntry = async (rmaId: string, row: any, details: Record<string, any>) => (await svc()).editStatusUpdateDetails(rmaId, String(row._id), w.firmId, w.emp.id, details);
/** Marks the units of an RMA as out of warranty: what a transport challan posts for them is then billed to the customer. */
const outOfWarranty = (rmaId: string) => w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rmaId) }, { $set: { "servicedProducts.$[].items.$[].inWarranty": false } });

const line = (rma: { id: string; rmaCode: string }, serialNumber: string) => ({ serviceRequestId: rma.id, rmaCode: rma.rmaCode, customerName: "Rahul", serialNumber, productName: "Split AC", modelNo: "X1", problemDescription: "Not cooling" });
async function draftChallan(rma: { id: string; rmaCode: string }, serials: string[]) {
    const created: any = await (await challans()).createTransportChallan({ serviceCenterId: centerId, serviceCenterName: "Zoel India", items: serials.map((serial) => line(rma, serial)) }, w.firmId, w.admin.id, "Admin");
    return { id: created._id.toString() as string, number: String(created.challanNumber) };
}
async function sentChallan(rma: { id: string; rmaCode: string }, serials: string[], logistics: Record<string, any> = COURIER) {
    const challan = await draftChallan(rma, serials);
    await (await challans()).updateTransportChallanStatus(challan.id, w.firmId, "sent", w.admin.id, logistics as any);
    return challan;
}
const receive = async (challanId: string, serialNumber: string) =>
    (await challans()).receiveTransportChallanItems(w.firmId, w.emp.id, [{ originChallanId: challanId, serialNumber, action: "repaired", repairCost: "0", newSerialNumber: "", remarks: "" }], COURIER);
const reverseReceive = async (challanId: string, serialNumber: string) =>
    (await challans()).reverseReceivedTransportChallanItem({ firmId: w.firmId, userId: w.admin.id, challanId, serialNumber, reason: "Wrong unit scanned" });
const challanDoc = (challanId: string) => w.db.collection("transportChallans").findOne({ _id: new ObjectId(challanId) }) as Promise<any>;
const cyclesOf = async (rmaId: string) =>
    (await w.db.collection("repairCycles").find({ serviceRequestId: new ObjectId(rmaId) }).sort({ cycleNumber: 1 }).toArray()).map((c) => [c.originalSerialNumber, c.cycleNumber, c.status, c.challanNumber]);
const lockOf = async (rmaId: string, serial: string) =>
    (await (await svc()).getServiceRequestById(rmaId, w.firmId)).servicedProducts.flatMap((p: any) => p.items).find((i: any) => i.serialNumber === serial)?.onChallan;

/** Everything a refusal must leave alone: the RMAs, the challans, their trips and the replacement stock. */
const everything = async () =>
    JSON.stringify(await Promise.all(["serviceRequests", "transportChallans", "repairCycles", "replacementStock"].map((name) => w.db.collection(name).find({}).sort({ _id: 1 }).toArray())));
async function refused(call: () => Promise<unknown>, status: number, message: string) {
    const before = await everything();
    const error = await rejects(call());
    expect({ status: error?.status, message: error?.message }).toEqual({ status, message });
    expect(await everything()).toBe(before);
    return error;
}

const tokenOf = (actor: Actor) =>
    new SignJWT({ id: actor.id, role: actor.role, firmId: actor.firmId }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode(process.env.JWT_SECRET_KEY!));
/** Calls a route handler as this user and gives the HTTP status and the JSON body. */
async function http(handler: (request: NextRequest, context: any) => Promise<Response>, method: string, actor: Actor, params: Record<string, string>, body: unknown) {
    const request = new NextRequest("http://localhost/x", { method, headers: { "content-type": "application/json", authorization: `Bearer ${await tokenOf(actor)}` }, body: JSON.stringify(body) });
    const response = await handler(request, { params: Promise.resolve(params) });
    return { status: response.status, body: await response.json() };
}
/** The same, and nothing in the database may have changed. */
async function httpRefused(call: () => Promise<{ status: number; body: any }>, status: number, error: string) {
    const before = await everything();
    const response = await call();
    expect({ status: response.status, error: response.body.error }).toEqual({ status, error });
    expect(await everything()).toBe(before);
    return response;
}

describe("the single-item status route: a repair cost or a corrected serial sent along", () => {
    const put = async (rmaId: string, serialNumber: string, body: Record<string, any>, actor: Actor = w.emp) => {
        const { PUT } = await import("@/app/api/employee/service-requests/[id]/items/[serialNumber]/status/route");
        return http(PUT, "PUT", actor, { id: rmaId, serialNumber }, body);
    };

    it("for a unit that stays in its status they are saved without a history row; with a real change the status moves too", async () => {
        const rma = await rmaWith("A1001", "A1002");
        expect(await put(rma.id, "A1001", { status: "in_for_service", details: {}, repairCost: 450 })).toMatchObject({ status: 200 });
        expect(await rmaItem(w, rma.id, "A1001")).toMatchObject({ status: "in_for_service", serviceCharge: 450 });
        expect(await rowsOf(rma.id, "A1001")).toHaveLength(0);

        expect(await put(rma.id, "A1001", { status: "in_house_repair", details: { repairNotes: "Fan" }, repairCost: 300 })).toMatchObject({ status: 200 });
        expect(await rmaItem(w, rma.id, "A1001")).toMatchObject({ status: "in_house_repair", serviceCharge: 300 });
        expect((await rowsOf(rma.id, "A1001")).map((u) => u.status)).toEqual(["in_house_repair"]);

        // A corrected serial: the unit's history follows it, so the change can still be undone.
        expect(await put(rma.id, "A1001", { status: "in_house_repair", details: {}, replacementDetails: { newSerial: "A1001-B" } })).toMatchObject({ status: 200 });
        expect(await rmaItem(w, rma.id, "A1001")).toBeUndefined();
        expect(await rmaItem(w, rma.id, "A1001-B")).toMatchObject({ status: "in_house_repair", serviceCharge: 300 });
        expect((await rowsOf(rma.id, "A1001-B")).map((u) => u.status)).toEqual(["in_house_repair"]);
        expect(await undo(rma.id, "A1001-B", w.emp)).toMatchObject({ undoneStatus: "in_house_repair", restoredStatus: "in_for_service" });
        expect(await statusOf(rma.id, "A1002")).toBe("in_for_service");
    });

    it("a unit that is final keeps its repair cost and its serial (409): nothing is changed without the customer's OTP or a Reopen", async () => {
        const rma = await rmaWith("A1001", "A1002", "A1003");
        await move(rma.id, "A1001", "in_house_repair");
        await move(rma.id, "A1001", "closed", { resolution: "repaired", totalAmount: 500 });
        await replace(rma.id, "A1002", "B2002");
        await move(rma.id, "A1003", "rejected_for_service", { reason: "Liquid damage" });

        const final = (serial: string, label: string) => `${serial} is ${label}, which is final. Its repair cost and serial number can no longer be changed here. Reopen the unit first.`;
        await httpRefused(() => put(rma.id, "A1001", { status: "closed", details: {}, repairCost: 900 }), 409, final("A1001", "Closed"));
        await httpRefused(() => put(rma.id, "A1001", { status: "closed", details: {}, replacementDetails: { newSerial: "X9" } }), 409, final("A1001", "Closed"));
        await httpRefused(() => put(rma.id, "A1002", { status: "same_day_replacement", details: {}, repairCost: 900 }), 409, final("A1002", "Same Day Replacement"));
        await httpRefused(() => put(rma.id, "A1003", { status: "rejected_for_service", details: {}, replacementDetails: { newSerial: "X9" } }), 409, final("A1003", "Rejected for Service"));
        // A firm admin is refused as well: the way is a Reopen.
        await httpRefused(() => put(rma.id, "A1001", { status: "closed", details: {}, repairCost: 900 }, w.admin), 409, final("A1001", "Closed"));
        // Another status for a final unit is refused by the rules, and the extras with it.
        await httpRefused(() => put(rma.id, "A1001", { status: "in_house_repair", details: {}, repairCost: 900 }), 409, "A1001: The unit is Closed, which is final.");
        expect((await rmaItem(w, rma.id, "A1001")).serviceCharge).toBe(0);
    });

    it("a unit on a transport challan is left to the challan (409 with the lock message), sent or not", async () => {
        const rma = await rmaWith("A1001", "A1002");
        const sent = await sentChallan(rma, ["A1001"]);
        const draft = await draftChallan(rma, ["A1002"]);
        const sentLock = { challanNumber: sent.number, challanId: sent.id, sent: true };
        const draftLock = { challanNumber: draft.number, challanId: draft.id, sent: false };

        await httpRefused(() => put(rma.id, "A1001", { status: "gone_for_service", details: {}, repairCost: 500 }), 409, challanLockMessage("A1001", sentLock));
        await httpRefused(() => put(rma.id, "A1001", { status: "gone_for_service", details: {}, replacementDetails: { newSerial: "A1001X" } }), 409, challanSerialLockMessage("A1001", sentLock));
        await httpRefused(() => put(rma.id, "A1002", { status: "in_for_service", details: {}, repairCost: 500 }), 409, challanLockMessage("A1002", draftLock));
        await httpRefused(() => put(rma.id, "A1002", { status: "in_for_service", details: {}, replacementDetails: { newSerial: "A1002X" } }), 409, challanSerialLockMessage("A1002", draftLock));
        expect(challanSerialLockMessage("A1001", sentLock)).toBe(`A1001 is out on transport challan ${sent.number}. Receive it on the challan first, then correct its serial number.`);
        expect(challanSerialLockMessage("A1002", draftLock)).toBe(`A1002 is on transport challan ${draft.number}, which has not been sent yet. Remove it from the challan first, then correct its serial number.`);
        expect(await lockOf(rma.id, "A1001")).toEqual(sentLock);
        expect(await lockOf(rma.id, "A1002")).toEqual(draftLock);
    });

    it("a challanId in the body no longer marks a challan line received", async () => {
        const rma = await rmaWith("A1001");
        const challan = await sentChallan(rma, ["A1001"]);
        const lock = { challanNumber: challan.number, challanId: challan.id, sent: true };
        await httpRefused(() => put(rma.id, "A1001", { status: "gone_for_service", details: {}, repairCost: 100, challanId: challan.id }), 409, challanLockMessage("A1001", lock));
        await httpRefused(() => put(rma.id, "A1001", { status: "back_from_service", details: {}, challanId: challan.id }), 409, challanLockMessage("A1001", lock));
        expect((await challanDoc(challan.id)).items[0].received).not.toBe(true);
        expect(await cyclesOf(rma.id)).toEqual([["A1001", 1, "in_transit", challan.number]]);
        // The line is still received on the challan as usual.
        await receive(challan.id, "A1001");
        expect(await statusOf(rma.id, "A1001")).toBe("back_from_service");
    });

    it("extras that are refused stop the status change of the same call: nothing is saved in part and the OTP is not used", async () => {
        const rma = await rmaWith("A1001");
        const challan = await sentChallan(rma, ["A1001"]);
        await plantOtp(rma.id, ["A1001"]);
        const replacement = { status: "same_day_replacement", details: { replacements: [{ oldSerial: "A1001", newSerial: "B2002" }] }, otp: OTP };
        await httpRefused(() => put(rma.id, "A1001", { ...replacement, repairCost: 200 }), 409, challanLockMessage("A1001", { challanNumber: challan.number, challanId: challan.id, sent: true }));
        expect((await getRma(w, rma.id)).pendingOtp).toMatchObject({ code: OTP, attempts: 0 });
        expect(await statusOf(rma.id, "A1001")).toBe("gone_for_service");
        // Without the extras the replacement is given: that is the one change allowed while the unit is away.
        expect(await put(rma.id, "A1001", replacement)).toMatchObject({ status: 200 });
        expect(await statusOf(rma.id, "A1001")).toBe("same_day_replacement");
    });

    it("an unknown unit or service request is a 404, and a bad repair cost a 400", async () => {
        const rma = await rmaWith("A1001");
        await httpRefused(() => put(rma.id, "GHOST", { status: "in_for_service", details: {}, repairCost: 100 }), 404, "GHOST is not on this service request.");
        await httpRefused(() => put(new ObjectId().toString(), "A1001", { status: "in_for_service", details: {}, repairCost: 100 }), 404, "Service request not found or access denied.");
        await httpRefused(() => put(rma.id, "A1001", { status: "in_for_service", details: {}, repairCost: -5 }), 400, "Repair cost must be a non-negative number.");
        const other = await seedFirm("Firm B", "off");
        await httpRefused(() => put(rma.id, "A1001", { status: "in_for_service", details: {}, repairCost: 100 }, other.admin), 404, "Service request not found or access denied.");
    });
});

describe("the undo-status route", () => {
    const post = async (rmaId: string, serialNumber: string, body: Record<string, any>, actor: Actor = w.emp) => {
        const { POST } = await import("@/app/api/employee/service-requests/[id]/items/[serialNumber]/undo-status/route");
        return http(POST, "POST", actor, { id: rmaId, serialNumber }, body);
    };

    it("an employee undoes a status that is not final; the reason and who did it stay on the entry", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "in_house_repair");
        const response = await post(rma.id, "A1001", { reason: "  Picked the wrong unit  " });
        expect(response).toEqual({ status: 200, body: { message: "Status undone.", serialNumber: "A1001", undoneStatus: "in_house_repair", restoredStatus: "in_for_service", reopened: false } });
        expect(await statusOf(rma.id, "A1001")).toBe("in_for_service");
        const row = (await rowsOf(rma.id, "A1001")).find((u) => u.status === "in_house_repair");
        expect(row.details).toMatchObject({ reversed: true, voided: true, reversalReason: "Picked the wrong unit" });
        expect(String(row.details.reversedByUserId)).toBe(w.emp.id);
    });

    it("needs a reason (400): missing, blank, not text or too long", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "in_house_repair");
        for (const body of [{}, { reason: "" }, { reason: "   " }, { reason: 7 }, { reason: { $ne: null } }]) {
            await httpRefused(() => post(rma.id, "A1001", body), 400, "Give the reason for undoing this status.");
        }
        await httpRefused(() => post(rma.id, "A1001", { reason: "x".repeat(501) }), 400, "The reason is too long. Keep it under 500 characters.");
        expect(await statusOf(rma.id, "A1001")).toBe("in_house_repair");
    });

    it("a reopen is refused for an employee (403) and done for a firm admin: the role comes from the account, not from the token", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "in_house_repair");
        await move(rma.id, "A1001", "closed", { resolution: "repaired" });
        await httpRefused(() => post(rma.id, "A1001", { reason: "Customer came back" }), 403, "Only a firm admin can reopen a unit that is Closed.");
        // A token that claims to be a firm admin's is still the employee's account.
        await httpRefused(() => post(rma.id, "A1001", { reason: "Customer came back" }, { ...w.emp, role: "firmAdmin" }), 403, "Only a firm admin can reopen a unit that is Closed.");

        const response = await post(rma.id, "A1001", { reason: "Customer came back" }, w.admin);
        expect(response).toEqual({ status: 200, body: { message: "Unit reopened.", serialNumber: "A1001", undoneStatus: "closed", restoredStatus: "in_house_repair", reopened: true } });
        expect(await rmaItem(w, rma.id, "A1001")).toMatchObject({ status: "in_house_repair" });
        expect(await rmaItem(w, rma.id, "A1001")).not.toHaveProperty("closedAt");
    });

    it("with the status the user saw, a second try after a lost answer takes nothing more back (409)", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "in_house_repair");
        await move(rma.id, "A1001", "closed", { resolution: "repaired" });
        const body = { reason: "Customer came back", expectedStatus: "closed" };
        expect(await post(rma.id, "A1001", body, w.admin)).toMatchObject({ status: 200, body: { restoredStatus: "in_house_repair" } });
        await httpRefused(() => post(rma.id, "A1001", body, w.admin), 409, "A1001 is In House Repair now, not Closed. Nothing was undone. Load the service request again and check.");
        expect(await statusOf(rma.id, "A1001")).toBe("in_house_repair");
    });

    it("an unknown unit, an unknown service request and another firm's service request are 404s", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "in_house_repair");
        await httpRefused(() => post(rma.id, "GHOST", { reason: "x" }), 404, "GHOST is not on this service request.");
        await httpRefused(() => post(new ObjectId().toString(), "A1001", { reason: "x" }), 404, "Service request not found or access denied.");
        const other = await seedFirm("Firm B", "off");
        await httpRefused(() => post(rma.id, "A1001", { reason: "x" }, other.admin), 404, "Service request not found or access denied.");
        await httpRefused(() => post("not-an-id", "A1001", { reason: "x" }), 400, "That id is not valid.");
    });
});

describe("the batch route's dry run (checkOnly)", () => {
    const put = async (rmaId: string, body: Record<string, any>) => {
        const { PUT } = await import("@/app/api/employee/service-requests/[id]/batch-status-update/route");
        return http(PUT, "PUT", w.emp, { id: rmaId }, body);
    };
    const NOT_FROM_INTAKE = "It can be moved to: In House Repair, Gone for Service, Same Day Replacement, Rejected for Service.";

    it("says whether the customer's OTP will be needed and saves nothing", async () => {
        const rma = await rmaWith("A1001", "A1002");
        await move(rma.id, "A1002", "in_house_repair");
        const before = await everything();
        expect(await put(rma.id, { checkOnly: true, updates: [{ serialNumber: "A1001", newStatus: "in_house_repair", details: {} }] })).toEqual({ status: 200, body: { ok: true, needsOtp: false } });
        expect(await put(rma.id, { checkOnly: true, updates: [{ serialNumber: "A1001", newStatus: "in_house_repair", details: {} }, { serialNumber: "A1002", newStatus: "closed", details: { resolution: "repaired" } }] })).toEqual({
            status: 200,
            body: { ok: true, needsOtp: true },
        });
        expect(await everything()).toBe(before);

        // The same body without checkOnly is the real update.
        expect(await put(rma.id, { updates: [{ serialNumber: "A1001", newStatus: "in_house_repair", details: {} }] })).toEqual({ status: 200, body: { message: "Batch status update successful." } });
        expect(await statusOf(rma.id, "A1001")).toBe("in_house_repair");
    });

    it("gives the refusal of the real update, with every problem listed, before an OTP is sent", async () => {
        const rma = await rmaWith("A1001", "A1002");
        const response = await httpRefused(
            () => put(rma.id, { checkOnly: true, updates: [{ serialNumber: "A1001", newStatus: "closed", details: { resolution: "repaired" } }, { serialNumber: "A1002", newStatus: "gone_for_service", details: {} }] }),
            400,
            `A1001: A unit that is In for Service cannot be moved to Closed. ${NOT_FROM_INTAKE} A1002: Choose the service center the unit is going to.`
        );
        expect(response.body.errors).toEqual([
            { serialNumber: "A1001", code: "not_allowed", reason: `A1001: A unit that is In for Service cannot be moved to Closed. ${NOT_FROM_INTAKE}` },
            { serialNumber: "A1002", code: "invalid_details", reason: "A1002: Choose the service center the unit is going to." },
        ]);
        await httpRefused(() => put(rma.id, { checkOnly: true, updates: [{ serialNumber: "GHOST", newStatus: "in_house_repair", details: {} }] }), 404, "GHOST is not on this service request.");
        await httpRefused(() => put(rma.id, { checkOnly: true, updates: [] }), 400, "An array of updates is required.");
    });

    it("looks at the replacement stock too: a unit that is gone is refused here, not after the OTP", async () => {
        const rma = await rmaWith("A1001", "A1002");
        const stock = (await w.db.collection("replacementStock").insertOne({ firmId: w.firmOid, productId: new ObjectId(w.productId), productName: "Split AC", modelNo: "X1", companyName: "Acme", serialNumber: "STK-001", status: "available", addedAt: new Date(), currentChallanId: null })).insertedId.toString();
        const fromStock = (serialNumber: string) => ({ serialNumber, newStatus: "same_day_replacement", details: { replacementStockId: stock } });
        expect(await put(rma.id, { checkOnly: true, updates: [fromStock("A1001")] })).toEqual({ status: 200, body: { ok: true, needsOtp: true } });
        await httpRefused(() => put(rma.id, { checkOnly: true, updates: [fromStock("A1001"), fromStock("A1002")] }), 400, "The same replacement unit is chosen for A1001 and A1002. Pick a different unit for one of them.");
        await w.db.collection("replacementStock").updateOne({ _id: new ObjectId(stock) }, { $set: { status: "used" } });
        const gone = await httpRefused(() => put(rma.id, { checkOnly: true, updates: [fromStock("A1001")] }), 409, "That replacement unit is no longer available. Pick another one.");
        expect(gone.body.errors).toEqual([{ serialNumber: "A1001", code: "stock_unavailable", reason: "That replacement unit is no longer available. Pick another one." }]);
    });
});

describe("a unit's serial number and the transport challan", () => {
    const keep = (...serials: string[]) => serials.map((serial) => ({ serial, date: "2026-02-05" }));
    const outCorrect = (serial: string, number: string) => `${serial} is out on transport challan ${number}. Receive it on the challan first, then correct its serial number.`;
    const draftCorrect = (serial: string, number: string) => `${serial} is on transport challan ${number}, which has not been sent yet. Remove it from the challan first, then correct its serial number.`;

    it("Edit RMA: a unit on a challan is not renamed and not removed, sent or not (409); the other units can still be edited", async () => {
        const rma = await rmaWith("A1001", "A1002", "A1003");
        const sent = await sentChallan(rma, ["A1001"]);
        const draft = await draftChallan(rma, ["A1002"]);

        await refused(() => editRma(w, rma.id, keep("A1001X", "A1002", "A1003")), 409, outCorrect("A1001", sent.number));
        await refused(() => editRma(w, rma.id, keep("A1001", "A1002X", "A1003")), 409, draftCorrect("A1002", draft.number));
        await refused(() => editRma(w, rma.id, keep("A1002", "A1003")), 409, `A1001 is out on transport challan ${sent.number}. Receive it on the challan first, then remove it from the service request.`);
        await refused(() => editRma(w, rma.id, keep("A1001", "A1003")), 409, `A1002 is on transport challan ${draft.number}, which has not been sent yet. Remove it from the challan first, then remove it from the service request.`);

        // The form posts the whole list back: an edit that leaves the two alone is saved.
        await editRma(w, rma.id, [...keep("A1001", "A1002"), { serial: "A1003-FIX", date: "2026-02-05", problem: "Noise" }]);
        expect((await unitsOf(rma.id)).map((i) => [i.serialNumber, i.status, i.problemDescription])).toEqual([
            ["A1001", "gone_for_service", "Not cooling"],
            ["A1002", "in_for_service", "Not cooling"],
            ["A1003-FIX", "in_for_service", "Noise"],
        ]);
        expect(await lockOf(rma.id, "A1001")).toEqual({ challanNumber: sent.number, challanId: sent.id, sent: true });
        expect(await lockOf(rma.id, "A1002")).toEqual({ challanNumber: draft.number, challanId: draft.id, sent: false });
    });

    it("an edited history entry cannot give a unit on a challan another serial either (409)", async () => {
        const rma = await rmaWith("A1001", "A1002");
        await move(rma.id, "A1001", "in_house_repair");
        const draft = await draftChallan(rma, ["A1001"]);
        const repair = await lastRow(rma.id, "A1001");
        await refused(() => editEntry(rma.id, repair, { ...repair.details, item: "A1001X" }), 409, draftCorrect("A1001", draft.number));

        const sent = await sentChallan(rma, ["A1002"]);
        await replace(rma.id, "A1002", "B2002");
        const replacement = await lastRow(rma.id, "A1002");
        await refused(() => editEntry(rma.id, replacement, { ...replacement.details, replacements: [{ oldSerial: "A1002X", newSerial: "B2002" }] }), 409, outCorrect("A1002", sent.number));
        await refused(() => editEntry(rma.id, replacement, { ...replacement.details, item: "A1002X", replacements: [] }), 409, outCorrect("A1002", sent.number));

        // What staff typed can still be corrected while the unit is away.
        await editEntry(rma.id, replacement, { ...replacement.details, replacements: [{ oldSerial: "A1002", newSerial: "B2002-FIX" }] });
        expect((await lastRow(rma.id, "A1002")).details.replacements).toEqual([{ oldSerial: "A1002", newSerial: "B2002-FIX" }]);
        expect(await statusOf(rma.id, "A1002")).toBe("same_day_replacement");
    });

    it("Edit RMA: once the unit is received its serial can be corrected, and the correction follows to its trips and challan line", async () => {
        const rma = await rmaWith("A1001", "A1002");
        const first = await sentChallan(rma, ["A1001", "A1002"]);
        await receive(first.id, "A1001");
        await receive(first.id, "A1002");

        await editRma(w, rma.id, keep("A1001X", "A1002"));
        expect((await unitsOf(rma.id)).map((i) => [i.serialNumber, i.status])).toEqual([["A1001X", "back_from_service"], ["A1002", "back_from_service"]]);
        expect(await cyclesOf(rma.id)).toEqual([["A1001X", 1, "received", first.number], ["A1002", 1, "received", first.number]]);
        expect((await challanDoc(first.id)).items.map((i: any) => [i.serialNumber, i.received])).toEqual([["A1001X", true], ["A1002", true]]);
        expect((await rowsOf(rma.id, "A1001X")).filter((u) => u.status !== "informationUpdated").map((u) => u.status)).toEqual(["gone_for_service", "back_from_service"]);
        expect(await rowsOf(rma.id, "A1001")).toHaveLength(0);

        // A second trip under the corrected serial is the unit's trip number two, and locks it as before.
        const second = await sentChallan(rma, ["A1001X"]);
        expect(await cyclesOf(rma.id)).toEqual([["A1001X", 1, "received", first.number], ["A1002", 1, "received", first.number], ["A1001X", 2, "in_transit", second.number]]);
        const out = `A1001X is out on transport challan ${second.number}. Receive it on the challan first, then update it here.`;
        await refused(async () => (await svc()).updateServiceRequestItemStatus(rma.id, "A1001X", w.firmId, w.emp.id, "back_from_service", {}, undefined, false), 409, out);
        await refused(() => editRma(w, rma.id, keep("A1001Y", "A1002")), 409, outCorrect("A1001X", second.number));
    });

    it("a serial that has already been on a challan of this service request is not given to another unit (409)", async () => {
        const rma = await rmaWith("A1001", "A1002");
        const challan = await sentChallan(rma, ["A1001", "A1002"]);
        await receive(challan.id, "A1001");
        await receive(challan.id, "A1002");
        const body = rmaBody(w, keep("A1002", "A1003"));
        (body.servicedProducts[0].items[0] as any).previousSerialNumber = "A1001";
        (body.servicedProducts[0].items[1] as any).previousSerialNumber = "A1002";
        await refused(
            async () => (await svc()).updateServiceRequestInfo(rma.id, w.firmId, w.emp.id, body),
            409,
            `A1002 has already been on transport challan ${challan.number} for this service request, so A1001 cannot be given that serial number. Correct one serial number at a time; to swap two, go through a temporary serial number.`
        );
        // One at a time it goes through: the unit whose serial is wanted is corrected first.
        await editRma(w, rma.id, keep("A1001", "A1003"));
        await editRma(w, rma.id, keep("A1002", "A1003"));
        expect((await getRma(w, rma.id)).servicedProducts[0].items.map((i: any) => i.serialNumber)).toEqual(["A1002", "A1003"]);
    });

    it("an edited history entry and the status route carry a corrected serial the same way", async () => {
        const rma = await rmaWith("A1001", "A1002");
        await move(rma.id, "A1001", "in_house_repair");
        const challan = await sentChallan(rma, ["A1001", "A1002"]);
        await receive(challan.id, "A1001");
        await receive(challan.id, "A1002");

        const repair = (await rowsOf(rma.id, "A1001")).find((u) => u.status === "in_house_repair");
        await editEntry(rma.id, repair, { ...repair.details, item: "A1001Z" });
        expect((await unitsOf(rma.id)).map((i) => i.serialNumber)).toEqual(["A1001Z", "A1002"]);

        const { PUT } = await import("@/app/api/employee/service-requests/[id]/items/[serialNumber]/status/route");
        expect(await http(PUT, "PUT", w.emp, { id: rma.id, serialNumber: "A1002" }, { status: "back_from_service", details: {}, replacementDetails: { newSerial: "A1002R" } })).toMatchObject({ status: 200 });
        expect((await unitsOf(rma.id)).map((i) => [i.serialNumber, i.status])).toEqual([["A1001Z", "back_from_service"], ["A1002R", "back_from_service"]]);

        expect(await cyclesOf(rma.id)).toEqual([["A1001Z", 1, "received", challan.number], ["A1002R", 1, "received", challan.number]]);
        expect((await challanDoc(challan.id)).items.map((i: any) => i.serialNumber)).toEqual(["A1001Z", "A1002R"]);
        expect((await rowsOf(rma.id, "A1002R")).map((u) => u.status)).toEqual(["gone_for_service", "back_from_service"]);
    });

    it("after a correction a Reopen is still refused when the faulty unit went to the service center after the replacement", async () => {
        const rma = await rmaWith("A1001", "A1002");
        await replace(rma.id, "A1001", "B2002");
        const challan = await sentChallan(rma, ["A1001"]);
        await receive(challan.id, "A1001");
        const stocked: any = await w.db.collection("replacementStock").findOne({ serviceRequestId: new ObjectId(rma.id), originalSerialNumber: "A1001" });
        expect(stocked).toMatchObject({ serialNumber: "A1001" });

        await editRma(w, rma.id, keep("A1001X", "A1002"));
        expect(await statusOf(rma.id, "A1001X")).toBe("same_day_replacement");
        expect(await cyclesOf(rma.id)).toEqual([["A1001X", 1, "received", challan.number]]);
        expect((await w.db.collection("replacementStock").findOne({ _id: stocked._id }))!.originalSerialNumber).toBe("A1001X");

        await refused(() => undo(rma.id, "A1001X"), 409, `A1001X has since been put on transport challan ${challan.number}, so this status can no longer be undone.`);
        expect(await statusOf(rma.id, "A1001X")).toBe("same_day_replacement");
    });

    it("after a correction a unit replaced while away and since received is reopened only once its receive is undone on the challan", async () => {
        const rma = await rmaWith("A1001", "A1002");
        const challan = await sentChallan(rma, ["A1001"]);
        await replace(rma.id, "A1001", "B2002");
        await receive(challan.id, "A1001");

        await editRma(w, rma.id, keep("A1001X", "A1002"));
        await refused(
            () => undo(rma.id, "A1001X"),
            409,
            `A1001X has since been received from the service center on transport challan ${challan.number}, so it can no longer be reopened. Undo the receive on the challan first.`
        );

        // The challan knows the unit by its corrected serial: the receive is undone there, and the reopen goes through.
        await reverseReceive(challan.id, "A1001X");
        expect(await cyclesOf(rma.id)).toEqual([["A1001X", 1, "in_transit", challan.number]]);
        expect(await undo(rma.id, "A1001X")).toMatchObject({ undoneStatus: "same_day_replacement", restoredStatus: "gone_for_service", reopened: true });
        expect(await lockOf(rma.id, "A1001X")).toEqual({ challanNumber: challan.number, challanId: challan.id, sent: true });
    });
});

describe("Edit RMA and units that have moved on", () => {
    const keep = (...serials: string[]) => serials.map((serial) => ({ serial, date: "2026-02-05" }));
    const moved = (serial: string, label: string) => `${serial} is ${label}. Undo its status changes before removing it from the service request.`;

    it("a unit that is closed, replaced, rejected or under repair is not removed (409), so it cannot come back as a fresh unit", async () => {
        const rma = await rmaWith("A1001", "A1002", "A1003", "A1004", "A1005");
        await move(rma.id, "A1001", "in_house_repair");
        await move(rma.id, "A1001", "closed", { resolution: "repaired", totalAmount: 500 });
        await replace(rma.id, "A1002", "B2002");
        await move(rma.id, "A1003", "rejected_for_service", { reason: "Liquid damage" });
        await move(rma.id, "A1004", "in_house_repair");

        await refused(() => editRma(w, rma.id, keep("A1002", "A1003", "A1004", "A1005")), 409, moved("A1001", "Closed"));
        await refused(() => editRma(w, rma.id, keep("A1001", "A1003", "A1004", "A1005")), 409, moved("A1002", "Same Day Replacement"));
        await refused(() => editRma(w, rma.id, keep("A1001", "A1002", "A1004", "A1005")), 409, moved("A1003", "Rejected for Service"));
        await refused(() => editRma(w, rma.id, keep("A1001", "A1002", "A1003", "A1005")), 409, moved("A1004", "In House Repair"));
        expect((await unitsOf(rma.id)).map((i) => i.status)).toEqual(["closed", "same_day_replacement", "rejected_for_service", "in_house_repair", "in_for_service"]);
    });

    it("an edit that leaves those units alone is saved; units are added and removed and the overall status is worked out again", async () => {
        const rma = await rmaWith("A1001", "A1002", "A1003");
        await move(rma.id, "A1001", "in_house_repair");
        await move(rma.id, "A1001", "closed", { resolution: "repaired", totalAmount: 500 });
        await move(rma.id, "A1002", "in_house_repair");
        const closedAt = (await rmaItem(w, rma.id, "A1001")).closedAt;

        await editRma(w, rma.id, [...keep("A1001", "A1002"), { serial: "A1003", date: "2026-02-05", problem: "Remote lost" }, { serial: "A1004", date: "2026-02-05" }]);
        expect((await unitsOf(rma.id)).map((i) => [i.serialNumber, i.status, i.problemDescription])).toEqual([
            ["A1001", "closed", "Not cooling"],
            ["A1002", "in_house_repair", "Not cooling"],
            ["A1003", "in_for_service", "Remote lost"],
            ["A1004", "in_for_service", "Not cooling"],
        ]);
        expect((await rmaItem(w, rma.id, "A1001")).closedAt).toEqual(closedAt);
        expect((await getRma(w, rma.id)).status).toBe("in_house_repair");
        expect(getCollectibleBreakdown(await getRma(w, rma.id)).amountDue).toBe(500);

        // Units that are still as they were taken in can be removed.
        await editRma(w, rma.id, keep("A1001", "A1002"));
        expect((await unitsOf(rma.id)).map((i) => [i.serialNumber, i.status])).toEqual([["A1001", "closed"], ["A1002", "in_house_repair"]]);
        expect((await getRma(w, rma.id)).status).toBe("in_house_repair");
    });

    it("the overall status follows the units that are left: closed when only final units remain, open again when one is added", async () => {
        const rma = await rmaWith("A1001", "A1002");
        await move(rma.id, "A1001", "in_house_repair");
        await move(rma.id, "A1001", "closed", { resolution: "repaired" });
        expect((await getRma(w, rma.id)).status).toBe("in_for_service");

        await editRma(w, rma.id, keep("A1001"));
        expect((await getRma(w, rma.id)).status).toBe("closed");
        await editRma(w, rma.id, keep("A1001", "A1009"));
        expect((await unitsOf(rma.id)).map((i) => [i.serialNumber, i.status])).toEqual([["A1001", "closed"], ["A1009", "in_for_service"]]);
        expect((await getRma(w, rma.id)).status).toBe("in_for_service");
    });

    it("a unit whose status changes were undone can be removed; one that still has a live entry cannot", async () => {
        const rma = await rmaWith("A1001", "A1002", "A1003");
        await move(rma.id, "A1001", "in_house_repair");
        await undo(rma.id, "A1001", w.emp);
        // Older data: the unit reads as taken in although an entry for it still stands.
        await move(rma.id, "A1002", "in_house_repair");
        await w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rma.id) }, { $set: { "servicedProducts.$[].items.$[unit].status": "in_for_service" } }, { arrayFilters: [{ "unit.serialNumber": "A1002" }] });

        await refused(() => editRma(w, rma.id, keep("A1001", "A1003")), 409, moved("A1002", "In for Service"));
        await editRma(w, rma.id, keep("A1002", "A1003"));
        expect((await unitsOf(rma.id)).map((i) => i.serialNumber)).toEqual(["A1002", "A1003"]);
    });
});

describe("a challan line that is already marked received", () => {
    it("does not lock its unit even when its trip was never closed (older data); the other lines stay locked", async () => {
        const rma = await rmaWith("A1001", "A1002");
        const challan = await sentChallan(rma, ["A1001", "A1002"]);
        const lock = { challanNumber: challan.number, challanId: challan.id, sent: true };
        expect(await lockOf(rma.id, "A1001")).toEqual(lock);

        // What the old status route wrote: the flag on the line, with no receive details and the trip left open.
        await w.db.collection("transportChallans").updateOne({ _id: new ObjectId(challan.id), "items.serialNumber": "A1001" }, { $set: { "items.$.received": true } });
        expect(await cyclesOf(rma.id)).toEqual([["A1001", 1, "in_transit", challan.number], ["A1002", 1, "in_transit", challan.number]]);

        const locks = await (await svc()).getChallanLocks(w.db, w.firmId, [new ObjectId(rma.id)]);
        expect(Array.from(locks.get(rma.id) ?? [])).toEqual([["A1002", lock]]);
        expect(await lockOf(rma.id, "A1001")).toBeUndefined();
        expect(await lockOf(rma.id, "A1002")).toEqual(lock);

        await move(rma.id, "A1001", "back_from_service", { serviceChargeOnReturn: 100 });
        expect(await statusOf(rma.id, "A1001")).toBe("back_from_service");
        await refused(() => move(rma.id, "A1002", "back_from_service"), 409, challanLockMessage("A1002", lock));
    });
});

describe("what only the server writes on a history entry", () => {
    const forged = () => ({
        reversed: true, voided: true, reversedAt: new Date(), reversalReason: "hidden", reversedByUserId: w.admin.id, reversalOfReceiveAt: new Date(),
        chargeSource: "transport_challan_dispatch", challanNumber: "TC-2027-0099", batchTotalCourierCharge: 900, batchItemCount: 3,
        carriedFromUpdateId: "abc", stockRecordId: "def", undoOfUpdateId: "ghi",
    });

    it("a new status change from the forms cannot set them: the entry is live, bills its charge and is undone as a manual one", async () => {
        const rma = await rmaWith("A1001", "A1002");
        await move(rma.id, "A1001", "gone_for_service", { ...forged(), from: "closed", to: "closed", requestedStatus: "closed", item: "A1002", serviceCenterName: "Zoel India", docketNumber: "D-7", outboundCourierCharge: 120 });
        const row = await lastRow(rma.id, "A1001");
        // The typed service center is one the firm has saved, so the entry also gets its id.
        expect(row.details).toEqual({ serviceCenterName: "Zoel India", serviceCenterId: centerId, docketNumber: "D-7", outboundCourierCharge: 120, item: "A1001", from: "in_for_service", to: "gone_for_service", requestedStatus: "gone_for_service" });
        expect(getCollectibleBreakdown(await getRma(w, rma.id)).courierCharge).toBe(120);
        expect(await rowsOf(rma.id, "A1002")).toHaveLength(0);

        // The same through a batch.
        await (await svc()).batchUpdateServiceRequestItemStatus(rma.id, w.firmId, w.emp.id, [{ serialNumber: "A1002", newStatus: "in_house_repair", details: { ...forged(), repairNotes: "Fan" } }] as any, undefined, false);
        expect((await lastRow(rma.id, "A1002")).details).toEqual({ repairNotes: "Fan", item: "A1002", from: "in_for_service", to: "in_house_repair", requestedStatus: "in_house_repair" });

        // Not taken for a challan's dispatch: an employee undoes it from the service request.
        expect(await undo(rma.id, "A1001", w.emp)).toMatchObject({ undoneStatus: "gone_for_service", restoredStatus: "in_for_service" });
        expect(getCollectibleBreakdown(await getRma(w, rma.id)).courierCharge).toBe(0);
    });

    it("an edit keeps what a transport challan wrote, and the unit it belongs to, whatever the caller sends", async () => {
        const rma = await rmaWith("A1001", "A1002");
        await outOfWarranty(rma.id);
        const challan = await sentChallan(rma, ["A1001", "A1002"], { ...COURIER, totalCourierCharge: 60 });
        const row = await lastRow(rma.id, "A1001");
        expect(row.details).toMatchObject({ chargeSource: "transport_challan_dispatch", challanNumber: challan.number, outboundCourierCharge: 30, from: "in_for_service", to: "gone_for_service" });

        const { item: _item, ...withoutItem } = row.details;
        await editEntry(rma.id, row, {
            ...withoutItem,
            docketNumber: "D-CORRECTED",
            chargeSource: "manual", challanNumber: "TC-2027-0099", batchTotalCourierCharge: 0, batchItemCount: 1,
            from: "back_from_service", to: "closed", requestedStatus: "closed",
            reversed: true, voided: "true", reversalReason: "hidden", reversedAt: new Date(), undoOfUpdateId: "x", stockRecordId: "y", carriedFromUpdateId: "z", replacementStockId: new ObjectId().toString(),
        });
        const edited = await lastRow(rma.id, "A1001");
        expect(edited.details).toEqual({ ...row.details, docketNumber: "D-CORRECTED" });
        expect(edited.editedAt).toBeInstanceOf(Date);
        expect(getCollectibleBreakdown(await getRma(w, rma.id)).courierCharge).toBe(60);
        expect(await statusOf(rma.id, "A1001")).toBe("gone_for_service");

        // The challan still finds its own dispatch entry and takes the unit back.
        const result = await (await svc()).undoLastStatusChange(rma.id, "A1001", w.firmId, { id: w.admin.id }, "Line removed", { challanNumber: challan.number });
        expect(result).toMatchObject({ undoneStatus: "gone_for_service", restoredStatus: "in_for_service" });
        expect(getCollectibleBreakdown(await getRma(w, rma.id)).courierCharge).toBe(30);
    });

    it("an edit cannot turn a manual entry into a challan's or an undone one, and cannot point it at another stock unit", async () => {
        const rma = await rmaWith("A1001", "A1002");
        const addStock = async (serialNumber: string) =>
            (await w.db.collection("replacementStock").insertOne({ firmId: w.firmOid, productId: new ObjectId(w.productId), productName: "Split AC", modelNo: "X1", companyName: "Acme", serialNumber, status: "available", addedAt: new Date(), currentChallanId: null })).insertedId.toString();
        const stockStatus = async (id: string) => (await w.db.collection("replacementStock").findOne({ _id: new ObjectId(id) }))!.status;

        await move(rma.id, "A1001", "in_house_repair", { repairNotes: "Fan" });
        const repair = await lastRow(rma.id, "A1001");
        await editEntry(rma.id, repair, { ...repair.details, ...forged(), repairNotes: "Fan and capacitor" });
        expect((await lastRow(rma.id, "A1001")).details).toEqual({ ...repair.details, repairNotes: "Fan and capacitor" });
        expect(await undo(rma.id, "A1001", w.emp)).toMatchObject({ undoneStatus: "in_house_repair", restoredStatus: "in_for_service" });

        const given = await addStock("STK-001");
        const other = await addStock("STK-002");
        await move(rma.id, "A1002", "same_day_replacement", { replacementStockId: given });
        const replacement = await lastRow(rma.id, "A1002");
        await editEntry(rma.id, replacement, { ...replacement.details, replacementStockId: other, handoverNotes: "Given at the counter" });
        const { replacementStockId: _dropped, ...withoutStock } = replacement.details;
        await editEntry(rma.id, replacement, { ...withoutStock, handoverNotes: "Given at the counter" });
        // (An edited replacement is also flagged as one whose faulty unit is still to come back.)
        expect((await lastRow(rma.id, "A1002")).details).toEqual({ ...replacement.details, handoverNotes: "Given at the counter", awaitingServiceCenterReturn: true, closedAsReplaced: true });

        // The Reopen returns the unit that was really given, and leaves the other one on the shelf.
        await undo(rma.id, "A1002");
        expect([await stockStatus(given), await stockStatus(other)]).toEqual(["available", "available"]);
        expect((await w.db.collection("replacementStock").findOne({ _id: new ObjectId(given) }))).not.toHaveProperty("serviceRequestId");
    });
});

describe("serials an older RMA stored with stray spaces", () => {
    const setSerial = (rmaId: string, index: number, serialNumber: string) =>
        w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rmaId) }, { $set: { [`servicedProducts.0.items.${index}.serialNumber`]: serialNumber } });
    const units = async (rmaId: string) => (await unitsOf(rmaId)).map((i) => [i.serialNumber, i.status]);

    it("two units that differ only by a space move together at every step, with one entry each time", async () => {
        const rma = await rmaWith("NA", "NB", "A1003");
        await setSerial(rma.id, 1, "NA ");
        await move(rma.id, "NA", "in_house_repair");
        expect(await units(rma.id)).toEqual([["NA", "in_house_repair"], ["NA ", "in_house_repair"], ["A1003", "in_for_service"]]);
        await move(rma.id, "NA ", "gone_for_service", { serviceCenterName: "Zoel India" });
        expect(await units(rma.id)).toEqual([["NA", "gone_for_service"], ["NA ", "gone_for_service"], ["A1003", "in_for_service"]]);
        await (await svc()).batchUpdateServiceRequestItemStatus(rma.id, w.firmId, w.emp.id, [{ serialNumber: "NA", newStatus: "back_from_service", details: {} }, { serialNumber: "A1003", newStatus: "in_house_repair", details: {} }] as any, undefined, false);
        expect(await units(rma.id)).toEqual([["NA", "back_from_service"], ["NA ", "back_from_service"], ["A1003", "in_house_repair"]]);
        const rows = ((await getRma(w, rma.id)).statusUpdates as any[]).filter((u) => String(u.details?.item ?? "").trim() === "NA");
        expect(rows.map((u) => u.status)).toEqual(["in_house_repair", "gone_for_service", "back_from_service"]);
    });

    it("a unit stored with a trailing space is still found by its trips: it is not reopened while its faulty unit is in replacement stock", async () => {
        const rma = await rmaWith("Z1", "Z2");
        await setSerial(rma.id, 0, "Z1 ");
        const challan = await sentChallan(rma, ["Z1"]);
        expect(await units(rma.id)).toEqual([["Z1 ", "gone_for_service"], ["Z2", "in_for_service"]]);
        await refused(() => move(rma.id, "Z1", "back_from_service"), 409, challanLockMessage("Z1", { challanNumber: challan.number, challanId: challan.id, sent: true }));

        await replace(rma.id, "Z1", "N1");
        await receive(challan.id, "Z1");
        expect(await units(rma.id)).toEqual([["Z1 ", "same_day_replacement"], ["Z2", "in_for_service"]]);
        await refused(
            () => undo(rma.id, "Z1"),
            409,
            `Z1 has since been received from the service center on transport challan ${challan.number}, so it can no longer be reopened. Undo the receive on the challan first.`
        );
    });

    it("a replacement given before the unit went out is not reopened either once it has been on a challan", async () => {
        const rma = await rmaWith("Z1", "Z2");
        await setSerial(rma.id, 0, " Z1 ");
        await replace(rma.id, "Z1", "N1");
        const challan = await sentChallan(rma, ["Z1"]);
        await refused(() => undo(rma.id, "Z1"), 409, `Z1 has since been put on transport challan ${challan.number}, so this status can no longer be undone.`);
    });

    it("voidChallanDispatchRows strikes out the dispatch entry of such a unit, once, and only for that challan", async () => {
        const rma = await rmaWith("W1", "W2");
        await outOfWarranty(rma.id);
        await setSerial(rma.id, 0, "W1 ");
        const challan = await sentChallan(rma, ["W1", "W2"], { ...COURIER, totalCourierCharge: 60 });
        const dispatchRows = async () => ((await getRma(w, rma.id)).statusUpdates as any[]).filter((u) => u.details?.chargeSource === "transport_challan_dispatch").map((u) => [u.details.item, u.details.outboundCourierCharge, u.details.reversed === true]);
        expect(await dispatchRows()).toEqual([["W1 ", 30, false], ["W2", 30, false]]);

        const s = await svc();
        expect(await s.voidChallanDispatchRows(rma.id, "W1", w.firmId, w.admin.id, "TC-2027-0099")).toBe(false);
        expect(await dispatchRows()).toEqual([["W1 ", 30, false], ["W2", 30, false]]);
        expect(await s.voidChallanDispatchRows(rma.id, "W1", w.firmId, w.admin.id, challan.number)).toBe(true);
        expect(await dispatchRows()).toEqual([["W1 ", 30, true], ["W2", 30, false]]);
        const struck = ((await getRma(w, rma.id)).statusUpdates as any[]).find((u) => u.details?.item === "W1 " && u.details.chargeSource === "transport_challan_dispatch");
        expect(struck.details).toMatchObject({ reversed: true, voided: true, reversalReason: `Removed from transport challan ${challan.number}` });
        expect(String(struck.details.reversedByUserId)).toBe(w.admin.id);
        expect(getCollectibleBreakdown(await getRma(w, rma.id)).courierCharge).toBe(30);
        expect(await s.voidChallanDispatchRows(rma.id, "W1", w.firmId, w.admin.id, challan.number)).toBe(false);
    });
});

describe("undo and reopen: where the unit goes back to", () => {
    const stripFrom = (rmaId: string, row: any, key = "from") =>
        w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rmaId), "statusUpdates._id": row._id }, { $unset: { [`statusUpdates.$.details.${key}`]: "" } });

    it("a replacement given while the unit was away, whose challan was then deleted, reopens to the status before the challan", async () => {
        const rma = await rmaWith("X1", "X2");
        await move(rma.id, "X1", "in_house_repair");
        const challan = await sentChallan(rma, ["X1", "X2"]);
        await replace(rma.id, "X1", "N1");
        expect((await lastRow(rma.id, "X1")).details).toMatchObject({ from: "gone_for_service", to: "same_day_replacement" });
        await (await challans()).deleteTransportChallan(challan.id, w.firmId, w.admin.id);
        expect(await statusOf(rma.id, "X2")).toBe("in_for_service");
        expect(await statusOf(rma.id, "X1")).toBe("same_day_replacement");

        expect(await undo(rma.id, "X1")).toMatchObject({ undoneStatus: "same_day_replacement", restoredStatus: "in_house_repair", reopened: true });
        expect(await statusOf(rma.id, "X1")).toBe("in_house_repair");
        expect((await getRma(w, rma.id)).status).toBe("in_house_repair");
        expect(await lockOf(rma.id, "X1")).toBeUndefined();
        expect(await cyclesOf(rma.id)).toEqual([]);
        // Not stuck: the repair can be undone in turn, and the unit can go on a new challan.
        expect(await undo(rma.id, "X1", w.emp)).toMatchObject({ undoneStatus: "in_house_repair", restoredStatus: "in_for_service" });
        const again = await sentChallan(rma, ["X1"]);
        expect(await lockOf(rma.id, "X1")).toEqual({ challanNumber: again.number, challanId: again.id, sent: true });
    });

    it("the same when only its line was removed from the sent challan, and there was no earlier status: it is as it was taken in", async () => {
        const rma = await rmaWith("R1", "R2");
        const challan = await sentChallan(rma, ["R1", "R2"]);
        await replace(rma.id, "R1", "N1");
        await (await challans()).updateTransportChallan(challan.id, w.firmId, { items: [line(rma, "R2")] } as any, w.admin.id);
        expect(await statusOf(rma.id, "R1")).toBe("same_day_replacement");
        expect((await rowsOf(rma.id, "R1")).find((u) => u.status === "gone_for_service").details).toMatchObject({ reversed: true, voided: true });

        expect(await undo(rma.id, "R1")).toMatchObject({ undoneStatus: "same_day_replacement", restoredStatus: "in_for_service", reopened: true });
        expect(await statusOf(rma.id, "R1")).toBe("in_for_service");
        await refused(() => undo(rma.id, "R1"), 409, "R1 is as it was taken in. There is nothing to undo.");
        await move(rma.id, "R1", "in_house_repair");
        expect(await statusOf(rma.id, "R1")).toBe("in_house_repair");
    });

    it("a replacement given after the unit came back, whose receive was then reversed, reopens as gone for service and is locked again", async () => {
        const rma = await rmaWith("V1");
        const challan = await sentChallan(rma, ["V1"]);
        await receive(challan.id, "V1");
        await replace(rma.id, "V1", "N1");
        expect((await lastRow(rma.id, "V1")).details).toMatchObject({ from: "back_from_service", to: "same_day_replacement" });
        await reverseReceive(challan.id, "V1");
        expect(await cyclesOf(rma.id)).toEqual([["V1", 1, "in_transit", challan.number]]);

        expect(await undo(rma.id, "V1")).toMatchObject({ undoneStatus: "same_day_replacement", restoredStatus: "gone_for_service", reopened: true });
        expect(await statusOf(rma.id, "V1")).toBe("gone_for_service");
        expect(await lockOf(rma.id, "V1")).toEqual({ challanNumber: challan.number, challanId: challan.id, sent: true });
        // The challan receives it again, as a unit that is out.
        await receive(challan.id, "V1");
        expect(await statusOf(rma.id, "V1")).toBe("back_from_service");
        expect((await lastRow(rma.id, "V1")).details).toMatchObject({ from: "gone_for_service", to: "back_from_service", chargeSource: "transport_challan_receive" });
    });

    it("an entry from before entries recorded where the unit came from: back to the earlier live status, or as taken in", async () => {
        const rma = await rmaWith("A1001", "A1002");
        await move(rma.id, "A1001", "in_house_repair");
        await move(rma.id, "A1001", "gone_for_service", { serviceCenterName: "Zoel India" });
        await stripFrom(rma.id, await lastRow(rma.id, "A1001"));
        expect(await undo(rma.id, "A1001", w.emp)).toMatchObject({ undoneStatus: "gone_for_service", restoredStatus: "in_house_repair" });
        expect(await statusOf(rma.id, "A1001")).toBe("in_house_repair");

        await move(rma.id, "A1002", "gone_for_service", { serviceCenterName: "Zoel India" });
        await stripFrom(rma.id, await lastRow(rma.id, "A1002"));
        expect(await undo(rma.id, "A1002", w.emp)).toMatchObject({ undoneStatus: "gone_for_service", restoredStatus: "in_for_service" });
        expect(await statusOf(rma.id, "A1002")).toBe("in_for_service");
    });

    it("an earlier entry that does not name its unit (older data) changes nothing: the unit goes back to where the undone entry came from", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "in_house_repair");
        const repair = await lastRow(rma.id, "A1001");
        await move(rma.id, "A1001", "gone_for_service", { serviceCenterName: "Zoel India" });
        await stripFrom(rma.id, repair, "item");
        expect(await rowsOf(rma.id, "A1001")).toHaveLength(1);
        expect(await undo(rma.id, "A1001", w.emp)).toMatchObject({ undoneStatus: "gone_for_service", restoredStatus: "in_house_repair" });
        expect(await statusOf(rma.id, "A1001")).toBe("in_house_repair");
    });

    it("is refused when the history does not show how the unit got its status (409), and when the RMA has no history at all", async () => {
        const rma = await rmaWith("A1001", "A1002");
        await move(rma.id, "A1001", "in_house_repair");
        const setStatus = (serial: string, status: string) =>
            w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rma.id) }, { $set: { "servicedProducts.$[].items.$[unit].status": status } }, { arrayFilters: [{ "unit.serialNumber": serial }] });
        await setStatus("A1001", "back_from_service");
        await refused(() => undo(rma.id, "A1001", w.emp), 409, "The history does not show how A1001 became Back from Service, so it cannot be undone.");
        await setStatus("A1002", "closed");
        await refused(() => undo(rma.id, "A1002"), 409, "A1002 is as it was taken in. There is nothing to undo.");

        await w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rma.id) }, { $unset: { statusUpdates: "" } });
        await refused(() => undo(rma.id, "A1001", w.emp), 409, "A1001 is as it was taken in. There is nothing to undo.");
    });
});

describe("a transport challan taking back its own dispatch", () => {
    it("takes back every unit that shares the serial and is still out; by hand the same undo stays refused", async () => {
        const rma = await rmaWith("NA", "NA", "A1003");
        const challan = await sentChallan(rma, ["NA"], { ...COURIER, totalCourierCharge: 40 });
        expect((await unitsOf(rma.id)).map((i) => i.status)).toEqual(["gone_for_service", "gone_for_service", "in_for_service"]);
        const s = await svc();
        const byChallan = (number: string) => () => s.undoLastStatusChange(rma.id, "NA", w.firmId, { id: w.admin.id }, "Line removed", { challanNumber: number });

        await refused(() => undo(rma.id, "NA"), 409, "More than one unit on this service request has the serial number NA, so its status cannot be undone.");
        await refused(byChallan("TC-2027-0099"), 409, "NA is not out on transport challan TC-2027-0099.");

        expect(await byChallan(challan.number)()).toMatchObject({ serialNumber: "NA", undoneStatus: "gone_for_service", restoredStatus: "in_for_service", reopened: false });
        expect((await unitsOf(rma.id)).map((i) => i.status)).toEqual(["in_for_service", "in_for_service", "in_for_service"]);
        expect((await getRma(w, rma.id)).status).toBe("in_for_service");
        const rows = await rowsOf(rma.id, "NA");
        expect(rows.filter((u) => u.status === "gone_for_service").map((u) => u.details.reversed)).toEqual([true]);
        expect(rows.filter((u) => u.status === "informationUpdated" && u.details.undoOfUpdateId).map((u) => u.details.note)).toEqual([`Removed from transport challan ${challan.number}: NA is In for Service again.`]);
        expect(getCollectibleBreakdown(await getRma(w, rma.id)).courierCharge).toBe(0);
        await refused(byChallan(challan.number), 409, `NA is not out on transport challan ${challan.number}.`);
    });
});

describe("an undo is saved as a whole", () => {
    const addStock = async (serialNumber: string) =>
        (await w.db.collection("replacementStock").insertOne({ firmId: w.firmOid, productId: new ObjectId(w.productId), productName: "Split AC", modelNo: "X1", companyName: "Acme", serialNumber, status: "available", addedAt: new Date(), currentChallanId: null })).insertedId.toString();
    const stockOf = (id: string) => w.db.collection("replacementStock").findOne({ _id: new ObjectId(id) }) as Promise<any>;

    it("when the replacement unit cannot go back to the shelf nothing is saved, and the reopen can simply be tried again", async () => {
        const rma = await rmaWith("A1001");
        const stockId = await addStock("STK-001");
        await move(rma.id, "A1001", "in_house_repair");
        await move(rma.id, "A1001", "same_day_replacement", { replacementStockId: stockId });
        const stock = await import("@/lib/services/replacementStock.service");
        const spy = vi.spyOn(stock, "releaseReplacementStockFromRma").mockRejectedValue(new Error("shelf unavailable"));

        const before = await everything();
        const error = await rejects(undo(rma.id, "A1001"));
        expect(error.message).toBe("shelf unavailable");
        expect(spy).toHaveBeenCalledTimes(1);
        expect(await everything()).toBe(before);
        expect(await rmaItem(w, rma.id, "A1001")).toMatchObject({ status: "same_day_replacement" });
        expect((await lastRow(rma.id, "A1001")).details).not.toHaveProperty("reversed");
        expect((await stockOf(stockId)).status).toBe("used");

        // The second try takes back the same status, not one more.
        spy.mockRestore();
        expect(await undo(rma.id, "A1001")).toMatchObject({ undoneStatus: "same_day_replacement", restoredStatus: "in_house_repair", reopened: true });
        expect(await statusOf(rma.id, "A1001")).toBe("in_house_repair");
        expect((await stockOf(stockId)).status).toBe("available");
        expect(((await getRma(w, rma.id)).statusUpdates as any[]).filter((u) => u.details?.undoOfUpdateId)).toHaveLength(1);
    });

    it("the replacement unit is released inside the same transaction as the unit, the entry, the note and the overall status", async () => {
        const rma = await rmaWith("A1001");
        const stockId = await addStock("STK-001");
        await move(rma.id, "A1001", "same_day_replacement", { replacementStockId: stockId });
        expect((await getRma(w, rma.id)).status).toBe("closed");
        const stock = await import("@/lib/services/replacementStock.service");
        const release = stock.releaseReplacementStockFromRma;
        const seen: any[] = [];
        vi.spyOn(stock, "releaseReplacementStockFromRma").mockImplementation(async (...args: Parameters<typeof release>) => {
            // From outside the transaction nothing of the undo is visible yet.
            seen.push({ inTransaction: args[3]?.inTransaction(), unit: await statusOf(rma.id, "A1001"), overall: (await getRma(w, rma.id)).status, stockId: args[0], rmaId: args[2] });
            return release(...args);
        });
        await undo(rma.id, "A1001");
        expect(seen).toEqual([{ inTransaction: true, unit: "same_day_replacement", overall: "closed", stockId, rmaId: rma.id }]);
        expect(await statusOf(rma.id, "A1001")).toBe("in_for_service");
        expect((await getRma(w, rma.id)).status).toBe("in_for_service");
        expect((await stockOf(stockId)).status).toBe("available");
    });

    it("a delivery challan that cannot be made afterwards does not take the reopen back", async () => {
        const rma = await rmaWith("A1001", "A1002");
        for (const serial of ["A1001", "A1002"]) {
            await move(rma.id, serial, "in_house_repair");
            await move(rma.id, serial, "closed", { resolution: "repaired", totalAmount: 100 });
        }
        const pdf = await import("@/lib/pdf-utils");
        const spy = vi.spyOn(pdf, "generateDeliveryChallan").mockRejectedValue(new Error("PDF service down"));
        expect(await undo(rma.id, "A1001")).toMatchObject({ undoneStatus: "closed", restoredStatus: "in_house_repair", reopened: true });
        expect(spy).toHaveBeenCalled();
        expect((await unitsOf(rma.id)).map((i) => i.status)).toEqual(["in_house_repair", "closed"]);
        expect((await getRma(w, rma.id)).status).toBe("in_house_repair");
        expect(getCollectibleBreakdown(await getRma(w, rma.id)).amountDue).toBe(100);
    });
});

describe("reopening a unit that a challan still lists", () => {
    /** A final status written before the challan lock existed: straight onto the unit and into the history. */
    async function finalBeforeTheLock(rmaId: string, serial: string, status: string, details: Record<string, any> = {}) {
        const from = await statusOf(rmaId, serial);
        await w.db.collection("serviceRequests").updateOne(
            { _id: new ObjectId(rmaId) },
            {
                $set: { "servicedProducts.$[].items.$[unit].status": status, "servicedProducts.$[].items.$[unit].closedAt": new Date() },
                $push: { statusUpdates: { _id: new ObjectId(), status, updatedAt: new Date(), updatedByUserId: new ObjectId(w.emp.id), details: { item: serial, from, to: status, ...details } } } as any,
            },
            { arrayFilters: [{ "unit.serialNumber": serial }] }
        );
    }

    it("a unit closed or rejected by hand while its line was never received is reopened by a firm admin, and is then locked as usual", async () => {
        const rma = await rmaWith("A1001", "A1002");
        const challan = await sentChallan(rma, ["A1001", "A1002"]);
        const lock = { challanNumber: challan.number, challanId: challan.id, sent: true };
        await finalBeforeTheLock(rma.id, "A1001", "closed", { resolution: "repaired" });
        await finalBeforeTheLock(rma.id, "A1002", "rejected_for_service", { reason: "Liquid damage" });
        expect(await lockOf(rma.id, "A1001")).toEqual(lock);

        await refused(() => undo(rma.id, "A1001", w.emp), 403, "Only a firm admin can reopen a unit that is Closed.");
        expect(await undo(rma.id, "A1001")).toMatchObject({ undoneStatus: "closed", restoredStatus: "gone_for_service", reopened: true });
        expect(await undo(rma.id, "A1002")).toMatchObject({ undoneStatus: "rejected_for_service", restoredStatus: "gone_for_service", reopened: true });
        expect((await unitsOf(rma.id)).map((i) => [i.status, "closedAt" in i])).toEqual([["gone_for_service", false], ["gone_for_service", false]]);

        // Live again, so the challan holds it: by hand it is refused, on the challan it is received.
        await refused(() => move(rma.id, "A1001", "back_from_service"), 409, challanLockMessage("A1001", lock));
        await receive(challan.id, "A1001");
        expect(await statusOf(rma.id, "A1001")).toBe("back_from_service");
    });

    it("once such a unit has been received on the challan the receive is undone there first, and then the reopen goes through", async () => {
        const rma = await rmaWith("A1001");
        const challan = await sentChallan(rma, ["A1001"]);
        await finalBeforeTheLock(rma.id, "A1001", "closed", { resolution: "repaired" });
        await receive(challan.id, "A1001");
        expect(await statusOf(rma.id, "A1001")).toBe("closed");
        await refused(
            () => undo(rma.id, "A1001"),
            409,
            `A1001 has since been received from the service center on transport challan ${challan.number}, so it can no longer be reopened. Undo the receive on the challan first.`
        );
        await reverseReceive(challan.id, "A1001");
        expect(await undo(rma.id, "A1001")).toMatchObject({ undoneStatus: "closed", restoredStatus: "gone_for_service", reopened: true });
        expect(await lockOf(rma.id, "A1001")).toEqual({ challanNumber: challan.number, challanId: challan.id, sent: true });
    });
});

describe("who may reopen", () => {
    it("a firm admin or the owner; any other caller, one with no role included, is refused (403)", async () => {
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "in_house_repair");
        await move(rma.id, "A1001", "closed", { resolution: "repaired" });
        const message = "Only a firm admin can reopen a unit that is Closed.";
        for (const role of [undefined, "", "employee", "engineer", "branchManager", "customer", "service-center", "FIRMADMIN"]) {
            await refused(() => undo(rma.id, "A1001", { id: w.emp.id, role }), 403, message);
        }
        expect(await undo(rma.id, "A1001", { id: w.admin.id, role: "owner" })).toMatchObject({ reopened: true, restoredStatus: "in_house_repair" });
        await move(rma.id, "A1001", "closed", { resolution: "repaired" });
        expect(await undo(rma.id, "A1001", { id: w.admin.id, role: "firmAdmin" })).toMatchObject({ reopened: true, restoredStatus: "in_house_repair" });
        // An undo that is not a reopen needs no role.
        expect(await undo(rma.id, "A1001", { id: w.emp.id })).toMatchObject({ reopened: false, restoredStatus: "in_for_service" });
    });
});

describe("a replacement that was taken back is not read as a replacement", () => {
    it("the warranty lineage and the search serials leave out the undone serial and keep the one given afterwards", async () => {
        const rma = await rmaWith("L1");
        await replace(rma.id, "L1", "TYPO-9");
        await undo(rma.id, "L1");
        await replace(rma.id, "L1", "REAL-9");
        const s = await svc();

        const typo = await s.findReplacementLineage(w.firmId, "TYPO-9", w.contactId);
        expect(typo).toEqual({ hasHistory: false, history: [], sameCustomer: null });
        const real = await s.findReplacementLineage(w.firmId, "REAL-9", w.contactId);
        expect(real.hasHistory).toBe(true);
        expect(real.history.map((hop) => [hop.fromSerial, hop.toSerial])).toEqual([["L1", "REAL-9"]]);
        expect(real.sameCustomer).toMatchObject({ oldSerialNumber: "L1", rmaCode: rma.rmaCode });

        expect(rmaReplacementSerials(await getRma(w, rma.id))).toEqual(["REAL-9", "L1"]);
        // The history form saves the flag as text: that counts as undone too.
        expect(rmaReplacementSerials({ statusUpdates: [{ details: { reversed: "true", replacements: [{ oldSerial: "A", newSerial: "B" }] } }, { details: { voided: true, replacements: [{ oldSerial: "C", newSerial: "D" }] } }] })).toEqual([]);
    });

    it("Resend Notification: a close that was reopened is not a status the request has reached", async () => {
        await w.db.collection("firms").updateOne({ _id: w.firmOid }, { $set: { enableWhatsApp: true } });
        const rma = await rmaWith("A1001");
        await move(rma.id, "A1001", "in_house_repair");
        await move(rma.id, "A1001", "closed", { resolution: "repaired" });
        const whatsapp = await import("@/lib/whatsapp-utils");
        const sent = vi.spyOn(whatsapp, "sendWhatsAppMessage");
        const s = await svc();

        expect(await s.resendWhatsAppNotification(rma.id, w.firmId, w.emp.id, "closed")).toBe(true);
        expect(sent).toHaveBeenCalledTimes(1);

        await undo(rma.id, "A1001");
        sent.mockClear();
        const error = await rejects(s.resendWhatsAppNotification(rma.id, w.firmId, w.emp.id, "closed"));
        expect(error.message).toBe("Status 'closed' has not been reached for this request.");
        expect(sent).not.toHaveBeenCalled();
        // The status the unit is in again can still be sent.
        expect(await s.resendWhatsAppNotification(rma.id, w.firmId, w.emp.id, "in_house_repair")).toBe(true);
        expect(sent).toHaveBeenCalledTimes(1);

        await undo(rma.id, "A1001", w.emp);
        const none = await rejects(s.resendWhatsAppNotification(rma.id, w.firmId, w.emp.id, "in_house_repair"));
        expect(none.message).toBe("Status 'in_house_repair' has not been reached for this request.");
    });

    it("the anchor backfill script links the replacement that stands, not the one that was undone", async () => {
        const legacy = await seedFirm("Legacy Firm", "inherit");
        const contact = await seedContact(legacy, "Customer X");
        const at = (d: string) => new Date(`${d}T10:00:00Z`);
        const row = (newSerial: string, when: string, extra: Record<string, any> = {}) => ({ _id: new ObjectId(), status: "same_day_replacement", updatedAt: at(when), details: { item: "BF-L001", replacements: [{ oldSerial: "BF-L001", newSerial }], ...extra } });
        await legacy.db.collection("serviceRequests").insertOne({
            firmId: legacy.firmOid, contactId: new ObjectId(contact), rmaCode: "R-1", status: "closed", createdAt: at("2026-03-01"), updatedAt: at("2026-03-01"),
            servicedProducts: [{ productId: new ObjectId(legacy.productId), productName: "Split AC", companyId: new ObjectId(legacy.companyId), companyName: "Acme", quantity: 1, items: [{ serialNumber: "BF-L001", problemDescription: "x", purchaseDate: at("2026-02-05"), inWarranty: true, status: "same_day_replacement" }] }],
            statusUpdates: [row("BF-TYPO9", "2026-04-01", { reversed: true, voided: true }), row("BF-REAL9", "2026-04-02")],
        });

        const out = fs.mkdtempSync(path.join(os.tmpdir(), "anchor-bf-guards-"));
        const run = spawnSync(process.execPath, [path.resolve("node_modules/tsx/dist/cli.mjs"), path.resolve("scripts/backfill-serial-anchors.ts"), `--confirm=${process.env.MONGODB_DB}`, `--out=${out}`, "--run-id=guards1"], { env: process.env, encoding: "utf8" });
        expect(run.status, run.stderr).toBe(0);
        const rows: any[] = JSON.parse(fs.readFileSync(path.join(out, "report.json"), "utf8")).rows;
        const of = (serial: string) => rows.find((r) => String(r.serial).toUpperCase() === serial);
        expect(of("BF-REAL9")).toMatchObject({ kind: "replacement", rootSerial: "BF-L001", rootDate: "2026-02-05" });
        expect(of("BF-TYPO9")).toBeUndefined();
        expect(of("BF-L001")).toMatchObject({ kind: "root" });
    }, 120_000);
});

describe("a status change is saved even when what follows it fails", () => {
    it("a close stays saved, with its payment and the OTP used, when the delivery challan or the WhatsApp message cannot be made", async () => {
        await w.db.collection("firms").updateOne({ _id: w.firmOid }, { $set: { enableWhatsApp: true } });
        const rma = await rmaWith("A1001", "A1002");
        const pdf = vi.spyOn(await import("@/lib/pdf-utils"), "generateDeliveryChallan").mockRejectedValue(new Error("PDF service down"));
        const whatsapp = vi.spyOn(await import("@/lib/whatsapp-utils"), "sendWhatsAppMessage").mockRejectedValue(new Error("WhatsApp down"));
        const s = await svc();

        // Not final: only the message is sent.
        await s.updateServiceRequestItemStatus(rma.id, "A1001", w.firmId, w.emp.id, "in_house_repair", {}, undefined, true);
        expect(whatsapp).toHaveBeenCalledTimes(1);
        expect(await statusOf(rma.id, "A1001")).toBe("in_house_repair");

        await plantOtp(rma.id, ["A1001"]);
        await s.updateServiceRequestItemStatus(rma.id, "A1001", w.firmId, w.emp.id, "closed", { resolution: "repaired", totalAmount: 500, amountCollectedNow: 200 }, OTP, true);
        expect(pdf).toHaveBeenCalledTimes(1);
        const doc = await getRma(w, rma.id);
        expect(await statusOf(rma.id, "A1001")).toBe("closed");
        expect(doc.pendingOtp).toBeNull();
        expect(doc.payments.map((p: any) => p.amount)).toEqual([200]);
        expect(doc.finalChallanUrl ?? null).toBeNull();
        expect((await lastRow(rma.id, "A1001")).details).toMatchObject({ from: "in_house_repair", to: "closed", totalAmount: 500 });
    });
});
