// The RMA screen against real data: the row the dashboard list handed it can be out of date (a unit received on the
// Transport Challans tab, a close that was reopened), so the screen loads the RMA again when it opens. These tests
// take the list row, change the RMA the way the other tab does, read what the screen loads
// (GET /api/employee/service-requests/[id]) and check what each of the two makes the screen show.
import { SignJWT } from "jose";
import { ObjectId } from "mongodb";
import { NextRequest } from "next/server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { manualNextStatuses } from "@/lib/utils/service-status-rules";
import { type Actor, createRma, resetAll, seedFirm, type World } from "./helpers";

let role: Actor["role"] = "employee";
vi.mock("@/components/auth-provider", () => ({ useAuth: () => ({ user: { id: "u1", role, firmId: "f1" } }) }));

let w: World;
let center: ObjectId;
const OTP = "123456";

const tc = () => import("@/lib/services/transportChallan.service");
const sr = () => import("@/lib/services/serviceRequest.service");
const screen = () => import("@/components/modals/service-details-modal");

beforeEach(async () => {
    await resetAll();
    role = "employee";
    w = await seedFirm("Firm A", "off");
    center = new ObjectId();
    await w.db.collection("service_contacts").insertOne({ _id: center, firmId: w.firmOid, name: "Zoel India", phone: "9598640640", address: "Shivpur", createdAt: new Date() });
});

async function get(handler: any, user: Actor, params: Record<string, string> = {}) {
    const token = await new SignJWT({ id: user.id, role: user.role, firmId: user.firmId }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode(process.env.JWT_SECRET_KEY!));
    const res = await handler(new NextRequest("http://localhost/x", { headers: { authorization: `Bearer ${token}` } }), { params: Promise.resolve(params) });
    return { status: res.status as number, json: await res.json() };
}
/** The row of this RMA as the dashboard list has it. */
async function listRow(rmaId: string, user: Actor = w.emp) {
    const { GET } = await import("@/app/api/employee/service-requests/route");
    const res = await get(GET, user);
    expect(res.status).toBe(200);
    return res.json.find((r: any) => r.id === rmaId);
}
/** What the screen loads when it opens. */
async function loaded(rmaId: string, user: Actor = w.emp) {
    const { GET } = await import("@/app/api/employee/service-requests/[id]/route");
    const res = await get(GET, user, { id: rmaId });
    expect(res.status).toBe(200);
    return res.json;
}
const unitOf = (request: any, serial: string) => request.servicedProducts.flatMap((p: any) => p.items).find((i: any) => i.serialNumber === serial);
async function shown(service: any) {
    const { ServiceDetailsModal } = await screen();
    return renderToStaticMarkup(createElement(ServiceDetailsModal, { service, onClose: () => undefined, onStatusUpdate: () => undefined, firmDetails: null }));
}
const buttons = (html: string) => Array.from(html.matchAll(/<button\b[^>]*>(.*?)<\/button>/g)).map((m) => m[1].replace(/<[^>]*>/g, "").trim());

async function plantOtp(rmaId: string, serials: string[]) {
    await w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rmaId) }, { $set: { pendingOtp: { code: OTP, expiry: new Date(Date.now() + 600_000), generatedAt: new Date(), attempts: 0, resendCount: 1, serialNumbers: serials } } });
}
const move = async (rmaId: string, serial: string, status: string, details: Record<string, unknown> = {}, otp?: string) =>
    (await sr()).updateServiceRequestItemStatus(rmaId, serial, w.firmId, w.emp.id, status as any, details, otp, false);

describe("a unit received on the Transport Challans tab while the dashboard still holds the old row", () => {
    it("the list row still shows it locked; what the screen loads shows it back and free, with Closed on offer and Undo", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }, { serial: "A1002", date: "2026-02-05" }]);
        const created: any = await (await tc()).createTransportChallan(
            { serviceCenterId: center.toString(), serviceCenterName: "Zoel India", items: [{ serviceRequestId: rma.id, rmaCode: rma.rmaCode, customerName: "Rahul", serialNumber: "A1001", productName: "Split AC", modelNo: "X1", problemDescription: "No power" }] },
            w.firmId, w.admin.id, "Admin"
        );
        const challanId = created._id.toString();
        const logistics = { mode: "courier" as const, courierName: "DTDC", docketNumber: "D-100", totalCourierCharge: 0 };
        await (await tc()).updateTransportChallanStatus(challanId, w.firmId, "sent", w.admin.id, logistics);

        // The dashboard loads its list now; the operator reads the note and goes to receive the unit.
        const stale = await listRow(rma.id);
        expect(unitOf(stale, "A1001")).toMatchObject({ status: "gone_for_service", onChallan: { challanNumber: created.challanNumber, challanId, sent: true } });
        expect(manualNextStatuses(unitOf(stale, "A1001").status, unitOf(stale, "A1001").onChallan)).toEqual(["same_day_replacement"]);
        const staleHtml = await shown(stale);
        expect(staleHtml).toContain(`Out on transport challan ${created.challanNumber}. Receive it on the challan first, then update it here.`);
        expect(buttons(staleHtml)).not.toContain("Undo last status");

        await (await tc()).receiveTransportChallanItems(w.firmId, w.emp.id, [{ originChallanId: challanId, serialNumber: "A1001", action: "repaired", repairCost: "300", newSerialNumber: "", remarks: "" }], logistics);

        // Nothing told the dashboard, so its row is unchanged; the screen's own load has the unit as it is now.
        const fresh = await loaded(rma.id);
        expect(fresh.id).toBe(rma.id);
        expect(fresh.rmaCode).toBe(stale.rmaCode);
        expect(Array.isArray(fresh.servicedProducts)).toBe(true);
        expect(unitOf(fresh, "A1001").status).toBe("back_from_service");
        expect(unitOf(fresh, "A1001")).not.toHaveProperty("onChallan");
        expect(unitOf(fresh, "A1002").status).toBe("in_for_service");
        expect(manualNextStatuses(unitOf(fresh, "A1001").status, unitOf(fresh, "A1001").onChallan)).toContain("closed");
        expect(fresh.statusUpdates.filter((u: any) => u.status === "back_from_service" && u.details?.item === "A1001")).toHaveLength(1);
        expect(fresh.statusUpdates.length).toBeGreaterThan(stale.statusUpdates.length);
        // The unit is under warranty with no damage marked, so the company bears the service center's charge:
        // the fresh load carries it, and the customer is not billed for it.
        expect(fresh.collectible).toMatchObject({ serviceCharge: 0, amountDue: 0, companyBorne: 300 });

        const freshHtml = await shown(fresh);
        expect(freshHtml).not.toContain("Receive it on the challan first");
        expect(freshHtml).not.toContain("transport challan");
        expect(buttons(freshHtml)).toContain("Undo last status");

        // A replacement picked from the old row still stands; nothing else would have been offered there.
        const { pendingChangesStillOffered } = await screen();
        const replace = { serialNumber: "A1001", newStatus: "same_day_replacement" as const, details: {} };
        expect(pendingChangesStillOffered(stale, [replace])).toEqual([replace]);
        expect(pendingChangesStillOffered(fresh, [replace])).toEqual([replace]);
        expect(pendingChangesStillOffered(stale, [{ ...replace, newStatus: "closed" }])).toEqual([]);
        expect(pendingChangesStillOffered(fresh, [{ ...replace, newStatus: "closed" }])).toHaveLength(1);
    });

    it("the RMA of another firm is not loaded", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        const other = await seedFirm("Firm B", "off");
        const { GET } = await import("@/app/api/employee/service-requests/[id]/route");
        const res = await get(GET, other.emp, { id: rma.id });
        expect(res.status).toBe(404);
        expect(res.json).toEqual({ error: "Service request not found or access denied." });
    });
});

describe("Resend Notification after a close is reopened", () => {
    it("Closed counts as reached on the row from before the reopen and no longer on what the screen loads", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        await move(rma.id, "A1001", "in_house_repair", { serviceCenterSource: "manual", serviceCenterName: "Own bench" });
        await plantOtp(rma.id, ["A1001"]);
        await move(rma.id, "A1001", "closed", { resolution: "repaired", handoverNotes: "Handed over" }, OTP);

        const { reachedLiveStatuses } = await screen();
        const stale = await listRow(rma.id);
        expect(unitOf(stale, "A1001").status).toBe("closed");
        expect(reachedLiveStatuses(stale.statusUpdates).has("closed")).toBe(true);

        await (await sr()).undoLastStatusChange(rma.id, "A1001", w.firmId, { id: w.admin.id, role: "firmAdmin" }, "Closed by mistake");

        const fresh = await loaded(rma.id, w.admin);
        expect(unitOf(fresh, "A1001").status).toBe("in_house_repair");
        // The close row is still in the history, marked as taken back, and does not count.
        expect(fresh.statusUpdates.filter((u: any) => u.status === "closed")).toHaveLength(1);
        const reached = reachedLiveStatuses(fresh.statusUpdates);
        expect(reached.has("closed")).toBe(false);
        expect(reached.has("in_house_repair")).toBe(true);
        expect(reached.has("in_for_service")).toBe(true);

        // The firm admin is offered Undo for the reopened unit, not Reopen.
        role = "firmAdmin";
        const html = await shown(fresh);
        expect(buttons(html)).toContain("Undo last status");
        expect(buttons(html)).not.toContain("Reopen");
    });
});
