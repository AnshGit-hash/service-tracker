// T-150 / US-008 and US-009: the lifecycle state table over real HTTP handlers. active -> grace (5 d) -> readOnly (30 d) -> blocked.
// Sign-in, reads, writes, the read-only-safe calls, the master override, public tracking by customers, and "no user is ever changed".
// Run for both module-gating modes: the lifecycle must be enforced the same way (Manager decision after the code review:
// LIMITS_ENFORCEMENT, default on, governs lifecycle and limits; ENTITLEMENTS_ENFORCEMENT only module gating).
import { NextRequest, NextResponse } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi, beforeAll } from "vitest";
import { withAuth } from "@/lib/handlers/api-handler";
import { invalidateAll } from "@/lib/entitlements/cache";
import { call, daysFromNow, mkUser, seedWorld, signToken, TEST_PASSWORD, type RouteModule, type World } from "./harness";

let loginRoute: RouteModule;
let meRoute: RouteModule;
let accessRoute: RouteModule;
let publicRoute: RouteModule;
const stub = () => NextResponse.json({ ok: true });

const STATES = [
    { state: "active", expiryDays: 10 },
    { state: "grace", expiryDays: -2 },
    { state: "readOnly", expiryDays: -10 },
    { state: "blocked", expiryDays: -40 },
] as const;

async function guard(path: string, method: string, token: string, roles = ["firmAdmin", "employee"], perm?: string) {
    const g = withAuth(stub as never, roles as never, perm);
    const r = await (g as any)(new NextRequest(`http://localhost${path}`, { method, headers: { cookie: `token=${token}` } }), { params: Promise.resolve({}) });
    return { status: r.status as number, body: await r.json().catch(() => ({})) };
}
const usersSnapshot = async (w: World) => JSON.stringify((await w.db.collection("users").find({}, { projection: { password: 0, lastLogin: 0, lastLoginAt: 0, updatedAt: 0 } }).sort({ _id: 1 }).toArray()));
beforeAll(async () => {
    loginRoute = (await import("@/app/api/auth/login/route")) as unknown as RouteModule;
    meRoute = (await import("@/app/api/me/entitlements/route")) as unknown as RouteModule;
    accessRoute = (await import("@/app/api/master-admin/firms/[id]/access/route")) as unknown as RouteModule;
    publicRoute = (await import("@/app/api/public/service-requests/[rma]/route")) as unknown as RouteModule;
});

for (const gating of ["on", "shadow"] as const) {
    describe(`US-008 lifecycle table (module gating ${gating}, limits/lifecycle enforcement on)`, () => {
        let w: World;
        beforeEach(async () => {
            process.env.ENTITLEMENTS_ENFORCEMENT = gating;
            process.env.LIMITS_ENFORCEMENT = "on";
            w = await seedWorld();
        });
        afterEach(() => { delete process.env.ENTITLEMENTS_ENFORCEMENT; delete process.env.LIMITS_ENFORCEMENT; });

        it.each(STATES)("$state: sign-in, reads, writes, safe calls, override, entitlements endpoint, no user change", async ({ state, expiryDays }) => {
            await w.db.collection("firms").updateOne({ _id: w.firmId }, { $set: { subscriptionExpiryDate: daysFromNow(expiryDays), subscriptionStatus: "active" } });
            invalidateAll();
            const before = await usersSnapshot(w);
            const firmBefore = await w.db.collection("firms").findOne({ _id: w.firmId });

            // sign-in (web cookie client and the old mobile client: no X-SC-Client header)
            for (const who of [w.admin, w.employee]) {
                const login = await call(loginRoute, "POST", "/api/auth/login", { body: { identifier: who.email, password: TEST_PASSWORD } });
                if (state === "blocked") {
                    expect(login.status, `${who.role} login`).toBe(403);
                    expect(login.body.code).toBe("ACCESS_BLOCKED");
                    expect(login.body.token).toBeUndefined();
                } else {
                    expect(login.status, JSON.stringify(login.body)).toBe(200);
                    const inGraceOrRo = state === "grace" || state === "readOnly";
                    expect(login.body.user.isGracePeriod).toBe(inGraceOrRo);
                    if (inGraceOrRo) expect(login.body.user.gracePeriodEndDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
                    else expect(login.body.user.gracePeriodEndDate).toBeNull();
                    expect(login.body.entitlements.access.state).toBe(state);
                }
            }

            const read = await guard("/api/notifications", "GET", w.admin.token, ["firmAdmin"]);
            const write = await guard("/api/firm-admin/contacts", "POST", w.admin.token, ["firmAdmin"]);
            const safeWrite = await guard("/api/profile/update", "PUT", w.admin.token, ["firmAdmin"]);
            const exportCall = await guard("/api/firm-admin/exports/rmas", "POST", w.admin.token, ["firmAdmin"]);
            const empWrite = await guard("/api/employee/service-requests", "POST", w.employee.token, ["employee"]);
            const me = await call(meRoute, "GET", "/api/me/entitlements", { token: w.admin.token });

            if (state === "active" || state === "grace") {
                for (const r of [read, write, safeWrite, exportCall, empWrite]) expect(r.status).toBe(200);
            } else if (state === "readOnly") {
                expect(read.status).toBe(200);
                expect(safeWrite.status).toBe(200);
                expect(exportCall.status).toBe(200);
                for (const r of [write, empWrite]) {
                    expect(r.status).toBe(403);
                    expect(r.body).toMatchObject({ code: "ACCESS_READ_ONLY", error: "Your organization's access is read-only. You can view and export records. Please contact your administrator." });
                    expect(r.body.readOnlyEndsOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
                }
            } else {
                for (const r of [read, write, safeWrite, exportCall, empWrite]) {
                    expect(r.status).toBe(403);
                    expect(r.body).toMatchObject({ code: "ACCESS_BLOCKED", error: "Your organization's access has ended. Please contact support." });
                }
            }
            expect(me.status, "/api/me/entitlements is never refused for lifecycle reasons").toBe(200);
            expect(me.body.access.state).toBe(state);

            // The Founder's impersonation session skips the lifecycle (as the old login did).
            const override = await signToken({ id: String(w.admin.id), role: "firmAdmin", masterOverride: true });
            expect((await guard("/api/firm-admin/contacts", "POST", override, ["firmAdmin"])).status).toBe(200);

            // Nothing was written to any user, and the firm's stored status/expiry is as seeded.
            expect(await usersSnapshot(w)).toBe(before);
            const firmAfter = await w.db.collection("firms").findOne({ _id: w.firmId });
            expect(firmAfter!.subscriptionStatus).toBe(firmBefore!.subscriptionStatus);
            expect(new Date(firmAfter!.subscriptionExpiryDate).getTime()).toBe(new Date(firmBefore!.subscriptionExpiryDate).getTime());
        });

        it("renewal through PUT /access returns a blocked firm to active; users untouched, audit entry written", async () => {
            await w.db.collection("firms").updateOne({ _id: w.firmId }, { $set: { subscriptionExpiryDate: daysFromNow(-60) } });
            invalidateAll();
            expect((await guard("/api/notifications", "GET", w.admin.token, ["firmAdmin"])).body.code).toBe("ACCESS_BLOCKED");
            const before = await usersSnapshot(w);
            const future = daysFromNow(90).toISOString().slice(0, 10);
            const renewed = await call(accessRoute, "PUT", "/x", { token: w.master.token, params: { id: String(w.firmId) }, body: { expiryDate: future, note: "paid" } });
            expect(renewed.status, JSON.stringify(renewed.body)).toBe(200);
            expect(renewed.body.access.state).toBe("active");
            expect((await guard("/api/firm-admin/contacts", "POST", w.admin.token, ["firmAdmin"])).status).toBe(200);
            expect(await usersSnapshot(w)).toBe(before);
            expect(await w.db.collection("entitlementAudit").countDocuments({ firmId: w.firmId, action: "expiry.set" })).toBe(1);
            // null = no expiry
            const none = await call(accessRoute, "PUT", "/x", { token: w.master.token, params: { id: String(w.firmId) }, body: { expiryDate: null } });
            expect(none.status).toBe(200);
            expect(none.body.access.state).toBe("active");
        });

        it("day boundaries: active through the whole expiry day, grace through D+5, read-only through D+35, blocked on D+36 (IST)", async () => {
            const { lifecycle } = await import("@/lib/entitlements/lifecycle");
            const cfg = { graceDays: 5, readOnlyDays: 30 };
            const expiry = new Date("2026-12-10T10:00:00Z"); // 15:30 IST on 10 Dec
            const at = (iso: string) => lifecycle(expiry, cfg, new Date(iso)).state;
            expect(at("2026-12-10T18:29:59Z")).toBe("active");   // 23:59:59 IST on D
            expect(at("2026-12-10T18:30:00Z")).toBe("grace");    // 00:00 IST on D+1
            expect(at("2026-12-15T18:29:59Z")).toBe("grace");    // end of D+5
            expect(at("2026-12-15T18:30:00Z")).toBe("readOnly");
            expect(at("2027-01-14T18:29:59Z")).toBe("readOnly"); // end of D+35
            expect(at("2027-01-14T18:30:00Z")).toBe("blocked");
        });

        it("customers can still track a read-only firm's RMA; a blocked firm answers like an unknown code", async () => {
            await w.db.collection("serviceRequests").insertOne({ firmId: w.firmId, rmaCode: "2026-ABCD12", status: "received", createdAt: new Date(), updatedAt: new Date(), servicedProducts: [{ productName: "AC", items: [{ serialNumber: "SN12345678", status: "received" }] }] });
            const track = () => call(publicRoute, "GET", "/api/public/service-requests/2026-ABCD12", { params: { rma: "2026-ABCD12" } });
            for (const { state, expiryDays } of STATES) {
                await w.db.collection("firms").updateOne({ _id: w.firmId }, { $set: { subscriptionExpiryDate: daysFromNow(expiryDays) } });
                invalidateAll();
                const r = await track();
                if (state === "blocked") {
                    expect(r.status).toBe(404);
                    expect(r.body).toEqual({ error: "Service request not found." });
                } else {
                    expect(r.status, state).toBe(200);
                    expect(r.body.rmaCode).toBe("2026-ABCD12");
                }
            }
        });

        it("a firm's users that were deactivated on purpose stay deactivated and active ones stay active through every state", async () => {
            const off = await mkUser(w.db, "employee", w.firmId, { status: "inactive" });
            const before = await usersSnapshot(w);
            for (const { expiryDays } of STATES) {
                await w.db.collection("firms").updateOne({ _id: w.firmId }, { $set: { subscriptionExpiryDate: daysFromNow(expiryDays) } });
                invalidateAll();
                await call(loginRoute, "POST", "/api/auth/login", { body: { identifier: w.admin.email, password: TEST_PASSWORD } });
                await guard("/api/notifications", "GET", w.admin.token, ["firmAdmin"]);
            }
            expect(await usersSnapshot(w)).toBe(before);
            expect((await w.db.collection("users").findOne({ _id: off.id }))!.status).toBe("inactive");
        });
    });
}

describe("old subscription adapter never touches users", () => {
    it("PUT /api/master-admin/firms/[id]/subscription with a past date does not deactivate anyone", async () => {
        process.env.ENTITLEMENTS_ENFORCEMENT = "on";
        const w = await seedWorld();
        const sub = (await import("@/app/api/master-admin/firms/[id]/subscription/route")) as unknown as RouteModule;
        const before = await usersSnapshot(w);
        const r = await call(sub, "PUT", "/x", { token: w.master.token, params: { id: String(w.firmId) }, body: { subscriptionExpiryDate: daysFromNow(-90).toISOString() } });
        expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
        expect(await usersSnapshot(w)).toBe(before);
        vi.restoreAllMocks();
    });
});
