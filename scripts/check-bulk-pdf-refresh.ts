/**
 * Scenario check for "refresh the PDFs of a contact's other RMAs" (POST /api/employee/service-requests/
 * bulk-update-pdfs), run against a THROWAWAY local MongoDB:
 *
 *   MONGODB_URI=mongodb://127.0.0.1:27099 MONGODB_DB=bulk_pdf npx tsx scripts/check-bulk-pdf-refresh.ts
 *
 * The route used to pass the firm id and the request id in each other's place, so the firm was never
 * found and every call answered "Could not find firm or contact details." The native `canvas` module and
 * MinIO are stubbed; the PDFs that would have been uploaded are kept so their text can be read.
 */
import Module from "module";
const uploaded: { name: string; text: string }[] = [];
const origLoad = (Module as any)._load;
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
(Module as any)._load = function (request: string, ...rest: any[]) {
    if (request === "canvas") {
        const ctx: any = new Proxy({}, { get: (_t, k) => (k === "canvas" ? undefined : () => ({ width: 1 })), set: () => true });
        return { createCanvas: () => ({ getContext: () => ctx, toDataURL: () => PNG, width: 200, height: 200 }) };
    }
    if (request === "minio") {
        return {
            Client: class {
                async putObject(_bucket: string, name: string, buffer: Buffer) { uploaded.push({ name, text: buffer.toString("latin1").replace(/\\([()])/g, "$1") }); }
                async removeObject() {}
            },
        };
    }
    return origLoad.call(this, request, ...rest);
};
import { ObjectId } from "mongodb";

const uri = process.env.MONGODB_URI ?? "";
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)/.test(uri)) {
    console.error("Refusing to run: MONGODB_URI must be a local mongod (this script wipes the database).");
    process.exit(2);
}
let failures = 0;
const check = (name: string, ok: boolean, extra = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  ${extra}`}`); if (!ok) failures++; };
const throwsWith = async (fn: () => Promise<unknown> | unknown, re: RegExp) => { try { await fn(); return false; } catch (e: any) { return re.test(e?.message ?? ""); } };

async function main() {
    const { connectToDatabase } = await import("../lib/mongodb");
    const svc = await import("../lib/services/serviceRequest.service");
    const { db } = await connectToDatabase();
    await db.dropDatabase();

    const firmId = new ObjectId(), otherFirmId = new ObjectId();
    const userId = new ObjectId();
    const meera = new ObjectId(), arun = new ObjectId(), stranger = new ObjectId();
    await db.collection("firms").insertMany([
        { _id: firmId, name: "Acme Repairs", address: "1 Main Road, Pune", email: "a@acme.test", phone: "9000000001" },
        { _id: otherFirmId, name: "Other Firm", address: "2 Side Road", email: "o@other.test", phone: "9000000002" },
    ]);
    await db.collection("users").insertOne({ _id: userId, name: "Asha", firmId });
    // Meera's number has just been corrected; her old RMAs still carry the old slip.
    await db.collection("contacts").insertMany([
        { _id: meera, firmId, name: "Meera Sharma", phone: "9822222222", type: "customer", address: "Flat 4, Baner", email: "" },
        { _id: arun, firmId, name: "Arun Rao", phone: "9833333333", type: "customer", address: "Aundh", email: "" },
        { _id: stranger, firmId: otherFirmId, name: "Stranger", phone: "9844444444", type: "customer", address: "Elsewhere", email: "" },
    ]);

    const item = (serial: string, status: string) => ({ serialNumber: serial, problemDescription: "No video", inWarranty: false, serviceCharge: 0, status, ...(status === "closed" ? { closedAt: new Date("2026-09-10") } : {}) });
    const rma = (code: string, contactId: ObjectId, status: string, serial: string, extra: any = {}) => ({
        _id: new ObjectId(), firmId, contactId, rmaCode: code, status, billReferenceNo: null, billImageUrl: null, overallServiceCharge: 0,
        rmaSlipUrl: "https://old.example/slips/OLD.pdf", finalChallanUrl: null, createdByUserId: userId, createdAt: new Date("2026-09-01"), updatedAt: new Date("2026-09-01"),
        servicedProducts: [{ productId: new ObjectId(), productName: "4MP Camera", model: "ZL-4MP", modelNo: "ZL-4MP", companyId: new ObjectId(), companyName: "Zoel", quantity: 1, items: [item(serial, status)] }],
        statusUpdates: [{ _id: new ObjectId(), status, updatedAt: new Date("2026-09-10"), updatedByUserId: userId, details: { item: serial } }],
        serviceCenterStatusUpdates: [], payments: [], ...extra,
    });
    const current = rma("2026-CUR001", meera, "in_for_service", "SN-CUR");
    const open = rma("2026-OPEN02", meera, "in_for_service", "SN-OPEN");
    const closed = rma("2026-DONE03", meera, "closed", "SN-DONE");
    const arunsRma = rma("2026-ARUN04", arun, "in_for_service", "SN-ARUN");
    const strangers = { ...rma("2026-STRG05", stranger, "in_for_service", "SN-STRG"), firmId: otherFirmId };
    await db.collection("serviceRequests").insertMany([current, open, closed, arunsRma, strangers]);
    const url = async (id: ObjectId) => (await db.collection("serviceRequests").findOne({ _id: id }) as any);

    // ---- what the route passes: this firm, this contact, the request being edited
    const n = await svc.bulkUpdatePdfsForContact({ contactId: String(meera), firmId: String(firmId), currentServiceId: String(current._id) });
    check("it reports the 2 other requests of that contact", n === 2, `got ${n}`);
    const slipNames = uploaded.filter((u) => u.name.startsWith("slips/")).map((u) => u.name).sort();
    check("RMA slips were rebuilt for the two others only", JSON.stringify(slipNames) === JSON.stringify(["slips/2026-DONE03.pdf", "slips/2026-OPEN02.pdf"]), JSON.stringify(slipNames));
    check("the slips carry the contact's current details", uploaded.filter((u) => u.name.startsWith("slips/")).every((u) => u.text.includes("9822222222") && u.text.includes("Meera Sharma")));
    check("the request being edited is left alone", (await url(current._id)).rmaSlipUrl === "https://old.example/slips/OLD.pdf");
    check("another customer's request is left alone", (await url(arunsRma._id)).rmaSlipUrl === "https://old.example/slips/OLD.pdf");
    check("another firm's request is left alone", (await url(strangers._id)).rmaSlipUrl === "https://old.example/slips/OLD.pdf");
    const o = await url(open._id), c = await url(closed._id);
    check("their stored slip links now point at the new files", o.rmaSlipUrl.endsWith("/slips/2026-OPEN02.pdf") && c.rmaSlipUrl.endsWith("/slips/2026-DONE03.pdf"), `${o.rmaSlipUrl} ${c.rmaSlipUrl}`);
    const challans = uploaded.filter((u) => u.name.startsWith("delivery-challans/")).map((u) => u.name);
    check("a closed RMA also gets its delivery challan rebuilt", JSON.stringify(challans) === JSON.stringify(["delivery-challans/2026-DONE03.pdf"]) && String(c.finalChallanUrl).endsWith("/delivery-challans/2026-DONE03.pdf"), JSON.stringify(challans));
    check("an open RMA gets no delivery challan", o.finalChallanUrl === null);

    // ---- things that must still fail, and say why
    check("an unknown contact is refused", await throwsWith(() => svc.bulkUpdatePdfsForContact({ contactId: String(new ObjectId()), firmId: String(firmId), currentServiceId: String(current._id) }), /Could not find firm or contact details/));
    check("an unknown firm is refused", await throwsWith(() => svc.bulkUpdatePdfsForContact({ contactId: String(meera), firmId: String(new ObjectId()), currentServiceId: String(current._id) }), /Could not find firm or contact details/));
    const before = uploaded.length;
    check("another firm's contact cannot be refreshed from this firm", await throwsWith(() => svc.bulkUpdatePdfsForContact({ contactId: String(stranger), firmId: String(firmId), currentServiceId: String(current._id) }), /Could not find firm or contact details/) && uploaded.length === before);
    const none = await svc.bulkUpdatePdfsForContact({ contactId: String(arun), firmId: String(firmId), currentServiceId: String(arunsRma._id) });
    check("a contact with no other requests refreshes nothing, without error", none === 0 && uploaded.length === before);

    await db.dropDatabase();
    console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
    process.exit(failures === 0 ? 0 : 1);
}
main().catch((e) => { console.error(e); process.exit(1); });
