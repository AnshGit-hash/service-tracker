// PRD examples 15, 16, 16a and gaps G1, G2, G5, G6, G10, G11 on the RMA flows (mode on).
import { beforeEach, describe, expect, it } from "vitest";
import { anchorDoc, createRma, day, editRma, rejects, resetAll, rmaItem, seedFirm, view, type World } from "./helpers";

let w: World;
beforeEach(async () => {
    await resetAll();
    w = await seedFirm();
});

describe("example 15: first visit", () => {
    it("stores the typed date as the anchor and says where it came from", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        const doc = await anchorDoc(w, "A1001");
        expect(day(doc.purchaseDate)).toBe("2026-02-05");
        expect(doc.source).toBe("first_registration");
        expect(doc.firstRegistration).toMatchObject({ kind: "rma", id: rma.id, code: rma.rmaCode });
        expect(doc.history).toHaveLength(1);
        const item = await rmaItem(w, rma.id, "A1001");
        expect(item.purchaseDateSource).toBe("first_registration");
        expect(item.anchorKey).toBe("A1001");
        const v = await view(w, "A1001");
        expect(v).toMatchObject({ state: "anchored", kind: "root", purchaseDate: "2026-02-05", origin: "first_registration", chain: ["A1001"], version: 1 });
        expect(v.label).toContain("First registered on");
        expect(v.label).toContain(rma.rmaCode);
    });
});

describe("example 16 / G1 / G2: a second visit cannot use another date", () => {
    it("the job gets the anchored date, the typed one is kept for the record", async () => {
        await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        const second = await createRma(w, [{ serial: "A1001", date: "2026-03-20" }]);
        const item = await rmaItem(w, second.id, "A1001");
        expect(day(item.purchaseDate)).toBe("2026-02-05");
        expect(item.purchaseDateSource).toBe("anchor");
        expect(day(item.typedPurchaseDate)).toBe("2026-03-20");
        expect(day((await anchorDoc(w, "A1001")).purchaseDate)).toBe("2026-02-05");
        const v = await view(w, "A1001");
        expect(v.locked).toBe(true);
        expect(v.lockedReason).toBe("anchored");
    });

    it("an old client that sends no date still gets the anchored one", async () => {
        await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        const second = await createRma(w, [{ serial: "A1001", date: null }]);
        expect(day((await rmaItem(w, second.id, "A1001")).purchaseDate)).toBe("2026-02-05");
    });

    it("a later date never puts the unit back in warranty (G1)", async () => {
        await createRma(w, [{ serial: "A1001", date: "2025-01-10" }]);
        const second = await createRma(w, [{ serial: "A1001", date: "2026-09-01" }]);
        expect(day((await rmaItem(w, second.id, "A1001")).purchaseDate)).toBe("2025-01-10");
    });
});

describe("the purchase date is mandatory", () => {
    it("rejects a missing date for a new serial with a 400 and a code, and saves nothing", async () => {
        const err = await rejects(createRma(w, [{ serial: "NEW-1", date: null }]));
        expect(err.status).toBe(400);
        expect(err.extra.code).toBe("PURCHASE_DATE_REQUIRED");
        expect(await w.db.collection("serviceRequests").countDocuments()).toBe(0);
        expect(await w.db.collection("serialPurchaseAnchors").countDocuments()).toBe(0);
    });

    it("checks every item before saving any of them", async () => {
        const err = await rejects(createRma(w, [{ serial: "OK-111", date: "2026-01-01" }, { serial: "BAD-222", date: "" }]));
        expect(err.extra.code).toBe("PURCHASE_DATE_REQUIRED");
        expect(await anchorDoc(w, "OK-111")).toBeNull();
    });

    it.each([["not-a-date"], ["2999-01-01"], ["1990-01-01"]])("rejects the invalid date %s", async (bad) => {
        const err = await rejects(createRma(w, [{ serial: "NEW-2", date: bad }]));
        expect(err.status).toBe(400);
        expect(err.extra.code).toBe("PURCHASE_DATE_INVALID");
    });
});

describe("example 16a: fixing the typo on the only open job", () => {
    it("moves the anchor when the first job edits the date", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        await editRma(w, rma.id, [{ serial: "A1001", date: "2026-01-05" }]);
        const doc = await anchorDoc(w, "A1001");
        expect(day(doc.purchaseDate)).toBe("2026-01-05");
        expect(doc.history.map((h: any) => h.action)).toEqual(["created", "edited_at_source"]);
        expect(day((await rmaItem(w, rma.id, "A1001")).purchaseDate)).toBe("2026-01-05");
        expect((await view(w, "A1001", { job: { kind: "rma", id: rma.id } })).canEditOnThisJob).toBe(true);
    });

    it("is refused once a second job exists (the first job keeps the anchored date)", async () => {
        const first = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        await editRma(w, first.id, [{ serial: "A1001", date: "2026-01-05" }]);
        expect(day((await anchorDoc(w, "A1001")).purchaseDate)).toBe("2026-02-05");
        expect(day((await rmaItem(w, first.id, "A1001")).purchaseDate)).toBe("2026-02-05");
        expect((await view(w, "A1001", { job: { kind: "rma", id: first.id } })).canEditOnThisJob).toBe(false);
    });

    it("is refused on a job that did not register the serial", async () => {
        await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        const second = await createRma(w, [{ serial: "A1001", date: "" }]);
        await editRma(w, second.id, [{ serial: "A1001", date: "2025-12-01" }]);
        expect(day((await anchorDoc(w, "A1001")).purchaseDate)).toBe("2026-02-05");
        expect(day((await rmaItem(w, second.id, "A1001")).purchaseDate)).toBe("2026-02-05");
    });

    it("is refused for a closed item: closed jobs are never rewritten", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        const { ObjectId } = await import("mongodb");
        await w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rma.id) }, { $set: { "servicedProducts.0.items.0.status": "closed" } });
        await editRma(w, rma.id, [{ serial: "A1001", date: "2026-01-05" }]);
        expect(day((await rmaItem(w, rma.id, "A1001")).purchaseDate)).toBe("2026-02-05");
        expect(day((await anchorDoc(w, "A1001")).purchaseDate)).toBe("2026-02-05");
    });
});

describe("renaming a serial on the edit form", () => {
    it("re-registers the new serial and drops the anchor the job alone created", async () => {
        const rma = await createRma(w, [{ serial: "TYPO-1", date: "2026-02-05" }]);
        await editRma(w, rma.id, [{ serial: "REAL-1", date: "2026-02-05" }]);
        expect(await anchorDoc(w, "TYPO-1")).toBeNull();
        expect(day((await anchorDoc(w, "REAL-1")).purchaseDate)).toBe("2026-02-05");
    });

    it("renaming onto a known serial takes that serial's date", async () => {
        await createRma(w, [{ serial: "KNOWN-1", date: "2025-06-01" }]);
        const rma = await createRma(w, [{ serial: "TYPO-2", date: "2026-02-05" }]);
        await editRma(w, rma.id, [{ serial: "KNOWN-1", date: "2026-02-05" }]);
        expect(day((await rmaItem(w, rma.id, "KNOWN-1")).purchaseDate)).toBe("2025-06-01");
        expect(await anchorDoc(w, "TYPO-2")).toBeNull();
    });

    it("keeps the old anchor when another job still uses that serial", async () => {
        await createRma(w, [{ serial: "SHARED-1", date: "2026-02-05" }]);
        const second = await createRma(w, [{ serial: "SHARED-1", date: "" }]);
        await editRma(w, second.id, [{ serial: "OTHER-1", date: "2026-03-01" }]);
        expect(day((await anchorDoc(w, "SHARED-1")).purchaseDate)).toBe("2026-02-05");
    });
});

describe("a legacy item without an anchor", () => {
    it("can be edited without a date; typing one registers it", async () => {
        const { ObjectId } = await import("mongodb");
        const rma = await createRma(w, [{ serial: "OLD-111", date: "2026-02-05" }]);
        await w.db.collection("serialPurchaseAnchors").deleteMany({});
        await w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rma.id) }, { $set: { "servicedProducts.0.items.0.purchaseDate": null } });
        await editRma(w, rma.id, [{ serial: "OLD-111", date: "", problem: "changed" }]);
        expect(await anchorDoc(w, "OLD-111")).toBeNull();
        await editRma(w, rma.id, [{ serial: "OLD-111", date: "2025-12-12" }]);
        expect(day((await anchorDoc(w, "OLD-111")).purchaseDate)).toBe("2025-12-12");
    });
});

describe("G6: case and spacing", () => {
    it("treats 'ab123', 'AB123' and ' ab 123 ' correctly", async () => {
        await createRma(w, [{ serial: "ab123", date: "2026-02-05" }]);
        const same = await createRma(w, [{ serial: " AB123 ", date: "2026-05-05" }]);
        expect(day((await rmaItem(w, same.id, "AB123")).purchaseDate)).toBe("2026-02-05");
        await createRma(w, [{ serial: "xy  77", date: "2026-02-06" }]);
        const spaced = await createRma(w, [{ serial: "XY 77", date: "2026-07-07" }]);
        expect(day((await rmaItem(w, spaced.id, "XY 77")).purchaseDate)).toBe("2026-02-06");
        expect(await w.db.collection("serialPurchaseAnchors").countDocuments()).toBe(2);
    });
});

describe("G10 / G11: placeholders are never anchored", () => {
    it.each([["000"], ["0"], ["NA"], ["N/A"], ["--"], ["ab"]])("%s behaves as before", async (serial) => {
        const first = await createRma(w, [{ serial, date: "2026-02-05" }]);
        const second = await createRma(w, [{ serial, date: "2026-06-06" }]);
        expect(day(first.items[0].purchaseDate)).toBe("2026-02-05");
        expect(day(second.items[0].purchaseDate)).toBe("2026-06-06");
        expect(await w.db.collection("serialPurchaseAnchors").countDocuments()).toBe(0);
        expect((await view(w, serial)).state).toBe("placeholder");
    });

    it("a placeholder does not need a date (nothing to remember)", async () => {
        const rma = await createRma(w, [{ serial: "000", date: null }]);
        expect(rma.items[0].purchaseDate).toBeNull();
    });

    it("a firm can add its own placeholder words", async () => {
        await w.db.collection("firms").updateOne({ _id: w.firmOid }, { $set: { anchorPlaceholderSerials: ["Not Visible"] } });
        await createRma(w, [{ serial: "not visible", date: "2026-02-05" }]);
        expect(await w.db.collection("serialPurchaseAnchors").countDocuments()).toBe(0);
    });
});

describe("brand collision inside one firm", () => {
    it("keeps the typed date and does not apply the anchor of another brand", async () => {
        const { ObjectId } = await import("mongodb");
        await createRma(w, [{ serial: "SHARE-9", date: "2026-02-05" }]);
        const otherCompany = new ObjectId();
        await w.db.collection("companies").insertOne({ _id: otherCompany, firmId: w.firmOid, name: "Other Brand" });
        const svc = await import("@/lib/services/serviceRequest.service");
        const body = {
            contactId: w.contactId,
            servicedProducts: [{ productId: w.productId, productName: "Fan", modelNo: "F", companyId: otherCompany.toString(), companyName: "Other Brand", quantity: 1, items: [{ serialNumber: "SHARE-9", problemDescription: "x", purchaseDate: "2026-08-08", inWarranty: true }] }],
        };
        const created = await svc.createServiceRequest(body, w.firmId, w.emp.id);
        expect(day(created.servicedProducts[0].items[0].purchaseDate)).toBe("2026-08-08");
        expect(day((await anchorDoc(w, "SHARE-9")).purchaseDate)).toBe("2026-02-05");
        const v = await view(w, "SHARE-9", { companyId: otherCompany.toString() });
        expect(v.state).toBe("collision");
        expect(v.locked).toBe(false);
    });
});

describe("a failed save leaves no orphan anchor", () => {
    it("releases the anchors when the PDF step fails", async () => {
        const pdf = await import("@/lib/pdf-utils");
        const { vi } = await import("vitest");
        const spy = vi.spyOn(pdf, "generateRmaSlip").mockRejectedValueOnce(new Error("boom"));
        const err = await rejects(createRma(w, [{ serial: "ORPHAN-1", date: "2026-02-05" }]));
        expect(err.message).toBe("boom");
        spy.mockRestore();
        expect(await anchorDoc(w, "ORPHAN-1")).toBeNull();
        expect(await w.db.collection("serviceRequests").countDocuments()).toBe(0);
    });
});

describe("deleting the only job", () => {
    it("removes the anchor it created, but not one other jobs rely on", async () => {
        const svc = await import("@/lib/services/serviceRequest.service");
        const only = await createRma(w, [{ serial: "GONE-111", date: "2026-02-05" }]);
        await svc.deleteServiceRequest(only.id, w.firmId, w.admin.id);
        expect(await anchorDoc(w, "GONE-111")).toBeNull();

        const first = await createRma(w, [{ serial: "STAY-111", date: "2026-02-05" }]);
        await createRma(w, [{ serial: "STAY-111", date: "" }]);
        await svc.deleteServiceRequest(first.id, w.firmId, w.admin.id);
        expect(day((await anchorDoc(w, "STAY-111")).purchaseDate)).toBe("2026-02-05");
    });
});
