// PRD examples 17, 18, 21, 24, 25, US-012 loops, unlink restore, out-of-order events, gaps G3, G4, G9 (RMA, DOA, service centre, direct bill).
import { ObjectId } from "mongodb";
import { beforeEach, describe, expect, it } from "vitest";
import { anchorDoc, createRma, day, editRma, getRma, rejects, replaceSameDay, resetAll, rmaItem, seedContact, seedFirm, view, type World } from "./helpers";

let w: World;
beforeEach(async () => {
    await resetAll();
    w = await seedFirm();
});

const anchorSvc = () => import("@/lib/services/serialAnchor.service");

describe("example 17 / 18: replacement and double replacement", () => {
    it("B inherits A's date, C inherits it through B; the warranty never restarts", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        await replaceSameDay(w, rma.id, "A1001", "B2002");
        const b = await anchorDoc(w, "B2002");
        expect(b).toMatchObject({ kind: "replacement", rootKey: "A1001", replacedFromKey: "A1001", depth: 1 });
        expect(day(b.effectivePurchaseDate)).toBe("2026-02-05");
        const vb = await view(w, "B2002");
        expect(vb).toMatchObject({ purchaseDate: "2026-02-05", locked: true, lockedReason: "inherited", chain: ["A1001", "B2002"], correctOn: "A1001", canCorrect: false });
        expect(vb.label).toBe("Inherited from serial A1001");

        const rma2 = await createRma(w, [{ serial: "B2002", date: "2026-09-03" }]);
        expect(day((await rmaItem(w, rma2.id, "B2002")).purchaseDate)).toBe("2026-02-05");
        expect((await rmaItem(w, rma2.id, "B2002")).purchaseDateSource).toBe("inherited");
        await replaceSameDay(w, rma2.id, "B2002", "C3003");
        const c = await anchorDoc(w, "C3003");
        expect(c).toMatchObject({ rootKey: "A1001", replacedFromKey: "B2002", depth: 2 });
        const vc = await view(w, "C3003");
        expect(vc.purchaseDate).toBe("2026-02-05");
        expect(vc.chain).toEqual(["A1001", "B2002", "C3003"]);
        expect(vc.label).toBe("Inherited from serial A1001 via B2002");
        expect((await view(w, "A1001")).replacedBy).toEqual(["B2002"]);
    });

    it("also works when the unit is picked from replacement stock", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        const stock = await w.db.collection("replacementStock").insertOne({ firmId: w.firmOid, productId: new ObjectId(w.productId), productName: "Split AC", modelNo: "X1", companyName: "Acme", serialNumber: "STK-001", status: "available", addedAt: new Date(), currentChallanId: null });
        const svc = await import("@/lib/services/serviceRequest.service");
        await w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rma.id) }, { $set: { pendingOtp: { code: "123456", expiry: new Date(Date.now() + 600_000), serialNumbers: ["A1001"] } } });
        await svc.updateServiceRequestItemStatus(rma.id, "A1001", w.firmId, w.emp.id, "same_day_replacement", { replacementStockId: stock.insertedId.toString() }, "123456", false);
        const doc = await anchorDoc(w, "STK-001");
        expect(doc.kind).toBe("replacement");
        expect(doc.issueRef.stockItemId.toString()).toBe(stock.insertedId.toString());
    });

    it("G3: a different customer (or phone) registering the replacement still inherits", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        await replaceSameDay(w, rma.id, "A1001", "B2002");
        const other = await seedContact(w, "Someone Else");
        const second = await createRma(w, [{ serial: "B2002", date: "2026-09-01" }], other);
        expect(day((await rmaItem(w, second.id, "B2002")).purchaseDate)).toBe("2026-02-05");
    });

    it("is idempotent for the same event", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        await replaceSameDay(w, rma.id, "A1001", "B2002");
        const doc = await anchorDoc(w, "B2002");
        const svc = await anchorSvc();
        const again = await svc.linkReplacement({ firmId: w.firmId, oldSerial: "A1001", newSerial: "B2002", ref: doc.issueRef, eventAt: new Date(doc.issuedAt) });
        expect(again).toMatchObject({ linked: false, reason: "already_linked" });
        expect((await anchorDoc(w, "B2002")).history).toHaveLength(1);
    });
});

describe("example 21: correction", () => {
    it("moves the whole chain, updates open jobs, leaves closed jobs, writes the audit", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        await replaceSameDay(w, rma.id, "A1001", "B2002");
        const closedRma = await createRma(w, [{ serial: "B2002", date: "" }]);
        await w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(closedRma.id) }, { $set: { status: "closed", "servicedProducts.0.items.0.status": "closed" } });
        const openRma = await createRma(w, [{ serial: "A1001", date: "" }]);
        const svc = await anchorSvc();
        const done = await svc.correct({ firmId: w.firmId, serial: "A1001", purchaseDate: "2026-02-01", reason: "Customer invoice INV-884 dated 1 Feb 2026", actor: { id: w.admin.id, name: w.admin.name } });
        expect(done.affectedSerials).toEqual(["A1001", "B2002"]);
        expect(done.version).toBe(2);
        expect(day((await anchorDoc(w, "B2002")).effectivePurchaseDate)).toBe("2026-02-01");
        expect((await view(w, "B2002")).purchaseDate).toBe("2026-02-01");
        const root = await anchorDoc(w, "A1001");
        expect(root.source).toBe("staff_correction");
        expect(root.history.at(-1)).toMatchObject({ action: "corrected", reason: "Customer invoice INV-884 dated 1 Feb 2026" });
        expect(String(root.history.at(-1).byUserId)).toBe(w.admin.id);
        expect((await anchorDoc(w, "B2002")).history.at(-1).action).toBe("corrected");
        expect(day((await rmaItem(w, openRma.id, "A1001")).purchaseDate)).toBe("2026-02-01");
        expect(day((await rmaItem(w, closedRma.id, "B2002")).purchaseDate)).toBe("2026-02-05");
        expect(day((await rmaItem(w, rma.id, "A1001")).purchaseDate)).toBe("2026-02-05"); // closed by the replacement
        expect((await getRma(w, openRma.id)).statusUpdates.at(-1).details.changes).toContain("corrected");
        const v = await view(w, "A1001");
        expect(v.origin).toBe("staff_correction");
        expect(v.label).toContain("Corrected by");
        expect(v.label).toContain("INV-884");
        expect(v.canCorrect).toBe(true);
    });

    it("validates reason, date, kind and version", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        await replaceSameDay(w, rma.id, "A1001", "B2002");
        const svc = await anchorSvc();
        const base = { firmId: w.firmId, serial: "A1001", purchaseDate: "2026-02-01", reason: "a perfectly good reason", actor: { id: w.admin.id, name: "x" } };
        expect((await rejects(svc.correct({ ...base, reason: "too short" }))).extra.code).toBe("REASON_REQUIRED");
        expect((await rejects(svc.correct({ ...base, reason: "x".repeat(301) }))).extra.code).toBe("REASON_REQUIRED");
        expect((await rejects(svc.correct({ ...base, purchaseDate: "2999-01-01" }))).extra.code).toBe("DATE_INVALID");
        expect((await rejects(svc.correct({ ...base, purchaseDate: "1999-12-31" }))).extra.code).toBe("DATE_INVALID");
        expect((await rejects(svc.correct({ ...base, purchaseDate: "nope" }))).status).toBe(422);
        const onReplacement = await rejects(svc.correct({ ...base, serial: "B2002" }));
        expect(onReplacement.status).toBe(422);
        expect(onReplacement.extra).toMatchObject({ code: "CORRECT_ROOT_SERIAL", rootSerial: "A1001" });
        expect((await rejects(svc.correct({ ...base, serial: "NOPE-123" }))).status).toBe(404);
        expect((await rejects(svc.correct({ ...base, serial: "000" }))).extra.code).toBe("PLACEHOLDER_SERIAL");
        expect((await rejects(svc.correct({ ...base, expectedVersion: 7 }))).extra.code).toBe("VERSION_CONFLICT");
        await svc.correct({ ...base, reason: "x".repeat(300), expectedVersion: 1 });
        expect(day((await anchorDoc(w, "A1001")).purchaseDate)).toBe("2026-02-01");
    });

    it("is refused when anchoring is off for the firm", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        void rma;
        await w.db.collection("firms").updateOne({ _id: w.firmOid }, { $set: { serialAnchorMode: "off" } });
        const svc = await anchorSvc();
        expect((await rejects(svc.correct({ firmId: w.firmId, serial: "A1001", purchaseDate: "2026-02-01", reason: "a perfectly good reason", actor: { id: w.admin.id } }))).extra.code).toBe("ANCHOR_MODE_OFF");
    });
});

describe("example 24: a root without a date (old data)", () => {
    it("asks for a date (no 'unknown' answer) until a registration types a date, then the whole chain follows", async () => {
        const svc = await anchorSvc();
        const reg = await svc.resolveForRegistration({ firmId: w.firmId, serial: "A1001", typedDate: null, job: { kind: "rma", id: "old1", code: "OLD-1" }, ctx: { backfill: { runId: "t" } } });
        expect(reg.jobDate).toBeNull();
        await svc.linkReplacement({ firmId: w.firmId, oldSerial: "A1001", newSerial: "B2002", ref: { kind: "rma_same_day", ref: "rma:x:B2002", id: "x", code: "R-1" }, eventAt: new Date("2026-09-03") });
        const v = await view(w, "B2002");
        expect(v).toMatchObject({ state: "undated", purchaseDate: null, locked: false });
        expect(v.label).toBe("The purchase date is required: it is not on record yet.");
        const err = await rejects(createRma(w, [{ serial: "B2002", date: "" }]));
        expect(err.extra.code).toBe("PURCHASE_DATE_REQUIRED");
        const rma = await createRma(w, [{ serial: "B2002", date: "2026-02-05" }]);
        expect((await rmaItem(w, rma.id, "B2002")).purchaseDateSource).toBe("dated_later");
        expect(day((await anchorDoc(w, "A1001")).purchaseDate)).toBe("2026-02-05");
        expect((await view(w, "A1001")).purchaseDate).toBe("2026-02-05");
        expect((await view(w, "B2002")).purchaseDate).toBe("2026-02-05");
        expect((await anchorDoc(w, "A1001")).source).toBe("dated_later");
    });
});

describe("example 25: the latest replacement event wins", () => {
    async function reissue() {
        const x = await seedContact(w, "Customer X");
        const y = await seedContact(w, "Customer Y");
        const a = await createRma(w, [{ serial: "A-1001", date: "2026-02-05" }], x);
        await replaceSameDay(w, a.id, "A-1001", "R-9001");
        const b = await createRma(w, [{ serial: "B-2002", date: "2026-03-01" }], y);
        await new Promise((r) => setTimeout(r, 15));
        await replaceSameDay(w, b.id, "B-2002", "R-9001");
        return { a, b };
    }

    it("R takes the date of the unit it now replaces; the first event stays in history", async () => {
        await reissue();
        const r = await anchorDoc(w, "R-9001");
        expect(r).toMatchObject({ kind: "replacement", rootKey: "B-2002", replacedFromKey: "B-2002" });
        expect(day(r.effectivePurchaseDate)).toBe("2026-03-01");
        expect(r.history.map((h: any) => h.action)).toEqual(["linked", "reissued"]);
        expect(r.history[1].before).toMatchObject({ rootKey: "A-1001", kind: "replacement" });
        expect(r.currentOwner.name).toBe("Customer Y");
        expect((await view(w, "R-9001")).label).toBe("Inherited from serial B-2002");
        expect(day((await anchorDoc(w, "A-1001")).purchaseDate)).toBe("2026-02-05"); // X's own record
    });

    it("unlinking the latest event restores the previous owner's chain", async () => {
        await reissue();
        const svc = await anchorSvc();
        const current = await anchorDoc(w, "R-9001");
        const out = await svc.unlink({ firmId: w.firmId, serial: "R-9001", ref: current.issueRef.ref, reason: "wrong unit" });
        expect(out.unlinked).toBe(true);
        const r = await anchorDoc(w, "R-9001");
        expect(r).toMatchObject({ rootKey: "A-1001", replacedFromKey: "A-1001" });
        expect(day(r.effectivePurchaseDate)).toBe("2026-02-05");
        expect(r.currentOwner.name).toBe("Customer X");
    });

    it("a chain member re-issued elsewhere does not move the rest of its old chain", async () => {
        const a = await createRma(w, [{ serial: "A-1001", date: "2026-02-05" }]);
        await replaceSameDay(w, a.id, "A-1001", "R-9001");
        const r = await createRma(w, [{ serial: "R-9001", date: "" }]);
        await replaceSameDay(w, r.id, "R-9001", "T-3003");
        const b = await createRma(w, [{ serial: "B-2002", date: "2026-03-01" }]);
        await new Promise((res) => setTimeout(res, 15));
        await replaceSameDay(w, b.id, "B-2002", "R-9001");
        expect((await view(w, "R-9001")).purchaseDate).toBe("2026-03-01");
        const t = await view(w, "T-3003");
        expect(t.purchaseDate).toBe("2026-02-05");
        expect(t.root?.serial).toBe("A-1001");
    });

    it("a root re-issued as a replacement leaves its own dependents on its old date, and unlink reattaches them", async () => {
        const a = await createRma(w, [{ serial: "A-1001", date: "2026-02-05" }]);
        await replaceSameDay(w, a.id, "A-1001", "R-9001"); // A is root, R depends on A
        const b = await createRma(w, [{ serial: "B-2002", date: "2026-03-01" }]);
        await new Promise((res) => setTimeout(res, 15));
        await replaceSameDay(w, b.id, "B-2002", "A-1001"); // the faulty A comes back as stock and replaces B
        expect((await view(w, "A-1001")).purchaseDate).toBe("2026-03-01");
        expect((await view(w, "R-9001")).purchaseDate).toBe("2026-02-05");
        expect((await anchorDoc(w, "R-9001")).detachedRoot.serialKey).toBe("A-1001");
        const svc = await anchorSvc();
        await svc.unlink({ firmId: w.firmId, serial: "A-1001", ref: (await anchorDoc(w, "A-1001")).issueRef.ref });
        expect((await anchorDoc(w, "A-1001")).kind).toBe("root");
        expect((await view(w, "A-1001")).purchaseDate).toBe("2026-02-05");
        expect((await anchorDoc(w, "R-9001")).detachedRoot ?? null).toBeNull();
        // the date still follows A's root after reattaching
        await (await anchorSvc()).correct({ firmId: w.firmId, serial: "A-1001", purchaseDate: "2026-02-01", reason: "invoice found later", actor: { id: w.admin.id, name: "x" } });
        expect((await view(w, "R-9001")).purchaseDate).toBe("2026-02-01");
    });

    it("an older event arriving late is kept in history only", async () => {
        const svc = await anchorSvc();
        const a = await createRma(w, [{ serial: "A-1001", date: "2026-02-05" }]);
        void a;
        await createRma(w, [{ serial: "B-2002", date: "2026-03-01" }]);
        const ref = (n: string) => ({ kind: "rma_same_day" as const, ref: `rma:${n}`, id: n, code: n });
        await svc.linkReplacement({ firmId: w.firmId, oldSerial: "B-2002", newSerial: "R-9001", ref: ref("new"), eventAt: new Date("2026-06-01") });
        const late = await svc.linkReplacement({ firmId: w.firmId, oldSerial: "A-1001", newSerial: "R-9001", ref: ref("old"), eventAt: new Date("2026-04-01") });
        expect(late).toMatchObject({ linked: false, reason: "out_of_order" });
        const r = await anchorDoc(w, "R-9001");
        expect(r.rootKey).toBe("B-2002");
        expect(r.history.some((h: any) => h.outOfOrder)).toBe(true);
        await svc.linkReplacement({ firmId: w.firmId, oldSerial: "A-1001", newSerial: "R-9001", ref: ref("old"), eventAt: new Date("2026-04-01") });
        expect((await anchorDoc(w, "R-9001")).history).toHaveLength(2); // rerun adds nothing
    });
});

describe("loops and nonsense are refused without failing the job", () => {
    it("refuses a serial replacing itself, its root or its ancestor", async () => {
        const a = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        await replaceSameDay(w, a.id, "A1001", "B2002");
        const b = await createRma(w, [{ serial: "B2002", date: "" }]);
        await replaceSameDay(w, b.id, "B2002", "C3003");
        const c = await createRma(w, [{ serial: "C3003", date: "" }]);
        await replaceSameDay(w, c.id, "C3003", "A1001"); // would loop; the RMA still saves
        expect((await getRma(w, c.id)).servicedProducts[0].items[0].status).toBe("same_day_replacement");
        expect((await anchorDoc(w, "A1001")).kind).toBe("root");
        const svc = await anchorSvc();
        const ref = { kind: "manual" as const, ref: "m:1", id: "m", code: "m" };
        expect(await svc.linkReplacement({ firmId: w.firmId, oldSerial: "C3003", newSerial: "B2002", ref, eventAt: new Date() })).toMatchObject({ reason: "cycle" });
        expect(await svc.linkReplacement({ firmId: w.firmId, oldSerial: "C3003", newSerial: "c3003", ref, eventAt: new Date() })).toMatchObject({ reason: "same_serial" });
        expect(await svc.linkReplacement({ firmId: w.firmId, oldSerial: "C3003", newSerial: "000", ref, eventAt: new Date() })).toMatchObject({ reason: "placeholder" });
    });
});

describe("editing a replacement afterwards", () => {
    async function setup() {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        await replaceSameDay(w, rma.id, "A1001", "B2002");
        const full = await getRma(w, rma.id);
        const update = full.statusUpdates.find((u: any) => u.details?.replacements);
        return { rma, updateId: update._id.toString() };
    }

    it("removing the replacement unlinks it", async () => {
        const { rma, updateId } = await setup();
        const svc = await import("@/lib/services/serviceRequest.service");
        await svc.editStatusUpdateDetails(rma.id, updateId, w.firmId, w.emp.id, { item: "A1001", replacements: [], resolution: "repaired" });
        expect(await anchorDoc(w, "B2002")).toBeNull();
    });

    it("changing the new serial moves the link", async () => {
        const { rma, updateId } = await setup();
        const svc = await import("@/lib/services/serviceRequest.service");
        await svc.editStatusUpdateDetails(rma.id, updateId, w.firmId, w.emp.id, { item: "A1001", replacements: [{ oldSerial: "A1001", newSerial: "B2003" }] });
        expect(await anchorDoc(w, "B2002")).toBeNull();
        expect((await anchorDoc(w, "B2003")).rootKey).toBe("A1001");
        // and back: the same event can be re-applied after having been unlinked
        await svc.editStatusUpdateDetails(rma.id, updateId, w.firmId, w.emp.id, { item: "A1001", replacements: [{ oldSerial: "A1001", newSerial: "B2002" }] });
        expect((await anchorDoc(w, "B2002")).rootKey).toBe("A1001");
    });

    it("deleting the RMA unlinks its replacements", async () => {
        const { rma } = await setup();
        const svc = await import("@/lib/services/serviceRequest.service");
        await svc.deleteServiceRequest(rma.id, w.firmId, w.admin.id);
        expect(await anchorDoc(w, "B2002")).toBeNull();
        expect(await anchorDoc(w, "A1001")).toBeNull();
    });
});

describe("G4: the service centre returns a different unit", () => {
    async function swap() {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        const tc = await import("@/lib/services/transportChallan.service");
        const challan: any = await tc.createTransportChallan(
            { serviceCenterId: new ObjectId().toString(), serviceCenterName: "SC", items: [{ serviceRequestId: rma.id, rmaCode: rma.rmaCode, customerName: "Rahul", serialNumber: "A1001", productName: "Split AC", modelNo: "X1", problemDescription: "x", status: "in_for_service" }] },
            w.firmId, w.emp.id, "emp"
        );
        await tc.updateTransportChallanStatus(challan._id.toString(), w.firmId, "sent", w.emp.id, { mode: "courier", totalCourierCharge: 0 } as any);
        const receive = () => tc.receiveTransportChallanItems(w.firmId, w.emp.id, [{ originChallanId: challan._id.toString(), serialNumber: "A1001", action: "replaced", repairCost: "0", newSerialNumber: "SC-NEW-1", remarks: "" }]);
        return { rma, tc, challan, receive };
    }

    it("links the new serial and writes it on the RMA's status trail", async () => {
        const { rma, receive } = await swap();
        await receive();
        const doc = await anchorDoc(w, "SC-NEW-1");
        expect(doc).toMatchObject({ kind: "replacement", rootKey: "A1001" });
        expect(doc.issueRef.kind).toBe("rma_service_center");
        const back = (await getRma(w, rma.id)).statusUpdates.find((u: any) => u.status === "back_from_service");
        expect(back.details.newSerialNumber).toBe("SC-NEW-1");
        expect((await view(w, "SC-NEW-1")).purchaseDate).toBe("2026-02-05");
    });

    it("reversing the receive unlinks it; receiving again links it again", async () => {
        const { challan, tc, receive } = await swap();
        await receive();
        await tc.reverseReceivedTransportChallanItem({ firmId: w.firmId, userId: w.emp.id, challanId: challan._id.toString(), serialNumber: "A1001", reason: "wrong" });
        expect(await anchorDoc(w, "SC-NEW-1")).toBeNull();
        await receive();
        expect((await anchorDoc(w, "SC-NEW-1")).rootKey).toBe("A1001");
    });

    it("a repaired unit (same serial) links nothing", async () => {
        const { challan, tc } = await swap();
        await tc.receiveTransportChallanItems(w.firmId, w.emp.id, [{ originChallanId: challan._id.toString(), serialNumber: "A1001", action: "repaired", repairCost: "0", newSerialNumber: "", remarks: "" }]);
        expect(await w.db.collection("serialPurchaseAnchors").countDocuments()).toBe(1);
    });
});

describe("direct stock bills start a new episode", () => {
    async function sell(serial: string, billDate: string) {
        const stock = await w.db.collection("replacementStock").insertOne({ firmId: w.firmOid, productId: new ObjectId(w.productId), productName: "Split AC", modelNo: "X1", companyName: "Acme", serialNumber: serial, status: "available", addedAt: new Date(), currentChallanId: null });
        const bills = await import("@/lib/services/directStockBill.service");
        const bill = await bills.createDirectStockBill(w.firmId, w.admin.id, "admin", { stockItemId: stock.insertedId.toString(), customerName: "Buyer", customerPhone: "9811111111", billDate, unitPrice: 100, paymentMode: "cash" } as any);
        return { bills, bill };
    }

    it("a new unit gets the bill date; a known serial starts over; edit follows; delete restores", async () => {
        const rma = await createRma(w, [{ serial: "RES-0001", date: "2025-01-10" }]);
        void rma;
        const { bills, bill } = await sell("RES-0001", "2026-05-05");
        let doc = await anchorDoc(w, "RES-0001");
        expect(day(doc.purchaseDate)).toBe("2026-05-05");
        expect(doc.source).toBe("direct_sale");
        expect(doc.history.map((h: any) => h.action)).toEqual(["created", "new_sale"]);
        expect((await view(w, "RES-0001")).label).toContain("Sold on");
        await bills.updateDirectStockBill(bill._id.toString(), w.firmId, { customerName: "Buyer", customerPhone: "9811111111", billDate: "2026-05-06", unitPrice: 100, paymentMode: "cash" } as any);
        expect(day((await anchorDoc(w, "RES-0001")).purchaseDate)).toBe("2026-05-06");
        await bills.deleteDirectStockBill(bill._id.toString(), w.firmId);
        doc = await anchorDoc(w, "RES-0001");
        expect(day(doc.purchaseDate)).toBe("2025-01-10");
        expect(doc.source).toBe("first_registration");

        const fresh = await sell("NEWUNIT-1", "2026-06-06");
        expect(day((await anchorDoc(w, "NEWUNIT-1")).purchaseDate)).toBe("2026-06-06");
        await fresh.bills.deleteDirectStockBill(fresh.bill._id.toString(), w.firmId);
        expect(await anchorDoc(w, "NEWUNIT-1")).toBeNull();
    });
});

void editRma;
