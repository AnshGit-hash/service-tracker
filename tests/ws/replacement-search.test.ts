// The dashboard searches find the customer by the serial that was handed over in a replacement
// (lib/utils/replacement-serials.ts), using the same RMA list the dashboards load.
import { ObjectId } from "mongodb";
import { beforeEach, describe, expect, it } from "vitest";
import { anySerialMatches, onSiteReplacementSerials, rmaReplacementSerials } from "@/lib/utils/replacement-serials";
import { createRma, replaceSameDay, resetAll, seedContact, seedFirm, type World } from "./helpers";

let w: World;
beforeEach(async () => {
    await resetAll();
    // Serial anchoring is off on the production server, so the search must not depend on it.
    w = await seedFirm("Firm A", "off");
});

async function listed(rmaCode: string) {
    const svc = await import("@/lib/services/serviceRequest.service");
    const list = await svc.getServiceRequestsByFirm(w.firmId);
    return list.find((r: any) => r.rmaCode === rmaCode) as any;
}

/** What a search box does with a list: keep the requests whose replacement serials contain the text. */
const search = (requests: any[], text: string) => requests.filter((r) => anySerialMatches(rmaReplacementSerials(r), text.toLowerCase().trim()));

describe("RMA search by replacement serial", () => {
    it("finds the customer by the serial given in a same-day replacement, and by the one it replaced", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        await replaceSameDay(w, rma.id, "A1001", "B2002");
        const request = await listed(rma.rmaCode);

        // The old search looked only at the items' own serials, which never include the unit handed over.
        const itemSerials = request.servicedProducts.flatMap((p: any) => p.items.map((i: any) => i.serialNumber));
        expect(itemSerials.some((s: string) => s.toLowerCase().includes("b2002"))).toBe(false);

        expect(rmaReplacementSerials(request)).toEqual(expect.arrayContaining(["B2002", "A1001"]));
        for (const text of ["B2002", "b2002", "  b2002 ", "b20"]) expect(search([request], text)).toHaveLength(1);
        expect(search([request], "zzz")).toHaveLength(0);
        expect(request.requesterInfo.name).toBe("Rahul");
    });

    it("finds the customer by a unit picked from replacement stock", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        const stock = await w.db.collection("replacementStock").insertOne({ firmId: w.firmOid, productId: new ObjectId(w.productId), productName: "Split AC", modelNo: "X1", companyName: "Acme", serialNumber: "STK-001", status: "available", addedAt: new Date(), currentChallanId: null });
        await w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rma.id) }, { $set: { pendingOtp: { code: "123456", expiry: new Date(Date.now() + 600_000), serialNumbers: ["A1001"] } } });
        const svc = await import("@/lib/services/serviceRequest.service");
        await svc.updateServiceRequestItemStatus(rma.id, "A1001", w.firmId, w.emp.id, "same_day_replacement", { replacementStockId: stock.insertedId.toString() }, "123456", false);

        const request = await listed(rma.rmaCode);
        expect(search([request], "stk-001")).toHaveLength(1);
        expect(request.requesterInfo.name).toBe("Rahul");
    });

    it("only the customer who received the unit comes up, not other customers", async () => {
        const mine = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        const otherContact = await seedContact(w, "Priya");
        const other = await createRma(w, [{ serial: "C3003", date: "2026-03-01" }], otherContact);
        await replaceSameDay(w, mine.id, "A1001", "B2002");

        const svc = await import("@/lib/services/serviceRequest.service");
        const all = await svc.getServiceRequestsByFirm(w.firmId);
        const hits = search(all, "B2002");
        expect(hits.map((r: any) => r.rmaCode)).toEqual([mine.rmaCode]);
        expect(hits[0].requesterInfo.name).toBe("Rahul");
        expect(search(all, "C3003")).toHaveLength(0);
        expect(other.rmaCode).not.toBe(mine.rmaCode);
    });

    it("an RMA with no replacement has none to search", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        expect(rmaReplacementSerials(await listed(rma.rmaCode))).toEqual([]);
    });

    it("also reads the keys older records and the service-center swap use", () => {
        const request = { statusUpdates: [{ details: { newSerialNumber: "SC-9" } }, { details: { newSerial: "SC-8" } }, { details: null }, {}] };
        expect(rmaReplacementSerials(request)).toEqual(["SC-9", "SC-8"]);
        expect(rmaReplacementSerials(null)).toEqual([]);
        expect(rmaReplacementSerials({ statusUpdates: [{ details: { replacements: [{ newSerial: " ", oldSerial: 5 }, null] } }] })).toEqual([]);
    });
});

describe("on-site search by replacement serial", () => {
    const doa = (status: string, replacement: string | null, faulty = "DEAD-1") => ({ status, faultySerialNumber: faulty, replacement: replacement ? { serialNumber: replacement } : null });

    it("includes the replacement unit and the dead unit of requests that were approved or delivered", () => {
        expect(onSiteReplacementSerials({ doaRequests: [doa("delivered", "NEW-1")] })).toEqual(["NEW-1", "DEAD-1"]);
        expect(onSiteReplacementSerials({ doaRequests: [doa("approved", "NEW-2", "DEAD-2")] })).toEqual(["NEW-2", "DEAD-2"]);
        expect(onSiteReplacementSerials({ doaRequests: [doa("requested", null)] })).toEqual(["DEAD-1"]);
    });

    it("ignores rejected and cancelled requests and tickets without any", () => {
        expect(onSiteReplacementSerials({ doaRequests: [doa("rejected", "NEW-3"), doa("cancelled", "NEW-4")] })).toEqual([]);
        expect(onSiteReplacementSerials({})).toEqual([]);
        expect(onSiteReplacementSerials(null)).toEqual([]);
    });

    it("matches case-insensitively on part of the serial", () => {
        const serials = onSiteReplacementSerials({ doaRequests: [doa("delivered", "ZL-AB12")] });
        expect(anySerialMatches(serials, "ab12")).toBe(true);
        expect(anySerialMatches(serials, "nope")).toBe(false);
    });
});
