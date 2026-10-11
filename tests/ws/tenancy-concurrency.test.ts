// Multi-firm isolation and parallel registrations.
import { beforeEach, describe, expect, it } from "vitest";
import { anchorDoc, createRma, day, replaceSameDay, resetAll, rmaItem, seedFirm, view, type World } from "./helpers";

let a: World;
let b: World;
beforeEach(async () => {
    await resetAll();
    a = await seedFirm("Firm A");
    b = await seedFirm("Firm B");
});

describe("firms never share an anchor", () => {
    it("the same serial has two independent anchors", async () => {
        await createRma(a, [{ serial: "SAME-1", date: "2026-02-05" }]);
        const other = await createRma(b, [{ serial: "SAME-1", date: "2026-06-06" }]);
        expect(day((await rmaItem(b, other.id, "SAME-1")).purchaseDate)).toBe("2026-06-06");
        expect(day((await anchorDoc(a, "SAME-1")).purchaseDate)).toBe("2026-02-05");
        expect(await a.db.collection("serialPurchaseAnchors").countDocuments()).toBe(2);
    });

    it("views, corrections and chains stay inside the firm", async () => {
        const rma = await createRma(a, [{ serial: "A1001", date: "2026-02-05" }]);
        await replaceSameDay(a, rma.id, "A1001", "B2002");
        expect((await view(b, "A1001")).state).toBe("none");
        expect((await view(b, "B2002")).state).toBe("none");
        const svc = await import("@/lib/services/serialAnchor.service");
        const err: any = await svc.correct({ firmId: b.firmId, serial: "A1001", purchaseDate: "2026-01-01", reason: "a perfectly good reason", actor: { id: b.admin.id } }).catch((e) => e);
        expect(err.status).toBe(404);
        expect(day((await anchorDoc(a, "A1001")).purchaseDate)).toBe("2026-02-05");
        // the other firm can use the replacement's serial for its own unit
        const own = await createRma(b, [{ serial: "B2002", date: "2026-07-07" }]);
        expect(day((await rmaItem(b, own.id, "B2002")).purchaseDate)).toBe("2026-07-07");
    });
});

describe("parallel registrations of the same serial", () => {
    it("exactly one anchor; every job gets the winner's date", async () => {
        const dates = ["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04", "2026-01-05", "2026-01-06", "2026-01-07", "2026-01-08"];
        const results = await Promise.all(dates.map((d) => createRma(a, [{ serial: "RACE-1", date: d }])));
        expect(await a.db.collection("serialPurchaseAnchors").countDocuments({ serialKey: "RACE-1" })).toBe(1);
        const doc = await anchorDoc(a, "RACE-1");
        const winner = day(doc.purchaseDate);
        expect(dates).toContain(winner);
        for (const r of results) expect(day(r.items[0].purchaseDate)).toBe(winner);
        expect(doc.history).toHaveLength(1);
        const registered = results.filter((r) => r.id === doc.firstRegistration.id);
        expect(registered).toHaveLength(1);
    });

    it("RMA and on-site registering together agree", async () => {
        const os = await import("@/lib/services/onSiteRequest.service");
        const [rma, ticket] = await Promise.all([
            createRma(a, [{ serial: "RACE-2", date: "2026-03-03" }]),
            os.createOnSiteRequest(a.emp, { customerDetails: { name: "R", phone: "9876543210", address: "x" }, productDetails: { name: "AC", serialNumber: "RACE-2", problemDescription: "x" }, billingDetails: { billingDate: "2026-04-04" }, notifyCustomer: false }),
        ]);
        const t: any = await a.db.collection("onSiteRequests").findOne({ _id: ticket.id });
        expect(day(t.billingDetails.billingDate)).toBe(day(rma.items[0].purchaseDate));
        expect(await a.db.collection("serialPurchaseAnchors").countDocuments({ serialKey: "RACE-2" })).toBe(1);
    });

    it("the same unit replacing two serials at once ends with one consistent root", async () => {
        const x = await createRma(a, [{ serial: "X-1001", date: "2026-01-01" }]);
        const y = await createRma(a, [{ serial: "Y-2002", date: "2026-02-02" }]);
        await Promise.all([replaceSameDay(a, x.id, "X-1001", "R-5005"), replaceSameDay(a, y.id, "Y-2002", "R-5005")]);
        const r = await anchorDoc(a, "R-5005");
        expect(["X-1001", "Y-2002"]).toContain(r.rootKey);
        expect(day(r.effectivePurchaseDate)).toBe(r.rootKey === "X-1001" ? "2026-01-01" : "2026-02-02");
        expect(await a.db.collection("serialPurchaseAnchors").countDocuments({ serialKey: "R-5005" })).toBe(1);
    });
});
