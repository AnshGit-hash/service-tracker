// SERIAL_ANCHOR_MODE off | shadow | on, the per-firm override, old-client payloads.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { anchorDoc, createRma, day, replaceSameDay, resetAll, rmaItem, seedFirm, setMode, view, rejects, type World } from "./helpers";

let w: World;
const envBefore = process.env.SERIAL_ANCHOR_MODE;
beforeEach(async () => {
    await resetAll();
    w = await seedFirm("Firm A", "inherit");
});
afterEach(() => {
    if (envBefore === undefined) delete process.env.SERIAL_ANCHOR_MODE;
    else process.env.SERIAL_ANCHOR_MODE = envBefore;
});

describe("mode off: today's behaviour exactly", () => {
    beforeEach(async () => {
        await setMode(w, "off");
    });

    it("writes nothing, enforces nothing, adds no job fields", async () => {
        const first = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        const second = await createRma(w, [{ serial: "A1001", date: "2026-08-08" }]);
        const noDate = await createRma(w, [{ serial: "NEW-100", date: null }]);
        expect(day(second.items[0].purchaseDate)).toBe("2026-08-08");
        expect(noDate.items[0].purchaseDate).toBeNull();
        // No anchor fields. (The two damage ticks of the intake form are stored on every unit, in any mode.)
        expect(Object.keys(await rmaItem(w, first.id, "A1001")).sort()).toEqual(["inWarranty", "physicalDamage", "problemDescription", "purchaseDate", "serialNumber", "serviceCharge", "status", "waterDamage"]);
        await replaceSameDay(w, first.id, "A1001", "B2002");
        expect(await w.db.collection("serialPurchaseAnchors").countDocuments()).toBe(0);
        expect(await view(w, "A1001")).toMatchObject({ mode: "off", state: "none", locked: false, purchaseDate: null });
    });

    it("the correction endpoint's service refuses", async () => {
        const svc = await import("@/lib/services/serialAnchor.service");
        const err = await rejects(svc.correct({ firmId: w.firmId, serial: "A1001", purchaseDate: "2026-02-01", reason: "a perfectly good reason", actor: { id: w.admin.id } }));
        expect(err.extra.code).toBe("ANCHOR_MODE_OFF");
    });
});

describe("mode shadow: write and watch, never block or override", () => {
    beforeEach(async () => {
        await setMode(w, "shadow");
    });

    it("keeps the typed date, records the difference, locks nothing", async () => {
        await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        const second = await createRma(w, [{ serial: "A1001", date: "2026-08-08" }]);
        const item = await rmaItem(w, second.id, "A1001");
        expect(day(item.purchaseDate)).toBe("2026-08-08");
        expect(item.purchaseDateSource).toBe("typed");
        expect(item.anchorCheck).toMatchObject({ anchorDate: new Date("2026-02-05"), typedDate: new Date("2026-08-08") });
        expect(day((await anchorDoc(w, "A1001")).purchaseDate)).toBe("2026-02-05");
        const v = await view(w, "A1001");
        expect(v).toMatchObject({ mode: "shadow", locked: false, purchaseDate: "2026-02-05" });
    });

    it("does not demand a date or reject a bad one", async () => {
        const rma = await createRma(w, [{ serial: "NEW-100", date: null }, { serial: "NEW-200", date: "2999-01-01" }]);
        expect(rma.items.every((i) => i.purchaseDate === null || day(i.purchaseDate) === "2999-01-01")).toBe(true);
    });

    it("writes replacement links but jobs keep what was typed", async () => {
        const a = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        await replaceSameDay(w, a.id, "A1001", "B2002");
        expect((await anchorDoc(w, "B2002")).rootKey).toBe("A1001");
        const b = await createRma(w, [{ serial: "B2002", date: "2026-09-09" }]);
        expect(day((await rmaItem(w, b.id, "B2002")).purchaseDate)).toBe("2026-09-09");
    });
});

describe("mode on, old-client payload", () => {
    it("works when the client sends only the old fields", async () => {
        await setMode(w, "on");
        await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        const svc = await import("@/lib/services/serviceRequest.service");
        const created = await svc.createServiceRequest(
            { contactId: w.contactId, servicedProducts: [{ productId: w.productId, productName: "Split AC", modelNo: "X1", companyId: w.companyId, companyName: "Acme", quantity: 1, items: [{ serialNumber: "A1001", problemDescription: "x", purchaseDate: "2026-04-04", inWarranty: true }] }] },
            w.firmId,
            w.emp.id
        );
        expect(day(created.servicedProducts[0].items[0].purchaseDate)).toBe("2026-02-05");
        const view2 = svc.intakeItems(created.servicedProducts)[0];
        expect(view2).toMatchObject({ purchaseDateSource: "anchor", anchored: true });
    });
});

describe("the env default and the per-firm override", () => {
    it("falls back to off without any setting", async () => {
        delete process.env.SERIAL_ANCHOR_MODE;
        await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        expect(await w.db.collection("serialPurchaseAnchors").countDocuments()).toBe(0);
    });

    it("the env value applies to a firm set to inherit; an invalid value means off", async () => {
        process.env.SERIAL_ANCHOR_MODE = "on";
        await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        expect(await w.db.collection("serialPurchaseAnchors").countDocuments()).toBe(1);
        process.env.SERIAL_ANCHOR_MODE = "banana";
        await createRma(w, [{ serial: "A2002", date: "2026-02-05" }]);
        expect(await anchorDoc(w, "A2002")).toBeNull();
    });

    it("a firm can switch itself off while the env says on, or on while it says off", async () => {
        process.env.SERIAL_ANCHOR_MODE = "on";
        await setMode(w, "off");
        await createRma(w, [{ serial: "A1001", date: "" }]); // no 400 for this firm
        expect(await w.db.collection("serialPurchaseAnchors").countDocuments()).toBe(0);
        process.env.SERIAL_ANCHOR_MODE = "off";
        await setMode(w, "on");
        await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        expect(await w.db.collection("serialPurchaseAnchors").countDocuments()).toBe(1);
    });
});
