// On-site tickets: create/edit enforcement, warranty check (G9), DOA replacement delivered, G3 across customers.
import { ObjectId } from "mongodb";
import { beforeEach, describe, expect, it } from "vitest";
import { type Actor, anchorDoc, createRma, day, rejects, replaceSameDay, resetAll, seedFirm, setMode, view, type World } from "./helpers";

let w: World;
let eng: Actor;
const PHONE = "9876543210";
const good = (n: string) => `https://storage.smarttcare.com/smart-care/onsite/${n}.jpg`;
const photos3 = [{ kind: "serial", url: good("s") }, { kind: "product", url: good("p") }, { kind: "issue", url: good("i") }];

beforeEach(async () => {
    await resetAll();
    w = await seedFirm();
    const _id = new ObjectId();
    await w.db.collection("users").insertOne({ _id, role: "engineer", name: "eng", phone: "9000000003", email: "e@x.test", status: "active", firmId: w.firmOid, area: "N", pincode: "110001" });
    eng = { id: _id.toString(), role: "engineer", firmId: w.firmId, name: "eng", branchId: null };
});

async function ticket(serial: string, date: string | null, over: Record<string, unknown> = {}, phone = PHONE) {
    const os = await import("@/lib/services/onSiteRequest.service");
    return os.createOnSiteRequest(w.emp, {
        customerDetails: { name: "Rahul", phone, address: "12 Main St" },
        productDetails: { name: "Split AC", model: "X1", serialNumber: serial, problemDescription: "Not cooling" },
        billingDetails: date === null ? {} : { billingDate: date },
        notifyCustomer: false,
        ...over,
    });
}
const getTicket = async (id: unknown) => (await w.db.collection("onSiteRequests").findOne({ _id: new ObjectId(String(id)) })) as any;

describe("on-site create", () => {
    it("anchors the first date and locks later tickets, whoever the customer is", async () => {
        const first = await ticket("OS-1001", "2026-02-05");
        expect(first.purchaseDate).toBe("2026-02-05");
        const t1 = await getTicket(first.id);
        expect(t1.billingDetails.purchaseDateSource).toBe("first_registration");
        expect((await anchorDoc(w, "OS-1001")).firstRegistration).toMatchObject({ kind: "on_site", code: first.ticketId });

        const second = await ticket("os-1001", "2026-08-08", {}, "9123456780");
        const t2 = await getTicket(second.id);
        expect(day(t2.billingDetails.billingDate)).toBe("2026-02-05");
        expect(day(t2.billingDetails.typedPurchaseDate)).toBe("2026-08-08");
        expect(second.purchaseDateSource).toBe("anchor");
    });

    it("needs a date for a real serial (400 with a code), but not for a ticket without a serial", async () => {
        const err = await rejects(ticket("OS-2002", null));
        expect(err.status).toBe(400);
        expect(err.code).toBe("PURCHASE_DATE_REQUIRED");
        expect(await w.db.collection("onSiteRequests").countDocuments()).toBe(0);
        const none = await ticket("", null);
        expect((await getTicket(none.id)).billingDetails.billingDate).toBeNull();
    });

    it("a replacement from an RMA is inherited by another customer's ticket, and fills warrantyCarryOver (G3)", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        await replaceSameDay(w, rma.id, "A1001", "B2002");
        const made = await ticket("B2002", "2026-09-09", {}, "9000011111");
        const t = await getTicket(made.id);
        expect(day(t.billingDetails.billingDate)).toBe("2026-02-05");
        expect(t.billingDetails.purchaseDateSource).toBe("inherited");
        expect(t.warrantyCarryOver).toMatchObject({ originalSerialNumber: "A1001", replacedSerialNumber: "A1001" });
        expect(day(t.warrantyCarryOver.originalPurchaseDate)).toBe("2026-02-05");
    });
});

describe("on-site edit", () => {
    it("same-job typo fix works on the only ticket; later it is locked", async () => {
        const os = await import("@/lib/services/onSiteRequest.service");
        const made = await ticket("OS-3003", "2026-02-05");
        const body = (date: string) => ({ customerDetails: { name: "Rahul", phone: PHONE, address: "12 Main St" }, productDetails: { name: "Split AC", model: "X1", serialNumber: "OS-3003", problemDescription: "x" }, billingDetails: { billingDate: date } });
        await os.updateOnSiteRequestDetails(String(made.id), w.admin, body("2026-01-05"));
        expect(day((await anchorDoc(w, "OS-3003")).purchaseDate)).toBe("2026-01-05");
        await ticket("OS-3003", "");
        const res = await os.updateOnSiteRequestDetails(String(made.id), w.admin, body("2025-05-05"));
        expect(day((await anchorDoc(w, "OS-3003")).purchaseDate)).toBe("2026-01-05");
        expect(res).toMatchObject({ purchaseDate: "2026-01-05", locked: true });
    });

    it("changing the serial drops the anchor the ticket alone created and registers the new one", async () => {
        const os = await import("@/lib/services/onSiteRequest.service");
        const made = await ticket("OS-TYPO1", "2026-02-05");
        await os.updateOnSiteRequestDetails(String(made.id), w.admin, { customerDetails: { name: "Rahul", phone: PHONE, address: "a" }, productDetails: { name: "Split AC", serialNumber: "OS-REAL1", problemDescription: "x" }, billingDetails: { billingDate: "2026-02-05" } });
        expect(await anchorDoc(w, "OS-TYPO1")).toBeNull();
        expect(await anchorDoc(w, "OS-REAL1")).not.toBeNull();
    });

    it("an older client that sends no date keeps the stored one", async () => {
        const os = await import("@/lib/services/onSiteRequest.service");
        const made = await ticket("OS-4004", "2026-02-05");
        await os.updateOnSiteRequestDetails(String(made.id), w.admin, { customerDetails: { name: "R", phone: PHONE, address: "a" }, productDetails: { name: "Split AC", serialNumber: "OS-4004", problemDescription: "x" } });
        expect(day((await getTicket(made.id)).billingDetails.billingDate)).toBe("2026-02-05");
    });
});

async function toWork(id: string) {
    const os = await import("@/lib/services/onSiteRequest.service");
    await os.assignEngineerToOnSiteRequest(id, w.admin, eng.id);
    await os.checkInOnSiteRequest(id, eng, { photos: photos3 });
}

describe("on-site warranty check", () => {
    it("uses the anchored date and needs no invoice (the engineer's date is ignored)", async () => {
        await createRma(w, [{ serial: "AW-1001", date: "2026-02-05" }]);
        const made = await ticket("AW-1001", "");
        await toWork(String(made.id));
        const parts = await import("@/lib/services/onSiteParts.service");
        const out = await parts.assessOnSiteWarranty(String(made.id), eng, { saleDate: "2020-01-01", warrantyMonths: 12, exclusions: [], noInvoice: true });
        expect(out).toMatchObject({ purchaseDate: "2026-02-05", anchored: true, decision: "in_warranty" });
        const t = await getTicket(made.id);
        expect(day(t.warranty.saleDate)).toBe("2026-02-05");
        expect(t.warranty.noInvoice).toBe(false);
    });

    it("G9: an undated chain takes the engineer's invoice date as its root date", async () => {
        const svc = await import("@/lib/services/serialAnchor.service");
        await svc.resolveForRegistration({ firmId: w.firmId, serial: "AW-2002", typedDate: null, job: { kind: "rma", id: "o", code: "O" }, ctx: { backfill: { runId: "t" } } });
        await w.db.collection("firms").updateOne({ _id: w.firmOid }, { $set: { serialAnchorMode: "on" } });
        const made = await ticket("AW-2002", "2026-03-03");
        // the ticket's own date already dated the root; reset to prove the warranty path does it too
        await w.db.collection("serialPurchaseAnchors").updateOne({ serialKey: "AW-2002" }, { $set: { purchaseDate: null, effectivePurchaseDate: null } });
        await toWork(String(made.id));
        const parts = await import("@/lib/services/onSiteParts.service");
        const out = await parts.assessOnSiteWarranty(String(made.id), eng, { saleDate: "2026-01-15", warrantyMonths: 12, exclusions: [], invoiceUrl: good("inv") });
        expect(out.anchored).toBe(false);
        expect(day((await anchorDoc(w, "AW-2002")).purchaseDate)).toBe("2026-01-15");
    });
});

describe("on-site DOA delivered", () => {
    it("links the handed-over unit to the faulty one (and a later RMA for it inherits)", async () => {
        const os = await import("@/lib/services/onSiteRequest.service");
        const doaSvc = await import("@/lib/services/onSiteDoa.service");
        const parts = await import("@/lib/services/onSiteParts.service");
        await createRma(w, [{ serial: "DEAD-1", date: "2026-02-05" }]);
        const made = await ticket("DEAD-1", "");
        const id = String(made.id);
        await toWork(id);
        await parts.assessOnSiteWarranty(id, eng, { warrantyMonths: 12, exclusions: [] });
        const req = await doaSvc.requestOnSiteDoa(id, eng, { reason: "Compressor seized, board burnt", photos: [good("d1")] });
        await doaSvc.approveOnSiteDoa(id, req.id, w.admin, { serialNumber: "NEW-1", productName: "Split AC" });
        expect(await anchorDoc(w, "NEW-1")).toBeNull(); // nothing is linked before the hand-over
        await os.closeOnSiteRequest(id, w.admin, {});
        const doc = await anchorDoc(w, "NEW-1");
        expect(doc).toMatchObject({ kind: "replacement", rootKey: "DEAD-1" });
        expect(doc.issueRef.kind).toBe("onsite_doa");
        expect((await view(w, "NEW-1")).purchaseDate).toBe("2026-02-05");
        const rma = await createRma(w, [{ serial: "NEW-1", date: "2026-10-01" }]);
        expect(day(rma.items[0].purchaseDate)).toBe("2026-02-05");
    });

    it("a cancelled DOA links nothing", async () => {
        const doaSvc = await import("@/lib/services/onSiteDoa.service");
        const parts = await import("@/lib/services/onSiteParts.service");
        const made = await ticket("DEAD-2", "2026-02-05");
        const id = String(made.id);
        await toWork(id);
        await parts.assessOnSiteWarranty(id, eng, { warrantyMonths: 12, exclusions: [] });
        const req = await doaSvc.requestOnSiteDoa(id, eng, { reason: "Compressor seized, board burnt", photos: [good("d1")] });
        await doaSvc.approveOnSiteDoa(id, req.id, w.admin, { serialNumber: "NEW-2", productName: "Split AC" });
        await doaSvc.cancelOnSiteDoa(id, req.id, w.admin, { reason: "customer changed mind" });
        expect(await anchorDoc(w, "NEW-2")).toBeNull();
    });
});

void setMode;
