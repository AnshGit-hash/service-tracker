// POST .../bill-preview: the bill the mobile app shows while a closing form is filled in. It saves nothing, and it says
// what the RMA is billed once the same entry is saved.
import { SignJWT } from "jose";
import { ObjectId } from "mongodb";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getRma, resetAll, rmaBody, seedFirm, type Actor, type World } from "./helpers";

vi.mock("@/lib/whatsapp-utils", () => ({
    sendWhatsAppMessage: async () => true,
    sendWhatsAppMessageDetailed: async () => ({ ok: true }),
    notifyOnSiteCreation: async () => true,
    notifyEngineerAssigned: async () => true,
    notifyEngineerAssignmentDetails: async () => true,
    notifyOnSiteOtp: async () => true,
    notifyOnSiteClosure: async () => true,
    notifyDirectStockBill: async () => true,
}));

const OTP = "123456";
let w: World;
let id: string;

const sr = () => import("@/lib/services/serviceRequest.service");

async function call(handler: any, method: string, params: Record<string, string>, body?: unknown, actor: Actor = w.emp) {
    const token = await new SignJWT({ id: actor.id, role: actor.role, firmId: actor.firmId }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode(process.env.JWT_SECRET_KEY!));
    const response: Response = await handler(
        new NextRequest("http://localhost/x", { method, headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }),
        { params: Promise.resolve(params) }
    );
    return { status: response.status, body: await response.json() };
}
async function preview(body: unknown, rmaId = id, actor: Actor = w.emp) {
    const { POST } = await import("@/app/api/employee/service-requests/[id]/bill-preview/route");
    return call(POST, "POST", { id: rmaId }, body, actor);
}
async function loaded() {
    const { GET } = await import("@/app/api/employee/service-requests/[id]/route");
    return (await call(GET, "GET", { id })).body;
}
async function save(updates: any[], otp?: string) {
    if (otp) await w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(id) }, { $set: { pendingOtp: { code: OTP, expiry: new Date(Date.now() + 600_000), generatedAt: new Date(), attempts: 0, resendCount: 1, serialNumbers: updates.map((u) => u.serialNumber) } } });
    const { PUT } = await import("@/app/api/employee/service-requests/[id]/batch-status-update/route");
    expect(await call(PUT, "PUT", { id }, { updates, ...(otp ? { otp } : {}) })).toMatchObject({ status: 200 });
}

/** Two units out of warranty: SN-A with an estimate of 500 from intake, SN-B with none. */
beforeEach(async () => {
    await resetAll();
    w = await seedFirm("Firm A", "off");
    const body: any = rmaBody(w, [{ serial: "SN-A", date: "2026-02-05" }, { serial: "SN-B", date: "2026-02-05" }]);
    for (const [index, serviceCharge] of [500, 0].entries()) Object.assign(body.servicedProducts[0].items[index], { inWarranty: false, serviceCharge });
    const created = await (await sr()).createServiceRequest(body, w.firmId, w.emp.id);
    id = created._id.toString();
});

const repair = (serialNumber: string, cost: number) => ({
    serialNumber, newStatus: "in_house_repair",
    details: { engineerName: "Ravi", partsAndServices: cost ? [{ name: "Fan", cost }] : [], repairCharge: cost, chargeTo: "customer", chargeToReason: "" },
});
const close = (serialNumber: string, cost: number, extra: Record<string, unknown> = {}) => ({
    serialNumber, newStatus: "closed",
    details: { resolution: "repaired", partsAndServices: cost ? [{ name: "Gas", cost }] : [], repairCost: cost, totalAmount: cost, chargeTo: "customer", chargeToReason: "", handoverMode: "person", receivedByName: "Meera", ...extra },
});

describe("bill preview", () => {
    it("is the bill the RMA gets when the same entry is saved, and it saves nothing", async () => {
        await save([repair("SN-A", 300)]);
        const before = await getRma(w, id);
        const repairId = (await loaded()).statusUpdates.at(-1).id;
        const typed = { serialNumber: "SN-A", entry: { status: "closed", details: { totalAmount: 120, chargeTo: "customer" } } };
        const answer = await preview(typed);
        expect(answer).toMatchObject({ status: 200, body: { estimateOnBill: false, estimateLeftOff: 0, bill: { customerTotal: 420, companyBorne: 0 } } });
        const lines = answer.body.bill.lines;
        expect(lines.map((line: any) => [line.pending, line.payer])).toEqual([[false, "customer"], [true, "customer"]]);
        expect(lines[0].editId).toBe(repairId);
        expect(await getRma(w, id)).toEqual(before);

        await save([close("SN-A", 120)], OTP);
        expect((await loaded()).collectible.amountDue).toBe(answer.body.bill.rmaTotal);
    });

    it("shows the intake estimate until a charge is typed, and what the company takes on", async () => {
        await save([repair("SN-A", 0)]);
        expect((await preview({ serialNumber: "SN-A" })).body).toMatchObject({ estimateOnBill: true, estimateLeftOff: 0, bill: { customerTotal: 500 } });
        expect((await preview({ serialNumber: "SN-A", entry: { status: "closed", details: { totalAmount: 900, chargeTo: "customer" } } })).body).toMatchObject({ estimateOnBill: true, bill: { customerTotal: 900 } });
        expect((await preview({ serialNumber: "SN-A", entry: { status: "closed", details: { totalAmount: 900, chargeTo: "company" } } })).body.bill).toMatchObject({ customerTotal: 0, companyBorne: 900 });
    });

    it("counts the changes that wait on other units in the RMA total", async () => {
        await save([repair("SN-A", 300), repair("SN-B", 200)]);
        const waiting = [close("SN-B", 50, { amountCollectedNow: 250 })];
        expect((await preview({ serialNumber: "SN-A", waiting })).body.bill).toMatchObject({ customerTotal: 300, rmaTotal: 550, received: 250, balance: 300 });
    });

    it("judges the estimate without the entry that is being edited", async () => {
        await save([repair("SN-A", 0)]);
        await save([close("SN-A", 120)], OTP);
        const closing = ((await loaded()).statusUpdates as any[]).at(-1);
        expect((await preview({ serialNumber: "SN-A" })).body.estimateOnBill).toBe(false);
        expect((await preview({ serialNumber: "SN-A", withoutEntryId: closing.id })).body.estimateOnBill).toBe(true);
    });

    it("refuses what it cannot read, and other firms", async () => {
        for (const body of [
            {},
            { serialNumber: "SN-A", entry: { status: "gone_for_service", details: {} } },
            { serialNumber: "SN-A", entry: { status: "closed" } },
            { serialNumber: "SN-A", waiting: [{ serialNumber: "SN-B" }] },
            { serialNumber: "SN-A", waiting: "x" },
            { serialNumber: "SN-A", entry: { status: "closed", details: { totalAmount: { toString: 1 } } } },
        ]) expect((await preview(body)).status, JSON.stringify(body)).toBe(400);
        expect((await preview({ serialNumber: "SN-Z" })).status).toBe(404);
        expect((await preview({ serialNumber: "SN-A" }, new ObjectId().toString())).status).toBe(404);
        expect((await preview({ serialNumber: "SN-A" }, "not-an-id")).status).toBeLessThan(500);

        const other = await seedFirm("Firm B", "off");
        expect((await preview({ serialNumber: "SN-A" }, id, other.emp)).status).toBe(404);
        expect((await preview({ serialNumber: "SN-A" }, id, w.admin)).status).toBe(200);
    });
});
