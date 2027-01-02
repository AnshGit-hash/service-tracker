// T-136: a serial rename keeps an RMA item's progress, and a firm admin can correct a closed on-site ticket (serial + date only).
import { SignJWT } from "jose";
import { NextRequest } from "next/server";
import { ObjectId } from "mongodb";
import { beforeEach, describe, expect, it } from "vitest";
import { type Actor, anchorDoc, createRma, day, editRma, getRma, rejects, resetAll, rmaBody, seedFirm, setMode, type Mode, type World } from "./helpers";

let w: World;
let eng: Actor;
const MODES: Mode[] = ["off", "shadow", "on"];

beforeEach(async () => {
    await resetAll();
    w = await seedFirm();
    const _id = new ObjectId();
    await w.db.collection("users").insertOne({ _id, role: "engineer", name: "eng", phone: "9000000003", email: "e@x.test", status: "active", firmId: w.firmOid, area: "N", pincode: "110001" });
    eng = { id: _id.toString(), role: "engineer", firmId: w.firmId, name: "eng", branchId: null };
});

const closeItem = (id: string, index = 0) =>
    w.db.collection("serviceRequests").updateOne({ _id: new ObjectId(id) }, { $set: { [`servicedProducts.0.items.${index}.status`]: "closed", [`servicedProducts.0.items.${index}.closedAt`]: new Date("2026-03-01"), [`servicedProducts.0.items.${index}.serviceCharge`]: 450, [`servicedProducts.0.items.${index}.inWarranty`]: false } });
const items = async (id: string) => (await getRma(w, id)).servicedProducts.flatMap((p: any) => p.items);

describe.each(MODES)("RMA serial rename (mode %s)", (mode) => {
    beforeEach(async () => setMode(w, mode));

    it("a closed item renamed by position keeps status, closedAt, charge and warranty, and the history says so", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        await closeItem(rma.id);
        await editRma(w, rma.id, [{ serial: "A1002", date: "2026-02-05" }]);
        const [item] = await items(rma.id);
        expect(item).toMatchObject({ serialNumber: "A1002", status: "closed", serviceCharge: mode === "on" ? 450 : 0, inWarranty: mode === "on" ? false : true });
        expect(day(item.closedAt)).toBe("2026-03-01");
        const updates = (await getRma(w, rma.id)).statusUpdates;
        const line = updates.find((u: any) => u.details?.serialCorrection);
        expect(line.details.changes).toBe("Serial corrected from A1001 to A1002 by emp Firm A");
        expect(line.details).toMatchObject({ item: "A1002", serialCorrection: { from: "A1001", to: "A1002" } });
        expect(String(line.updatedByUserId)).toBe(w.emp.id);
    });

    it("previousSerialNumber pairs the right item when several change at once; the others stay as they were", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }, { serial: "B2002", date: "2026-02-06" }]);
        await closeItem(rma.id, 1);
        const body = rmaBody(w, [{ serial: "A1009", date: "2026-02-05" }, { serial: "B2009", date: "2026-02-06" }]);
        (body.servicedProducts[0].items[0] as any).previousSerialNumber = "A1001";
        (body.servicedProducts[0].items[1] as any).previousSerialNumber = "B2002";
        const svc = await import("@/lib/services/serviceRequest.service");
        await svc.updateServiceRequestInfo(rma.id, w.firmId, w.emp.id, body);
        const [a, b] = await items(rma.id);
        expect(a).toMatchObject({ serialNumber: "A1009", status: "in_for_service" });
        expect(b).toMatchObject({ serialNumber: "B2009", status: "closed" });
    });

    it("with several unmatched items and no previousSerialNumber nothing is guessed: they start fresh", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }, { serial: "B2002", date: "2026-02-06" }]);
        await editRma(w, rma.id, [{ serial: "C3003", date: "2026-02-05" }, { serial: "D4004", date: "2026-02-06" }]);
        expect((await items(rma.id)).map((i: any) => [i.serialNumber, i.status])).toEqual([["C3003", "in_for_service"], ["D4004", "in_for_service"]]);
        expect((await getRma(w, rma.id)).statusUpdates.filter((u: any) => u.details?.serialCorrection)).toEqual([]);
    });

    it("closed units cannot be swapped for new ones: that would turn them into fresh units with no Reopen", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }, { serial: "B2002", date: "2026-02-06" }]);
        await closeItem(rma.id, 0);
        await closeItem(rma.id, 1);
        const before = await getRma(w, rma.id);
        const error = await rejects(editRma(w, rma.id, [{ serial: "C3003", date: "2026-02-05" }, { serial: "D4004", date: "2026-02-06" }]));
        expect({ status: error.status, message: error.message }).toEqual({ status: 409, message: "A1001 is Closed. Undo its status changes before removing it from the service request." });
        expect(await getRma(w, rma.id)).toEqual(before);
    });

    it("an unchanged serial keeps everything, and a renamed open item stays open", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }, { serial: "B2002", date: "2026-02-06" }]);
        await closeItem(rma.id, 0);
        await editRma(w, rma.id, [{ serial: "A1001", date: "2026-02-05" }, { serial: "B2002", date: "2026-02-06", problem: "changed" }]);
        let list = await items(rma.id);
        expect(list.map((i: any) => i.status)).toEqual(["closed", "in_for_service"]);
        expect(list[1].problemDescription).toBe("changed");
        await editRma(w, rma.id, [{ serial: "A1001", date: "2026-02-05" }, { serial: "B2099", date: "2026-02-06" }]);
        list = await items(rma.id);
        expect(list.map((i: any) => [i.serialNumber, i.status])).toEqual([["A1001", "closed"], ["B2099", "in_for_service"]]);
    });

    it("a new item added next to a closed one starts in_for_service", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        await closeItem(rma.id);
        await editRma(w, rma.id, [{ serial: "A1001", date: "2026-02-05" }, { serial: "Z9009", date: "2026-02-07" }]);
        expect((await items(rma.id)).map((i: any) => i.status)).toEqual(["closed", "in_for_service"]);
    });
});

describe("RMA rename in mode on keeps the closed item's own date", () => {
    it("the form's date is ignored for a renamed closed item and the new serial is anchored with it", async () => {
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        await closeItem(rma.id);
        await editRma(w, rma.id, [{ serial: "A1002", date: "2026-07-07" }]);
        const [item] = await items(rma.id);
        expect(day(item.purchaseDate)).toBe("2026-02-05");
        expect(day((await anchorDoc(w, "A1002")).purchaseDate)).toBe("2026-02-05");
        expect(await anchorDoc(w, "A1001")).toBeNull();
    });
});

// ---------------------------------------------------------------------------------------------------------------------

const PHONE = "9876543210";
async function closedTicket(serial = "OS-5005", date: string | null = "2026-02-05") {
    const os = await import("@/lib/services/onSiteRequest.service");
    const made = await os.createOnSiteRequest(w.emp, {
        customerDetails: { name: "Rahul", phone: PHONE, address: "12 Main St" },
        productDetails: { name: "Split AC", model: "X1", serialNumber: serial, problemDescription: "Not cooling" },
        billingDetails: date === null ? {} : { billingDate: date },
        notifyCustomer: false,
    });
    await w.db.collection("onSiteRequests").updateOne({ _id: new ObjectId(String(made.id)) }, { $set: { status: "closed" } });
    return String(made.id);
}
const ticketDoc = async (id: string) => (await w.db.collection("onSiteRequests").findOne({ _id: new ObjectId(id) })) as any;
const reason = "Wrong serial typed at the door, checked invoice";
const correct = async (id: string, actor: Actor, body: any) => (await import("@/lib/services/onSiteRequest.service")).correctClosedOnSiteRequest(id, actor, body);

describe.each(MODES)("closed on-site correction (mode %s)", (mode) => {
    beforeEach(async () => setMode(w, mode));

    it("a firm admin changes the serial and the date, and the audit says who, old and new", async () => {
        const id = await closedTicket();
        const res = await correct(id, w.admin, { serialNumber: "OS-5006", purchaseDate: "2026-03-04", reason });
        expect(res).toMatchObject({ serialNumber: "OS-5006", purchaseDate: "2026-03-04" });
        const t = await ticketDoc(id);
        expect(t.status).toBe("closed");
        expect(t.productDetails.serialNumber).toBe("OS-5006");
        expect(day(t.billingDetails.billingDate)).toBe("2026-03-04");
        const log = t.logs[t.logs.length - 1];
        expect(String(log.updatedByUserId)).toBe(w.admin.id);
        expect(log.metadata).toMatchObject({ closedCorrection: true, reason, byName: "admin Firm A" });
        expect(log.metadata.changes).toEqual([{ field: "serialNumber", from: "OS-5005", to: "OS-5006" }, { field: "purchaseDate", from: "2026-02-05", to: "2026-03-04" }]);
        expect(log.notes).toContain("OS-5005 -> OS-5006");
        expect(log.notes).toContain("2026-02-05 -> 2026-03-04");
    });

    it("refuses an employee and an engineer (403), nothing changes", async () => {
        const id = await closedTicket();
        for (const actor of [w.emp, eng]) expect((await rejects(correct(id, actor, { serialNumber: "OS-5006", reason }))).status).toBe(403);
        expect((await ticketDoc(id)).productDetails.serialNumber).toBe("OS-5005");
    });

    it("needs a 10-300 character reason (422)", async () => {
        const id = await closedTicket();
        for (const bad of [undefined, "", "too short", "x".repeat(301)]) {
            const err = await rejects(correct(id, w.admin, { serialNumber: "OS-5006", reason: bad }));
            expect([err.status, err.code]).toEqual([422, "REASON_REQUIRED"]);
        }
    });

    it("refuses every other field, and an empty or unchanged request", async () => {
        const id = await closedTicket();
        const err = await rejects(correct(id, w.admin, { serialNumber: "OS-5006", reason, customerDetails: { name: "X" }, status: "open" }));
        expect([err.status, err.code]).toEqual([422, "FIELD_NOT_ALLOWED"]);
        expect(err.message).toContain("customerDetails");
        expect((await rejects(correct(id, w.admin, { reason }))).code).toBe("NOTHING_TO_CORRECT");
        expect((await rejects(correct(id, w.admin, { serialNumber: "OS-5005", reason }))).code).toBe("NO_CHANGE");
        expect((await rejects(correct(id, w.admin, { serialNumber: "  OS-5005 ", reason }))).code).toBe("NO_CHANGE");
        expect((await ticketDoc(id)).customerDetails.name).toBe("Rahul");
    });

    it("only works on a closed ticket (409) and never reaches another firm's ticket", async () => {
        const id = await closedTicket();
        await w.db.collection("onSiteRequests").updateOne({ _id: new ObjectId(id) }, { $set: { status: "open" } });
        expect((await rejects(correct(id, w.admin, { serialNumber: "OS-5006", reason }))).code).toBe("NOT_CLOSED");
        await w.db.collection("onSiteRequests").updateOne({ _id: new ObjectId(id) }, { $set: { status: "closed" } });
        const other = await seedFirm("Firm B");
        expect((await rejects(correct(id, other.admin, { serialNumber: "OS-5006", reason }))).status).toBe(404);
    });

    it("the ordinary edit still refuses a closed ticket", async () => {
        const id = await closedTicket();
        const os = await import("@/lib/services/onSiteRequest.service");
        expect((await rejects(os.updateOnSiteRequestDetails(id, w.admin, { customerDetails: { name: "R", phone: PHONE, address: "x" }, productDetails: { name: "AC", problemDescription: "x" } }))).message).toBe("Completed requests cannot be edited.");
    });
});

describe("closed on-site correction and the anchor (mode on)", () => {
    it("the date of a locked serial is not editable here (409 DATE_LOCKED); the anchor correction owns it", async () => {
        const id = await closedTicket("OS-6006", "2026-02-05");
        const err = await rejects(correct(id, w.admin, { purchaseDate: "2026-01-01", reason }));
        expect([err.status, err.code]).toEqual([409, "DATE_LOCKED"]);
        expect(day((await ticketDoc(id)).billingDetails.billingDate)).toBe("2026-02-05");
        expect(day((await anchorDoc(w, "OS-6006")).purchaseDate)).toBe("2026-02-05");
    });

    it("a serial change registers the new serial in the anchor and releases the old one", async () => {
        const id = await closedTicket("OS-6006", "2026-02-05");
        await correct(id, w.admin, { serialNumber: "OS-6007", purchaseDate: "2026-02-04", reason });
        expect(day((await anchorDoc(w, "OS-6007")).purchaseDate)).toBe("2026-02-04");
        expect(await anchorDoc(w, "OS-6006")).toBeNull();
        expect((await ticketDoc(id)).billingDetails.purchaseDateSource).toBe("first_registration");
    });

    it("a new serial that is already anchored takes the anchored date, whatever was typed", async () => {
        await closedTicket("OS-7007", "2026-05-05");
        const id = await closedTicket("OS-6006", "2026-02-05");
        const res = await correct(id, w.admin, { serialNumber: "OS-7007", purchaseDate: "2026-01-01", reason });
        expect(res).toMatchObject({ purchaseDate: "2026-05-05", locked: true, purchaseDateSource: "anchor" });
        expect(day((await ticketDoc(id)).billingDetails.typedPurchaseDate)).toBe("2026-01-01");
    });

    it("a placeholder serial has no anchor, so its date stays editable", async () => {
        const id = await closedTicket("NA", "2026-02-05");
        await correct(id, w.admin, { purchaseDate: "2026-02-01", reason });
        expect(day((await ticketDoc(id)).billingDetails.billingDate)).toBe("2026-02-01");
    });

    it("an invalid or future date is refused", async () => {
        const id = await closedTicket("NA", "2026-02-05");
        expect((await rejects(correct(id, w.admin, { purchaseDate: "2999-01-01", reason }))).status).toBe(400);
    });
});

describe("closed on-site correction in modes off and shadow", () => {
    it.each(["off", "shadow"] as Mode[])("%s: the date is editable (no lock) and stored as typed", async (mode) => {
        await setMode(w, mode);
        const id = await closedTicket("OS-8008", "2026-02-05");
        await correct(id, w.admin, { purchaseDate: "2026-01-20", reason });
        expect(day((await ticketDoc(id)).billingDetails.billingDate)).toBe("2026-01-20");
    });
});

describe("PATCH /api/on-site/requests/[id]/closed-correction", () => {
    async function patch(user: Pick<Actor, "id" | "role" | "firmId"> | null, id: string, body: unknown) {
        const { PATCH } = await import("@/app/api/on-site/requests/[id]/closed-correction/route");
        const headers: Record<string, string> = { "content-type": "application/json" };
        if (user) headers.authorization = `Bearer ${await new SignJWT({ id: user.id, role: user.role, firmId: user.firmId }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode(process.env.JWT_SECRET_KEY!))}`;
        const res = await (PATCH as any)(new NextRequest("http://localhost/x", { method: "PATCH", headers, body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
        return { status: res.status as number, json: await res.json() };
    }

    it("200 for a firm admin, 403 for employee and engineer, 401 anonymous, 422 without a reason", async () => {
        const id = await closedTicket();
        expect((await patch(null, id, { serialNumber: "OS-5006", reason })).status).toBe(401);
        expect((await patch(w.emp, id, { serialNumber: "OS-5006", reason })).status).toBe(403);
        expect((await patch(eng, id, { serialNumber: "OS-5006", reason })).status).toBe(403);
        const bad = await patch(w.admin, id, { serialNumber: "OS-5006" });
        expect([bad.status, bad.json.code]).toEqual([422, "REASON_REQUIRED"]);
        const ok = await patch(w.admin, id, { serialNumber: "OS-5006", reason });
        expect(ok.status).toBe(200);
        expect(ok.json).toMatchObject({ success: true, serialNumber: "OS-5006", purchaseDate: "2026-02-05", changes: [{ field: "serialNumber", from: "OS-5005", to: "OS-5006" }] });
    });
});

describe.each(MODES)("closed on-site correction: dates and letter case (mode %s)", (mode) => {
    beforeEach(async () => setMode(w, mode));

    it.each([["rolls over", "2026-02-30"], ["malformed", "05/02/2026"], ["garbage", "garbage"], ["future", "2999-01-01"], ["before 2000", "1999-12-31"]])("a %s purchase date is 400 PURCHASE_DATE_INVALID and nothing is stored", async (_n, bad) => {
        const id = await closedTicket("NA", "2026-02-05");
        const err = await rejects(correct(id, w.admin, { purchaseDate: bad, reason }));
        expect([err.status, err.code]).toEqual([400, "PURCHASE_DATE_INVALID"]);
        const t = await ticketDoc(id);
        expect(day(t.billingDetails.billingDate)).toBe("2026-02-05");
        expect(t.logs.some((l: any) => l.metadata?.closedCorrection)).toBe(false);
    });

    it("a rolled-over date is also refused together with a real serial change", async () => {
        const id = await closedTicket("OS-9009", "2026-02-05");
        const err = await rejects(correct(id, w.admin, { serialNumber: "OS-9010", purchaseDate: "2026-02-30", reason }));
        expect([err.status, err.code]).toEqual([400, "PURCHASE_DATE_INVALID"]);
        expect((await ticketDoc(id)).productDetails.serialNumber).toBe("OS-9009");
    });

    it("a case-only serial fix is allowed, stored as typed and logged", async () => {
        const id = await closedTicket("abc-1234", "2026-02-05");
        const res = await correct(id, w.admin, { serialNumber: "ABC-1234", reason });
        expect(res.serialNumber).toBe("ABC-1234");
        expect(res.changes).toEqual([{ field: "serialNumber", from: "abc-1234", to: "ABC-1234" }]);
        const t = await ticketDoc(id);
        expect(t.productDetails.serialNumber).toBe("ABC-1234");
        expect(day(t.billingDetails.billingDate)).toBe("2026-02-05");
        const log = t.logs[t.logs.length - 1];
        expect(log.metadata.changes).toEqual(res.changes);
        expect(log.notes).toContain("abc-1234 -> ABC-1234");
    });

    it("the same case-only fix again is NO_CHANGE", async () => {
        const id = await closedTicket("abc-1234", "2026-02-05");
        await correct(id, w.admin, { serialNumber: "ABC-1234", reason });
        expect((await rejects(correct(id, w.admin, { serialNumber: "ABC-1234", reason }))).code).toBe("NO_CHANGE");
    });
});

describe("a case-only fix and the anchor", () => {
    it("shadow: the display serial changes and the ticket's date stays", async () => {
        await setMode(w, "shadow");
        const id = await closedTicket("abc-2222x", "2026-02-05");
        await correct(id, w.admin, { serialNumber: "ABC-2222X", reason });
        expect((await ticketDoc(id)).productDetails.serialNumber).toBe("ABC-2222X");
    });

    it("on: the anchor stays the same (same key and date), the display serial is updated, a date with it is still locked", async () => {
        await setMode(w, "on");
        const id = await closedTicket("abc-3333x", "2026-02-05");
        const before = await anchorDoc(w, "abc-3333x");
        const res = await correct(id, w.admin, { serialNumber: "ABC-3333X", reason });
        expect(res).toMatchObject({ serialNumber: "ABC-3333X", purchaseDate: "2026-02-05", locked: true });
        const after = await anchorDoc(w, "ABC-3333X");
        expect(String(after._id)).toBe(String(before._id));
        expect(day(after.purchaseDate)).toBe("2026-02-05");
        expect((await ticketDoc(id)).productDetails.serialNumber).toBe("ABC-3333X");
        const err = await rejects(correct(id, w.admin, { serialNumber: "abc-3333x", purchaseDate: "2026-01-01", reason }));
        expect(err.code).toBe("DATE_LOCKED");
        expect((await ticketDoc(id)).productDetails.serialNumber).toBe("ABC-3333X");
    });

    it("on: a rolled-over date on an unanchored (placeholder) serial is 400", async () => {
        await setMode(w, "on");
        const id = await closedTicket("NA", "2026-02-05");
        expect((await rejects(correct(id, w.admin, { purchaseDate: "2026-02-30", reason }))).code).toBe("PURCHASE_DATE_INVALID");
    });
});
