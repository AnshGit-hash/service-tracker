// A firm whose own setting is "off" is never anchored, in any flow, whatever SERIAL_ANCHOR_MODE says (Founder decision
// 2026-10-11: Zoel Infotech is a separate firm and "Dummy" is test data). Also pins that closed jobs stay editable in mode off.
import { ObjectId } from "mongodb";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRma, day, editRma, getRma, replaceSameDay, resetAll, rmaItem, rejects, seedFirm, view, type World } from "./helpers";

const envBefore = process.env.SERIAL_ANCHOR_MODE;
let off: World;
let live: World;
beforeEach(async () => {
    await resetAll();
    process.env.SERIAL_ANCHOR_MODE = "on"; // the env says on everywhere
    off = await seedFirm("Separate Firm", "off");
    live = await seedFirm("Live Firm", "inherit");
});
afterEach(() => {
    if (envBefore === undefined) delete process.env.SERIAL_ANCHOR_MODE;
    else process.env.SERIAL_ANCHOR_MODE = envBefore;
});

const anchorCount = (w: World) => w.db.collection("serialPurchaseAnchors").countDocuments({ firmId: w.firmOid });

describe("per-firm off beats an env mode of on", () => {
    it("RMA flow: no date demanded, nothing remembered, replacement links nothing, jobs carry no anchor fields", async () => {
        const a = await createRma(off, [{ serial: "A1001", date: "2026-02-05" }]);
        const b = await createRma(off, [{ serial: "A1001", date: "2026-08-08" }, { serial: "NEW-100", date: null }]);
        expect(day(b.items[0].purchaseDate)).toBe("2026-08-08");
        expect(b.items[1].purchaseDate).toBeNull();
        await replaceSameDay(off, a.id, "A1001", "B2002");
        expect(await anchorCount(off)).toBe(0);
        const item = await rmaItem(off, a.id, "A1001");
        expect(Object.keys(item).some((k) => /anchor|typedPurchaseDate|purchaseDateSource/.test(k))).toBe(false);
        // the same env still anchors a firm with no setting of its own
        await createRma(live, [{ serial: "A1001", date: "2026-02-05" }]);
        expect(await anchorCount(live)).toBe(1);
    });

    it("the service functions all stand down", async () => {
        const svc = await import("@/lib/services/serialAnchor.service");
        const job = { kind: "rma" as const, id: "j1", code: "R-1" };
        expect(await svc.getAnchorMode(off.firmId)).toBe("off");
        expect((await svc.resolveForRegistration({ firmId: off.firmId, serial: "Z1", typedDate: "2026-01-01", job })).status).toBe("off");
        expect((await svc.resolveForEdit({ firmId: off.firmId, serial: "Z1", typedDate: "2026-01-01", storedDate: null, job, existedBefore: true, closed: true })).status).toBe("off");
        await svc.assertRegistrationPossible(off.firmId, "Z1", null); // would be a 400 in mode on
        expect(await svc.linkReplacement({ firmId: off.firmId, oldSerial: "Z1", newSerial: "Z2", kind: "rma_same_day", ref: "r", job } as never)).toEqual({ linked: false, reason: "off" });
        expect(await svc.markNewSale({ firmId: off.firmId, serial: "Z1", billDate: new Date("2026-01-01"), ref: { id: "b", code: "B" } as never })).toEqual({ applied: false, reason: "off" });
        expect(await svc.releaseAnchorIfOrphan(off.firmId, "Z1", job)).toBe(false);
        expect((await rejects(svc.correct({ firmId: off.firmId, serial: "Z1", purchaseDate: "2026-02-01", reason: "a perfectly good reason", actor: { id: off.admin.id } }))).extra.code).toBe("ANCHOR_MODE_OFF");
        expect(await view(off, "Z1")).toMatchObject({ mode: "off", state: "none", locked: false });
        expect(await anchorCount(off)).toBe(0);
    });

    it("on-site flow: a ticket needs no date and writes no anchor", async () => {
        const os = await import("@/lib/services/onSiteRequest.service");
        const made = await os.createOnSiteRequest(off.emp, {
            customerDetails: { name: "Rahul", phone: "9876543210", address: "12 Main St" },
            productDetails: { name: "Split AC", model: "X1", serialNumber: "OS-1001", problemDescription: "x" },
            billingDetails: {},
            notifyCustomer: false,
        });
        expect(await anchorCount(off)).toBe(0);
        const res = await os.updateOnSiteRequestDetails(String(made.id), off.admin, { customerDetails: { name: "Rahul", phone: "9876543210", address: "a" }, productDetails: { name: "Split AC", serialNumber: "OS-2002", problemDescription: "x" }, billingDetails: { billingDate: "2026-02-05" } });
        expect(res).toMatchObject({ locked: false, purchaseDateSource: null });
        expect(await anchorCount(off)).toBe(0);
    });
});

describe("mode off: closed jobs stay editable (serial and purchase date), as before this branch", () => {
    it("a closed RMA item can get a new purchase date, and a new serial (the rename handling is unchanged from before)", async () => {
        const rma = await createRma(off, [{ serial: "TYPO-1", date: "2026-02-05" }]);
        await off.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rma.id) }, { $set: { status: "closed", "servicedProducts.0.items.0.status": "closed" } });
        await editRma(off, rma.id, [{ serial: "TYPO-1", date: "2026-03-09" }]);
        let item = (await getRma(off, rma.id)).servicedProducts[0].items[0];
        expect(day(item.purchaseDate)).toBe("2026-03-09");
        expect(item.status).toBe("closed");
        await editRma(off, rma.id, [{ serial: "REAL-1", date: "2026-03-09" }]);
        item = (await getRma(off, rma.id)).servicedProducts[0].items[0];
        expect(item.serialNumber).toBe("REAL-1");
        expect(await anchorCount(off)).toBe(0);
    });
});
