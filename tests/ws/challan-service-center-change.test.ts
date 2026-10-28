// Changing a transport challan's service center while it is open (PUT /api/firm-admin/transport-challans/[id]).
import { SignJWT } from "jose";
import { ObjectId } from "mongodb";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type Actor, createRma, resetAll, seedFirm, type World } from "./helpers";

const pdfCalls = vi.hoisted(() => [] as { receiverName: string; challanCenterName: string }[]);
vi.mock("@/lib/pdf-utils", () => ({
    generateTransportChallan: async (_firm: any, receiver: any, challan: any) => {
        pdfCalls.push({ receiverName: receiver?.name, challanCenterName: challan?.serviceCenterName });
        return `https://files.test/transport-${pdfCalls.length}.pdf`;
    },
    generateRmaSlip: async () => "https://files.test/rma.pdf",
    generateDeliveryChallan: async () => "https://files.test/challan.pdf",
    generateSubscriptionReceipt: async () => "https://files.test/receipt.pdf",
    generateFieldServiceReport: async () => "https://files.test/fsr.pdf",
    generateDirectStockBillInvoice: async () => "https://files.test/bill.pdf",
    buildFieldServiceReport: () => ({}),
    regeneratePdfsForRequest: async () => undefined,
    deletePdfByUrl: async () => undefined,
}));

let w: World;
let centerA: ObjectId;
let centerB: ObjectId;
let rma: { id: string; rmaCode: string };
let challanId: string;

async function addCenter(firmOid: ObjectId, name: string, phone: string) {
    const _id = new ObjectId();
    await w.db.collection("service_contacts").insertOne({ _id, firmId: firmOid, name, phone, address: `${name} road`, createdAt: new Date() });
    return _id;
}

async function token(user: Pick<Actor, "id" | "role" | "firmId">) {
    return new SignJWT({ id: user.id, role: user.role, firmId: user.firmId }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode(process.env.JWT_SECRET_KEY!));
}

async function put(body: Record<string, unknown>, user: Pick<Actor, "id" | "role" | "firmId"> = w.admin) {
    const { PUT } = await import("@/app/api/firm-admin/transport-challans/[id]/route");
    const req = new NextRequest(`http://localhost/api/firm-admin/transport-challans/${challanId}`, {
        method: "PUT",
        headers: { "content-type": "application/json", authorization: `Bearer ${await token(user)}` },
        body: JSON.stringify(body),
    });
    const res = await PUT(req, { params: Promise.resolve({ id: challanId }) });
    return { status: res.status as number, json: await res.json() };
}

const challan = () => w.db.collection("transportChallans").findOne({ _id: new ObjectId(challanId) }) as Promise<any>;

beforeEach(async () => {
    await resetAll();
    pdfCalls.length = 0;
    w = await seedFirm("Firm A", "off");
    centerA = await addCenter(w.firmOid, "Zoel India", "9598640640");
    centerB = await addCenter(w.firmOid, "Crown Service", "9811111111");
    rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
    const svc = await import("@/lib/services/transportChallan.service");
    const created: any = await svc.createTransportChallan(
        { serviceCenterId: centerA.toString(), serviceCenterName: "Zoel India", items: [{ serviceRequestId: rma.id, serialNumber: "A1001", productName: "Split AC", modelNo: "X1", problemDescription: "No power" }] },
        w.firmId, w.admin.id, "Admin"
    );
    challanId = created._id.toString();
    await w.db.collection("transportChallans").updateOne({ _id: created._id }, { $set: { pdfUrl: "https://files.test/old.pdf" } });
});

describe("changing the service center of an open challan", () => {
    it("moves the challan, takes the name from the firm's record and regenerates the PDF for the new receiver", async () => {
        const res = await put({ serviceCenterId: centerB.toString(), serviceCenterName: "Typed By Client", notes: "Send to Crown instead" });
        expect(res.status).toBe(200);

        const saved = await challan();
        expect(saved.serviceCenterId.toString()).toBe(centerB.toString());
        expect(saved.serviceCenterName).toBe("Crown Service");
        expect(saved.notes).toBe("Send to Crown instead");
        expect(saved.status).toBe("open");
        expect(saved.pdfUrl).not.toBe("https://files.test/old.pdf");
        expect(pdfCalls.at(-1)).toEqual({ receiverName: "Crown Service", challanCenterName: "Crown Service" });
    });

    it("keeps the items and their repair cycle", async () => {
        const before = await challan();
        await put({ serviceCenterId: centerB.toString() });
        const after = await challan();
        expect(after.items).toHaveLength(1);
        expect(after.items[0]).toMatchObject({ serialNumber: "A1001", cycleNumber: before.items[0].cycleNumber });
        const cycles = await w.db.collection("repairCycles").find({ challanId: new ObjectId(challanId) }).toArray();
        expect(cycles.length).toBeGreaterThan(0);
    });

    it("is refused once the challan has been sent, but other edits still work", async () => {
        await w.db.collection("transportChallans").updateOne({ _id: new ObjectId(challanId) }, { $set: { status: "sent" } });
        const res = await put({ serviceCenterId: centerB.toString() });
        expect(res.status).toBe(409);
        expect(res.json.error).toMatch(/only be changed while the challan is open/);
        expect((await challan()).serviceCenterId.toString()).toBe(centerA.toString());

        // Sending the current center back (or no center at all) is not a change.
        const notesOnly = await put({ serviceCenterId: centerA.toString(), notes: "Fragile" });
        expect(notesOnly.status).toBe(200);
        expect((await challan()).notes).toBe("Fragile");
    });

    it("refuses another firm's service center and bad ids", async () => {
        const otherFirm = new ObjectId();
        const foreign = await addCenter(otherFirm, "Other Firm Center", "9822222222");
        expect((await put({ serviceCenterId: foreign.toString() })).status).toBe(404);
        expect((await put({ serviceCenterId: "not-an-id" })).status).toBe(400);
        expect((await put({ serviceCenterId: 12345 })).status).toBe(400);
        expect((await challan()).serviceCenterId.toString()).toBe(centerA.toString());
    });

    it("is refused when an item was already received", async () => {
        await w.db.collection("transportChallans").updateOne({ _id: new ObjectId(challanId) }, { $set: { "items.0.received": true } });
        const res = await put({ serviceCenterId: centerB.toString() });
        expect(res.status).toBe(409);
        expect(res.json.error).toMatch(/already received/);
    });

    it("is refused when the current center already accepted an item in its portal, but not for another center's acceptance", async () => {
        const acceptor = async (phone: string) => {
            const _id = new ObjectId();
            await w.db.collection("users").insertOne({ _id, role: "serviceCenter", name: "SC user", phone, status: "active" });
            await w.db.collection("serviceRequests").updateOne(
                { _id: new ObjectId(rma.id) },
                { $set: { "servicedProducts.$[].items.$[i].acceptedByServiceCenterId": _id } },
                { arrayFilters: [{ "i.serialNumber": "A1001" }] }
            );
        };

        await acceptor("9811111111"); // Crown's login: an old acceptance from another center doesn't block
        expect((await put({ serviceCenterId: centerB.toString() })).status).toBe(200);

        await w.db.collection("transportChallans").updateOne({ _id: new ObjectId(challanId) }, { $set: { serviceCenterId: centerA, serviceCenterName: "Zoel India" } });
        await acceptor("9598640640"); // Zoel's own login accepted the unit on this challan
        const res = await put({ serviceCenterId: centerB.toString() });
        expect(res.status).toBe(409);
        expect(res.json.error).toMatch(/Zoel India has already accepted A1001/);
    });
});
