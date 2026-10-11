// The HTTP contract of the new routes (auth, roles, error codes) and the intake responses.
import { SignJWT } from "jose";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";
import { type Actor, anchorDoc, createRma, day, replaceSameDay, resetAll, seedFirm, type World } from "./helpers";

let w: World;
beforeEach(async () => {
    await resetAll();
    w = await seedFirm();
});

async function token(user: Pick<Actor, "id" | "role" | "firmId">) {
    return new SignJWT({ id: user.id, role: user.role, firmId: user.firmId }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode(process.env.JWT_SECRET_KEY!));
}
async function call(handler: any, url: string, user: Pick<Actor, "id" | "role" | "firmId"> | null, body?: unknown) {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (user) headers.authorization = `Bearer ${await token(user)}`;
    const req = new NextRequest(`http://localhost${url}`, { method: body === undefined ? "GET" : "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const res = await handler(req, { params: Promise.resolve({}) });
    return { status: res.status as number, json: await res.json() };
}

describe("GET /api/serial-anchors", () => {
    it("returns the view to any firm role and nothing to anonymous or other roles", async () => {
        const { GET } = await import("@/app/api/serial-anchors/route");
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        await replaceSameDay(w, rma.id, "A1001", "B2002");
        const emp = await call(GET, "/api/serial-anchors?serial=B2002", w.emp);
        expect(emp.status).toBe(200);
        expect(emp.json.anchor).toMatchObject({ serial: "B2002", state: "anchored", kind: "replacement", purchaseDate: "2026-02-05", locked: true, lockedReason: "inherited", chain: ["A1001", "B2002"], correctOn: "A1001", canCorrect: false, mode: "on" });
        const admin = await call(GET, "/api/serial-anchors?serial=A1001&jobKind=rma&jobId=" + rma.id, w.admin);
        expect(admin.json.anchor).toMatchObject({ canCorrect: true, canEditOnThisJob: false, locked: true });
        expect((await call(GET, "/api/serial-anchors?serial=A1001", null)).status).toBe(401);
        expect((await call(GET, "/api/serial-anchors", w.emp)).json.code).toBe("SERIAL_REQUIRED");
        expect((await call(GET, "/api/serial-anchors?serial=NOPE-1", w.emp)).json.anchor.state).toBe("none");
    });

    it("never crosses firms", async () => {
        const { GET } = await import("@/app/api/serial-anchors/route");
        const other = await seedFirm("Firm B");
        await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        expect((await call(GET, "/api/serial-anchors?serial=A1001", other.emp)).json.anchor.state).toBe("none");
    });
});

describe("POST /api/firm-admin/serial-anchors/correct", () => {
    const body = { serial: "A1001", purchaseDate: "2026-02-01", reason: "Customer invoice INV-884 dated 1 Feb 2026" };

    it("lets a firm admin correct, with the view and the affected serials back", async () => {
        const { POST } = await import("@/app/api/firm-admin/serial-anchors/correct/route");
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        await replaceSameDay(w, rma.id, "A1001", "B2002");
        const ok = await call(POST, "/api/firm-admin/serial-anchors/correct", w.admin, { ...body, expectedVersion: 1 });
        expect(ok.status).toBe(200);
        expect(ok.json).toMatchObject({ success: true, anchor: { purchaseDate: "2026-02-01", version: 2 }, correction: { previousDate: "2026-02-05", newDate: "2026-02-01", affectedSerials: ["A1001", "B2002"] } });
        expect(day((await anchorDoc(w, "B2002")).effectivePurchaseDate)).toBe("2026-02-01");
    });

    it("refuses employees, anonymous callers and bad input with the documented codes", async () => {
        const { POST } = await import("@/app/api/firm-admin/serial-anchors/correct/route");
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        await replaceSameDay(w, rma.id, "A1001", "B2002");
        const url = "/api/firm-admin/serial-anchors/correct";
        expect((await call(POST, url, w.emp, body)).status).toBe(403);
        expect((await call(POST, url, null, body)).status).toBe(401);
        expect((await call(POST, url, w.admin, { ...body, reason: "short" })).json).toMatchObject({ code: "REASON_REQUIRED" });
        expect((await call(POST, url, w.admin, { ...body, purchaseDate: "2999-01-01" })).json.code).toBe("DATE_INVALID");
        const replacement = await call(POST, url, w.admin, { ...body, serial: "B2002" });
        expect(replacement.status).toBe(422);
        expect(replacement.json).toMatchObject({ code: "CORRECT_ROOT_SERIAL", rootSerial: "A1001" });
        expect((await call(POST, url, w.admin, { ...body, expectedVersion: 9 })).status).toBe(409);
        expect((await call(POST, url, w.admin, { ...body, serial: "NOPE-1" })).status).toBe(404);
        expect((await call(POST, url, w.admin, { purchaseDate: "2026-02-01" })).status).toBe(400);
        expect((await call(POST, url, w.admin, { ...body, expectedVersion: "x" })).status).toBe(400);
    });

    it("a firm admin of another firm cannot touch this firm's serial", async () => {
        const { POST } = await import("@/app/api/firm-admin/serial-anchors/correct/route");
        const other = await seedFirm("Firm B");
        await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        expect((await call(POST, "/api/firm-admin/serial-anchors/correct", other.admin, body)).status).toBe(404);
        expect(day((await anchorDoc(w, "A1001")).purchaseDate)).toBe("2026-02-05");
    });
});

describe("intake endpoints expose the anchored date", () => {
    it("POST /api/employee/service-requests: 201 with items, 400 with a code for a missing date", async () => {
        const { POST } = await import("@/app/api/employee/service-requests/route");
        const { rmaBody } = await import("./helpers");
        await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        const ok = await call(POST, "/api/employee/service-requests", w.emp, rmaBody(w, [{ serial: "A1001", date: "2026-09-09" }]));
        expect(ok.status).toBe(201);
        expect(ok.json.items[0]).toMatchObject({ serialNumber: "A1001", purchaseDateSource: "anchor", anchored: true, typedPurchaseDate: "2026-09-09T00:00:00.000Z" });
        expect(day(ok.json.items[0].purchaseDate)).toBe("2026-02-05");
        const bad = await call(POST, "/api/employee/service-requests", w.emp, rmaBody(w, [{ serial: "BRAND-NEW", date: "" }]));
        expect(bad.status).toBe(400);
        expect(bad.json).toMatchObject({ code: "PURCHASE_DATE_REQUIRED", serial: "BRAND-NEW" });
    });

    it("PUT /api/employee/service-requests/[id] returns the items; on-site routes return the date and a code", async () => {
        const { PUT } = await import("@/app/api/employee/service-requests/[id]/route");
        const { POST: onSitePost } = await import("@/app/api/on-site/requests/route");
        const { rmaBody } = await import("./helpers");
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        const headers = { "content-type": "application/json", authorization: `Bearer ${await token(w.emp)}` };
        const res = await PUT(new NextRequest("http://localhost/x", { method: "PUT", headers, body: JSON.stringify(rmaBody(w, [{ serial: "A1001", date: "2026-02-05" }])) }), { params: Promise.resolve({ id: rma.id }) });
        const json = await res.json();
        expect(res.status).toBe(200);
        expect(json.items[0]).toMatchObject({ serialNumber: "A1001", purchaseDateSource: "first_registration" });

        const ticketBody = { customerDetails: { name: "R", phone: "9876543210", address: "x" }, productDetails: { name: "AC", serialNumber: "OS-9009", problemDescription: "x" }, notifyCustomer: false };
        const missing = await call(onSitePost, "/api/on-site/requests", w.emp, ticketBody);
        expect(missing.status).toBe(400);
        expect(missing.json.code).toBe("PURCHASE_DATE_REQUIRED");
        const made = await call(onSitePost, "/api/on-site/requests", w.emp, { ...ticketBody, billingDetails: { billingDate: "2026-02-05" } });
        expect(made.json).toMatchObject({ success: true, purchaseDate: "2026-02-05", purchaseDateSource: "first_registration" });
    });

    it("GET /api/on-site/serial-history and replacement-lineage carry the anchor", async () => {
        const { GET: hist } = await import("@/app/api/on-site/serial-history/route");
        const { GET: lineage } = await import("@/app/api/firm-admin/service-requests/replacement-lineage/route");
        const rma = await createRma(w, [{ serial: "A1001", date: "2026-02-05" }]);
        await replaceSameDay(w, rma.id, "A1001", "B2002");
        const h = await call(hist, "/api/on-site/serial-history?serial=B2002", w.emp);
        expect(h.json.history.anchor).toMatchObject({ purchaseDate: "2026-02-05", kind: "replacement" });
        expect(day(h.json.history.carryOver.originalPurchaseDate)).toBe("2026-02-05");
        const l = await call(lineage, "/api/firm-admin/service-requests/replacement-lineage?serialNumber=B2002", w.emp);
        expect(l.json.anchor).toMatchObject({ purchaseDate: "2026-02-05", chain: ["A1001", "B2002"] });
    });
});
