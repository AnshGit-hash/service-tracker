// Receiving units back from a service center: the service center's remarks reach the RMA and the delivery
// challan, and the customer gets one WhatsApp per RMA once the receive is saved.
import { ObjectId } from "mongodb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createRma, resetAll, seedFirm, type World } from "./helpers";

const sent = vi.hoisted(() => [] as any[]);
const uploads = vi.hoisted(() => [] as Buffer[]);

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
// Only the real delivery challan generator (loaded with importActual below) reaches MinIO.
vi.mock("minio", () => ({
    Client: class {
        async putObject(_bucket: string, _name: string, buffer: Buffer) { uploads.push(buffer); }
        async removeObject() {}
    },
}));

let w: World;
let rma: { id: string; rmaCode: string };
let challanId: string;
const COURIER = { mode: "courier" as const, courierName: "DTDC", docketNumber: "D-100", totalCourierCharge: 0 };

const svc = () => import("@/lib/services/transportChallan.service");
const item = (serialNumber: string, remarks: string) => ({ originChallanId: challanId, serialNumber, action: "repaired" as const, repairCost: "0", newSerialNumber: "", remarks });
const rmaDoc = () => w.db.collection("serviceRequests").findOne({ _id: new ObjectId(rma.id) }) as Promise<any>;
const backEntry = async (serial: string) => (await rmaDoc()).statusUpdates.find((u: any) => u.status === "back_from_service" && u.details?.item === serial);

/** Text of a jsPDF document (its content streams are not compressed). */
const pdfText = (buffer: Buffer) => buffer.toString("latin1").replace(/\\([()\\])/g, "$1");

async function deliveryChallanText(serials: string[]) {
    const real = await vi.importActual<typeof import("@/lib/pdf-utils")>("@/lib/pdf-utils");
    const request = await rmaDoc();
    const firm = await w.db.collection("firms").findOne({ _id: w.firmOid });
    const contact = await w.db.collection("contacts").findOne({ _id: request.contactId });
    uploads.length = 0;
    await real.generateDeliveryChallan(w.db, { ...firm, address: "1 Main Road", email: "a@x.test", phone: "9000000001" }, contact, request, "Emp", serials);
    return pdfText(uploads[0]);
}

beforeEach(async () => {
    await resetAll();
    w = await seedFirm("Firm A", "off");
    await w.db.collection("firms").updateOne({ _id: w.firmOid }, { $set: { enableWhatsApp: true } });
    const center = new ObjectId();
    await w.db.collection("service_contacts").insertOne({ _id: center, firmId: w.firmOid, name: "Zoel India", phone: "9598640640", address: "Shivpur", createdAt: new Date() });
    rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }, { serial: "A1002", date: "2026-02-05" }]);
    const s = await svc();
    const created: any = await s.createTransportChallan(
        {
            serviceCenterId: center.toString(), serviceCenterName: "Zoel India",
            items: ["A1001", "A1002"].map((serialNumber) => ({ serviceRequestId: rma.id, serialNumber, productName: "Split AC", modelNo: "X1", problemDescription: "No power" })),
        },
        w.firmId, w.admin.id, "Admin"
    );
    challanId = created._id.toString();
    await s.updateTransportChallanStatus(challanId, w.firmId, "sent", w.admin.id, COURIER);
    sent.length = 0; // RMA creation may have messaged the customer; only the receive matters here.
});

describe("service center remarks", () => {
    it("are copied onto the RMA's back-from-service entry", async () => {
        await (await svc()).receiveTransportChallanItems(w.firmId, w.emp.id, [item("A1001", "  Replaced power board and fuse "), item("A1002", "")], COURIER);
        expect((await backEntry("A1001")).details.serviceCenterRemarks).toBe("Replaced power board and fuse");
        expect((await backEntry("A1002")).details).not.toHaveProperty("serviceCenterRemarks");
    });

    it("are printed on the delivery challan", async () => {
        await (await svc()).receiveTransportChallanItems(w.firmId, w.emp.id, [item("A1001", "Replaced power board"), item("A1002", "")], COURIER);
        const text = await deliveryChallanText(["A1001", "A1002"]);
        expect(text).toContain("Service Center Remarks: Replaced power board");
        expect(text.match(/Service Center Remarks:/g)).toHaveLength(1);
    });

    it("are found on the transport challan for units received before they were copied to the RMA", async () => {
        await (await svc()).receiveTransportChallanItems(w.firmId, w.emp.id, [item("A1001", "Changed compressor relay"), item("A1002", "")], COURIER);
        await w.db.collection("serviceRequests").updateOne(
            { _id: new ObjectId(rma.id) },
            { $unset: { "statusUpdates.$[u].details.serviceCenterRemarks": "" } },
            { arrayFilters: [{ "u.status": "back_from_service" }] }
        );
        expect((await backEntry("A1001")).details).not.toHaveProperty("serviceCenterRemarks");
        expect(await deliveryChallanText(["A1001"])).toContain("Service Center Remarks: Changed compressor relay");
    });
});

describe("customer WhatsApp on receive", () => {
    it("sends one message per RMA listing every unit that came back", async () => {
        await (await svc()).receiveTransportChallanItems(w.firmId, w.emp.id, [item("A1001", "Replaced power board"), item("A1002", "")], COURIER);
        expect(sent).toHaveLength(1);
        const contact = await w.db.collection("contacts").findOne({ _id: new ObjectId(w.contactId) });
        const template = sent[0].messages[0].template;
        expect(sent[0].recipient_mobile_number).toBe(contact!.phone);
        expect(template.name).toBe("service_request_item_update");
        const body = template.components.find((c: any) => c.type === "body").parameters.map((p: any) => p.text);
        expect(body[0]).toBe("Rahul");
        expect(body[1]).toBe(rma.rmaCode);
        expect(body[2]).toBe("- Split AC (A1001): Back From Service, - Split AC (A1002): Back From Service");
        // The service center's internal remarks are not sent to the customer.
        expect(JSON.stringify(sent[0])).not.toContain("power board");
    });

    it("sends nothing when the firm has WhatsApp turned off", async () => {
        await w.db.collection("firms").updateOne({ _id: w.firmOid }, { $set: { enableWhatsApp: false } });
        await (await svc()).receiveTransportChallanItems(w.firmId, w.emp.id, [item("A1001", "")], COURIER);
        expect(sent).toHaveLength(0);
        expect(await backEntry("A1001")).toBeTruthy();
    });

    it("sends nothing when the receive fails", async () => {
        const s = await svc();
        await s.receiveTransportChallanItems(w.firmId, w.emp.id, [item("A1001", "")], COURIER);
        sent.length = 0;
        await expect(s.receiveTransportChallanItems(w.firmId, w.emp.id, [item("A1001", "")], COURIER)).rejects.toThrow(/already marked received/);
        expect(sent).toHaveLength(0);
    });

    it("a second receive for the rest of the RMA sends its own message for just those units", async () => {
        const s = await svc();
        await s.receiveTransportChallanItems(w.firmId, w.emp.id, [item("A1001", "")], COURIER);
        await s.receiveTransportChallanItems(w.firmId, w.emp.id, [item("A1002", "")], COURIER);
        expect(sent).toHaveLength(2);
        const lastBody = sent[1].messages[0].template.components.find((c: any) => c.type === "body").parameters[2].text;
        expect(lastBody).toBe("- Split AC (A1002): Back From Service");
    });
});
