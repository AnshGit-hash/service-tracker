// T-118: the code-review findings (WS-CR-xxx) and the QA bugs (WS-BUG-xxx) on the server.
import { NextRequest } from "next/server";
import { ObjectId } from "mongodb";
import { SignJWT } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { anchorDoc, createRma, day, editRma, getRma, rejects, replaceSameDay, resetAll, rmaBody, rmaItem, seedFirm, setMode, view, type Actor, type World } from "./helpers";

let w: World;
beforeEach(async () => {
    await resetAll();
    w = await seedFirm();
});
afterEach(() => {
    vi.restoreAllMocks();
});

const anchorSvc = () => import("@/lib/services/serialAnchor.service");

async function swapSetup() {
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

describe("WS-CR-001: shadow never fails a save because of the anchor", () => {
    beforeEach(async () => {
        await setMode(w, "shadow");
    });

    it("RMA create falls back to the typed date when registering fails", async () => {
        const svc = await anchorSvc();
        vi.spyOn(svc, "resolveForRegistration").mockRejectedValue(new Error("anchor store down"));
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        expect(day((await rmaItem(w, rma.id, "A1001")).purchaseDate)).toBe("2026-02-05");
        expect((await rmaItem(w, rma.id, "A1001")).anchorKey).toBeUndefined();
    });

    it("RMA edit falls back to the typed date when the check fails", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        const svc = await anchorSvc();
        vi.spyOn(svc, "resolveForEdit").mockRejectedValue(new Error("anchor store down"));
        await editRma(w, rma.id, [{ serial: "A1001", date: "2026-03-03" }]);
        expect(day((await rmaItem(w, rma.id, "A1001")).purchaseDate)).toBe("2026-03-03");
    });

    it("mode on still refuses (the anchor decides there)", async () => {
        await setMode(w, "on");
        const svc = await anchorSvc();
        vi.spyOn(svc, "resolveForRegistration").mockRejectedValue(new Error("anchor store down"));
        await rejects(createRma(w, [{ serial: "A1001", date: "2026-02-05" }]));
        expect(await w.db.collection("serviceRequests").countDocuments()).toBe(0);
    });

    it("a challan receive is committed even when linking the swap fails; shadow writes no newSerialNumber to the job", async () => {
        const { rma, receive, challan } = await swapSetup();
        const svc = await anchorSvc();
        vi.spyOn(svc, "linkReplacement").mockRejectedValue(new Error("anchor store down"));
        await receive();
        const saved: any = await w.db.collection("transportChallans").findOne({ _id: challan._id });
        expect(saved.items[0].received).toBe(true);
        const back = (await getRma(w, rma.id)).statusUpdates.filter((u: any) => u.status === "back_from_service");
        expect(back).toHaveLength(1); // WS-CR-016: the status update is written once
        expect(back[0].details.newSerialNumber).toBeUndefined(); // WS-CR-007
        expect(await anchorDoc(w, "SC-NEW-1")).toBeNull();
    });

    it("shadow still records the swap in the anchors when nothing fails, without touching the job", async () => {
        const { rma, receive } = await swapSetup();
        await receive();
        expect(await anchorDoc(w, "SC-NEW-1")).toMatchObject({ kind: "replacement", rootKey: "A1001" });
        expect((await getRma(w, rma.id)).statusUpdates.find((u: any) => u.status === "back_from_service").details.newSerialNumber).toBeUndefined();
    });

    it("mode on writes newSerialNumber and links after the commit; a reversal unlinks after its commit", async () => {
        await setMode(w, "on");
        const { rma, receive, tc, challan } = await swapSetup();
        await receive();
        expect((await getRma(w, rma.id)).statusUpdates.find((u: any) => u.status === "back_from_service").details.newSerialNumber).toBe("SC-NEW-1");
        expect(await anchorDoc(w, "SC-NEW-1")).toMatchObject({ rootKey: "A1001" });
        const svc = await anchorSvc();
        vi.spyOn(svc, "unlink").mockRejectedValue(new Error("anchor store down"));
        await tc.reverseReceivedTransportChallanItem({ firmId: w.firmId, userId: w.emp.id, challanId: challan._id.toString(), serialNumber: "A1001", reason: "wrong" });
        const saved: any = await w.db.collection("transportChallans").findOne({ _id: challan._id });
        expect(saved.items[0].received).toBe(false); // the reversal stands although the unlink failed
    });
});

describe("WS-CR-002: a correction needs mode on", () => {
    it("shadow refuses with ANCHOR_MODE_NOT_ON and rewrites nothing; the view offers no correction", async () => {
        await setMode(w, "shadow");
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        const svc = await anchorSvc();
        const err = await rejects(svc.correct({ firmId: w.firmId, serial: "A1001", purchaseDate: "2026-01-01", reason: "a perfectly good reason", actor: { id: w.admin.id } }));
        expect(err.status).toBe(409);
        expect(err.extra.code).toBe("ANCHOR_MODE_NOT_ON");
        expect(day((await rmaItem(w, rma.id, "A1001")).purchaseDate)).toBe("2026-02-05");
        expect((await view(w, "A1001")).canCorrect).toBe(false);
    });

    it("off keeps ANCHOR_MODE_OFF", async () => {
        await setMode(w, "off");
        const svc = await anchorSvc();
        expect((await rejects(svc.correct({ firmId: w.firmId, serial: "A1001", purchaseDate: "2026-01-01", reason: "a perfectly good reason", actor: { id: w.admin.id } }))).extra.code).toBe("ANCHOR_MODE_OFF");
    });
});

describe("WS-CR-003 (server): a closed item keeps its warranty flag and charge", () => {
    async function closedItem() {
        const rma = await createRma(w, [
            { serial: "A1001", date: "2026-02-05" },
            { serial: "B2002", date: "2026-03-05" },
        ]);
        await w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rma.id) }, { $set: { "servicedProducts.0.items.0.status": "closed", "servicedProducts.0.items.0.inWarranty": true, "servicedProducts.0.items.0.serviceCharge": 0 } });
        return rma;
    }
    const post = (rma: { id: string }, mode?: string) => {
        void mode;
        const body: any = rmaBody(w, [{ serial: "A1001", date: "2026-02-05" }, { serial: "B2002", date: "2026-03-05" }]);
        body.servicedProducts[0].items[0].inWarranty = false;
        body.servicedProducts[0].items[0].serviceCharge = 500;
        body.servicedProducts[0].items[1].inWarranty = false;
        body.servicedProducts[0].items[1].serviceCharge = 700;
        return import("@/lib/services/serviceRequest.service").then((s) => s.updateServiceRequestInfo(rma.id, w.firmId, w.emp.id, body));
    };

    it("mode on: the closed item is untouched, the open one follows the form", async () => {
        const rma = await closedItem();
        await post(rma);
        expect(await rmaItem(w, rma.id, "A1001")).toMatchObject({ inWarranty: true, serviceCharge: 0 });
        expect(await rmaItem(w, rma.id, "B2002")).toMatchObject({ inWarranty: false, serviceCharge: 700 });
    });

    it("mode off keeps today's behaviour (the form wins)", async () => {
        await setMode(w, "off");
        const rma = await closedItem();
        await post(rma);
        expect(await rmaItem(w, rma.id, "A1001")).toMatchObject({ inWarranty: false, serviceCharge: 500 });
    });
});

describe("WS-CR-005: on-site create validates the date before taking a ticket number", () => {
    const counter = async () => w.db.collection("counters").findOne({ _id: `on-site:${w.firmId}:${new Date().getFullYear()}` as any });
    const make = (date: string | null) =>
        import("@/lib/services/onSiteRequest.service").then((os) =>
            os.createOnSiteRequest(w.emp, {
                customerDetails: { name: "Rahul", phone: "9876543210", address: "12 Main St" },
                productDetails: { name: "Split AC", model: "X1", serialNumber: "OS-7007", problemDescription: "x" },
                billingDetails: date === null ? {} : { billingDate: date },
                notifyCustomer: false,
            })
        );

    it("mode on: a missing, future or invalid date burns no ticket number", async () => {
        for (const date of [null, "2999-01-01", "2026-02-30", "05/02/2026"]) {
            await rejects(make(date));
        }
        expect(await counter()).toBeNull();
        expect((await make("2026-02-05")).ticketId).toMatch(/-0001$/);
    });

    it("mode off: a future date burns no ticket number either", async () => {
        await setMode(w, "off");
        await rejects(make("2999-01-01"));
        expect(await counter()).toBeNull();
    });
});

describe("WS-CR-006 and WS-BUG-002: typed dates", () => {
    it("shadow stores a bad typed date as typed and records the difference", async () => {
        await setMode(w, "shadow");
        const a = await createRma(w, [{ serial: "A1001", date: "2099-01-01" }]);
        const b = await createRma(w, [{ serial: "B2002", date: "1990-05-05" }]);
        const itemA = await rmaItem(w, a.id, "A1001");
        expect(day(itemA.purchaseDate)).toBe("2099-01-01");
        expect(itemA.anchorCheck).toMatchObject({ invalidTyped: true, typedRaw: expect.any(String) });
        expect(day((await rmaItem(w, b.id, "B2002")).purchaseDate)).toBe("1990-05-05");
        expect((await anchorDoc(w, "A1001")).purchaseDate).toBeNull();
    });

    it("shadow edit keeps the typed date even for an anchored serial", async () => {
        await setMode(w, "shadow");
        const first = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        const second = await createRma(w, [{ serial: "A1001", date: "2026-04-04" }]);
        expect(day((await rmaItem(w, second.id, "A1001")).purchaseDate)).toBe("2026-04-04");
        expect((await rmaItem(w, second.id, "A1001")).anchorCheck).toMatchObject({ typedDate: expect.anything() });
        await editRma(w, second.id, [{ serial: "A1001", date: "2026-05-05" }]);
        expect(day((await rmaItem(w, second.id, "A1001")).purchaseDate)).toBe("2026-05-05");
        void first;
    });

    it.each(["2026-02-30", "05/02/2026", "2026-13-01", "yesterday", "2026-2-5"])("mode on rejects %s", async (bad) => {
        const err = await rejects(createRma(w, [{ serial: "A1001", date: bad }]));
        expect(err.extra.code).toBe("PURCHASE_DATE_INVALID");
        expect(await anchorDoc(w, "A1001")).toBeNull();
    });

    it("mode on accepts YYYY-MM-DD and ISO date-times", async () => {
        await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        await createRma(w, [{ serial: "B2002", date: "2026-02-05T10:30:00.000Z" }]);
        expect(day((await anchorDoc(w, "B2002")).purchaseDate)).toBe("2026-02-05");
    });

    it("an RMA edit with a bad date on a new serial is refused in mode on", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        const err = await rejects(editRma(w, rma.id, [{ serial: "A1001", date: "2026-02-05" }, { serial: "NEWSER-1", date: "2026-02-30" }]));
        expect(err.extra.code).toBe("PURCHASE_DATE_INVALID");
    });

    it("on-site mode on rejects an impossible day", async () => {
        const os = await import("@/lib/services/onSiteRequest.service");
        const err = await rejects(os.createOnSiteRequest(w.emp, { customerDetails: { name: "R", phone: "9876543210", address: "x" }, productDetails: { name: "AC", serialNumber: "OS-8008", problemDescription: "x" }, billingDetails: { billingDate: "2026-02-30" }, notifyCustomer: false }));
        expect(err.code).toBe("PURCHASE_DATE_INVALID");
    });

    it("mode off does not validate: a future or pre-2000 date is stored exactly as typed", async () => {
        await setMode(w, "off");
        const rma = await createRma(w, [{ serial: "A1001", date: "2099-01-01" }, { serial: "B2002", date: "1990-05-05" }]);
        expect(day((await rmaItem(w, rma.id, "A1001")).purchaseDate)).toBe("2099-01-01");
        expect(day((await rmaItem(w, rma.id, "B2002")).purchaseDate)).toBe("1990-05-05");
        expect(await w.db.collection("serialPurchaseAnchors").countDocuments()).toBe(0);
    });
});

describe("WS-CR-004 (server) and WS-BUG-004: the IST day", () => {
    it("'today' is the India day: 02:00 IST on 12 Oct accepts 12 Oct but not 13 Oct", async () => {
        const svc = await anchorSvc();
        const at = new Date("2026-10-11T20:30:00Z"); // 02:00 IST on 12 Oct 2026
        expect(day(svc.parseTypedDate("2026-10-12", true, at))).toBe("2026-10-12");
        expect((() => { try { svc.parseTypedDate("2026-10-13", true, at); } catch (e: any) { return e.extra.code; } })()).toBe("PURCHASE_DATE_INVALID");
        // the same instant is still 11 Oct in UTC; a UTC-based check would have refused 12 Oct
        expect(svc.parseTypedDate("2026-10-12", false, new Date("2026-10-11T10:00:00Z"))).toBeNull();
    });

    it("a registration at 02:00 IST is labelled with the India day", async () => {
        await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        await w.db.collection("serialPurchaseAnchors").updateOne({ serialKey: "A1001" }, { $set: { "firstRegistration.at": new Date("2026-10-11T20:30:00Z") } });
        const v = await view(w, "A1001");
        expect(v.label).toContain("First registered on 12 Oct 2026");
        expect(v.root?.firstRegisteredOn).toBe("2026-10-12");
        expect(v.purchaseDate).toBe("2026-02-05"); // the purchase date itself is a calendar day and is not shifted
    });
});

describe("WS-BUG-001: no edit on a closed only-job", () => {
    it("RMA: the only job of a serial is locked once its item is closed", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        const job = { kind: "rma" as const, id: rma.id };
        expect(await view(w, "A1001", { job })).toMatchObject({ canEditOnThisJob: true, locked: false });
        await w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(rma.id) }, { $set: { "servicedProducts.0.items.0.status": "closed" } });
        expect(await view(w, "A1001", { job })).toMatchObject({ canEditOnThisJob: false, locked: true, lockedReason: "anchored" });
    });

    it("on-site: a closed ticket is locked", async () => {
        const os = await import("@/lib/services/onSiteRequest.service");
        const made = await os.createOnSiteRequest(w.emp, { customerDetails: { name: "R", phone: "9876543210", address: "x" }, productDetails: { name: "AC", serialNumber: "OS-9009", problemDescription: "x" }, billingDetails: { billingDate: "2026-02-05" }, notifyCustomer: false });
        const job = { kind: "on_site" as const, id: String(made.id) };
        expect((await view(w, "OS-9009", { job })).canEditOnThisJob).toBe(true);
        await w.db.collection("onSiteRequests").updateOne({ _id: new ObjectId(String(made.id)) }, { $set: { status: "closed" } });
        expect(await view(w, "OS-9009", { job })).toMatchObject({ canEditOnThisJob: false, locked: true });
    });
});

describe("WS-BUG-003: replacementDetails.newSerial goes through the anchors", () => {
    it("the renamed unit becomes the replacement of the old serial", async () => {
        const { PUT } = await import("@/app/api/employee/service-requests/[id]/items/[serialNumber]/status/route");
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        const jwt = await new SignJWT({ id: w.emp.id, role: w.emp.role, firmId: w.emp.firmId }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode(process.env.JWT_SECRET_KEY!));
        const res = await PUT(
            new NextRequest("http://localhost/x", { method: "PUT", headers: { "content-type": "application/json", authorization: `Bearer ${jwt}` }, body: JSON.stringify({ status: "in_for_service", details: {}, replacementDetails: { newSerial: "RENAMED-1" } }) }),
            { params: Promise.resolve({ id: rma.id, serialNumber: "A1001" }) }
        );
        expect(res.status).toBe(200);
        expect(await anchorDoc(w, "RENAMED-1")).toMatchObject({ kind: "replacement", rootKey: "A1001" });
        expect((await view(w, "RENAMED-1")).purchaseDate).toBe("2026-02-05");
    });
});

describe("WS-CR-008, 009, 010: what a correction does to open jobs", () => {
    it("on-site logs carry the ticket's own status; RMA and tickets are told to recheck the warranty", async () => {
        const os = await import("@/lib/services/onSiteRequest.service");
        const made = await os.createOnSiteRequest(w.emp, { customerDetails: { name: "R", phone: "9876543210", address: "x" }, productDetails: { name: "AC", serialNumber: "A1001", problemDescription: "x" }, billingDetails: { billingDate: "2026-02-05" }, notifyCustomer: false });
        await w.db.collection("onSiteRequests").updateOne({ _id: new ObjectId(String(made.id)) }, { $set: { status: "work_in_progress" } });
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        const svc = await anchorSvc();
        await svc.correct({ firmId: w.firmId, serial: "A1001", purchaseDate: "2026-01-01", reason: "invoice found later", actor: { id: w.admin.id, name: "a" } });
        const ticket: any = await w.db.collection("onSiteRequests").findOne({ _id: new ObjectId(String(made.id)) });
        const log = ticket.logs[ticket.logs.length - 1];
        expect(log.status).toBe("work_in_progress");
        expect(log.notes).toContain("in warranty");
        expect(day(ticket.billingDetails.billingDate)).toBe("2026-01-01");
        const update = (await getRma(w, rma.id)).statusUpdates.find((u: any) => u.status === "informationUpdated" && u.details.note);
        expect(update.details.note).toContain("Check whether this job is still in warranty");
        expect(update.details.changes).toBe(update.details.note);
    });

    it("an open item of another brand with the same serial keeps its own date", async () => {
        await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        const other: any = rmaBody(w, [{ serial: "A1001", date: "2026-07-07" }]);
        other.servicedProducts[0].companyId = new ObjectId().toString();
        other.servicedProducts[0].companyName = "Other brand";
        const rmaSvc = await import("@/lib/services/serviceRequest.service");
        const created = await rmaSvc.createServiceRequest(other, w.firmId, w.emp.id);
        expect(day(created.servicedProducts[0].items[0].purchaseDate)).toBe("2026-07-07"); // collision: typed date kept
        const svc = await anchorSvc();
        await svc.correct({ firmId: w.firmId, serial: "A1001", purchaseDate: "2026-01-01", reason: "invoice found later", actor: { id: w.admin.id, name: "a" } });
        expect(day((await rmaItem(w, created._id.toString(), "A1001")).purchaseDate)).toBe("2026-07-07");
    });
});

describe("WS-CR-011: serial lookups use indexes, not a regex", () => {
    it("a legacy job (no stored key, other case) still counts as another job", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        await w.db.collection("serviceRequests").insertOne({
            firmId: w.firmOid, contactId: new ObjectId(w.contactId), rmaCode: "LEGACY-1", status: "in_for_service", createdAt: new Date(), updatedAt: new Date(),
            servicedProducts: [{ productId: new ObjectId(w.productId), companyId: new ObjectId(w.companyId), productName: "AC", items: [{ serialNumber: "a1001", status: "in_for_service", purchaseDate: new Date("2026-02-05") }] }], statusUpdates: [],
        });
        expect((await view(w, "A1001", { job: { kind: "rma", id: rma.id } })).canEditOnThisJob).toBe(false);
    });

    it("the lookup plan uses the collation indexes on all three collections", async () => {
        await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        const explain = async (collection: string, filter: object) =>
            JSON.stringify(await w.db.collection(collection).find(filter, { collation: { locale: "en", strength: 2 } }).explain("queryPlanner"));
        const key = "A1001";
        expect(await explain("serviceRequests", { firmId: w.firmOid, $or: [{ "servicedProducts.items.anchorKey": key }, { "servicedProducts.items.serialNumber": key }] })).toContain("IXSCAN");
        expect(await explain("onSiteRequests", { firmId: w.firmOid, $or: [{ "billingDetails.anchorKey": key }, { "productDetails.serialNumber": key }] })).toContain("IXSCAN");
        expect(await explain("directStockBills", { firmId: w.firmOid, serialNumber: key })).toContain("IXSCAN");
    });
});

describe("WS-CR-012: the lookup is rate limited per user", () => {
    it("answers 429 after 120 lookups in a minute, per user", async () => {
        const { GET } = await import("@/app/api/serial-anchors/route");
        const sign = (u: Pick<Actor, "id" | "role" | "firmId">) => new SignJWT({ id: u.id, role: u.role, firmId: u.firmId }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode(process.env.JWT_SECRET_KEY!));
        const hit = async (u: Actor) => (await GET(new NextRequest("http://localhost/api/serial-anchors?serial=ZZZ-1", { headers: { authorization: `Bearer ${await sign(u)}` } }), { params: Promise.resolve({}) })).status;
        const statuses: number[] = [];
        for (let i = 0; i < 121; i++) statuses.push(await hit(w.emp));
        expect(statuses.slice(0, 120).every((s) => s === 200)).toBe(true);
        expect(statuses[120]).toBe(429);
        expect(await hit(w.admin)).toBe(200);
    });
});

describe("WS-CR-N2: no false shadow mismatch for an on-site ticket typed with a time part", () => {
    it("logs nothing when the anchor and the typed date are the same day", async () => {
        await setMode(w, "shadow");
        await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const os = await import("@/lib/services/onSiteRequest.service");
        await os.createOnSiteRequest(w.emp, { customerDetails: { name: "R", phone: "9876543210", address: "x" }, productDetails: { name: "AC", serialNumber: "A1001", problemDescription: "x" }, billingDetails: { billingDate: "2026-02-05T15:30:00" }, notifyCustomer: false });
        expect(warn.mock.calls.filter((c) => String(c[0]).includes("shadow mismatch"))).toHaveLength(0);
    });
});

void replaceSameDay;
