// Go-live fix: service-center users the OLD build switched off (5 days after expiry) can be switched back on by the master
// admin, one by one, and only by the master admin (docs/API.md L2, DECISIONS D5: nothing happens by itself).
// Real route handlers, real JWTs, the local test MongoDB (see harness.ts).
import { ObjectId } from "mongodb";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { invalidateAll } from "@/lib/entitlements/cache";
import { matchRoute } from "@/lib/modules/routes";
import { call, mkUser, seedWorld, TEST_PASSWORD, DAY, type Person, type RouteModule, type World } from "./harness";

const R = async (p: string) => (await import(/* @vite-ignore */ p)) as unknown as RouteModule;
let usersRoute: RouteModule;
let loginRoute: RouteModule;
let accessRoute: RouteModule;
let adminStatusRoute: RouteModule;
let scRequestsRoute: RouteModule;
beforeAll(async () => {
    usersRoute = await R("@/app/api/master-admin/service-centers/[id]/users/route");
    loginRoute = await R("@/app/api/auth/login/route");
    accessRoute = await R("@/app/api/master-admin/firms/[id]/access/route");
    adminStatusRoute = await R("@/app/api/master-admin/admins/[id]/status/route");
    scRequestsRoute = await R("@/app/api/service-center/requests/route");
});

let w: World;
let scId: ObjectId;
let scAdmin: Person; // role service-center, switched off by the old rule
let scSecond: Person; // switched off by the old rule, on purpose or not: the master admin decides
let scActive: Person;
const M = () => w.master.token;
const sc = () => ({ id: String(scId) });
const status = async (p: Person) => (await w.db.collection("users").findOne({ _id: p.id }))!.status;
const login = (p: Person) => call(loginRoute, "POST", "/api/auth/login", { body: { identifier: p.email, password: TEST_PASSWORD } });
const auditCount = () => w.db.collection("entitlementAudit").countDocuments({});

/** What the old build left behind: an expired service centre, `subscriptionStatus: "inactive"`, and every user inactive. */
beforeEach(async () => {
    process.env.ENTITLEMENTS_ENFORCEMENT = "on";
    process.env.LIMITS_ENFORCEMENT = "on";
    w = await seedWorld();
    scId = new ObjectId();
    await w.db.collection("firms").insertOne({
        _id: scId, name: "QA Service Centre", type: "service-center", subscriptionTier: "basic", subscriptionStatus: "inactive",
        subscriptionExpiryDate: new Date(Date.now() - 90 * DAY), enableWhatsApp: false,
    });
    scAdmin = await mkUser(w.db, "service-center", scId, { status: "inactive" });
    scSecond = await mkUser(w.db, "service-center", scId, { status: "inactive" });
    scActive = await mkUser(w.db, "service-center", scId);
    invalidateAll();
});

describe("the gap: no existing way switches a service-center user back on", () => {
    it("the renewal route refuses a service center, and the admin-status route only knows firm admins", async () => {
        const renew = await call(accessRoute, "PUT", "/x", { token: M(), params: sc(), body: { expiryDate: null, reactivateUserIds: [String(scAdmin.id)] } });
        expect(renew.status).toBe(404);
        const toggle = await call(adminStatusRoute, "PUT", "/x", { token: M(), params: { id: String(scAdmin.id) }, body: { status: "active" } });
        expect(toggle.status).toBe(500);
        expect(await status(scAdmin)).toBe("inactive");
    });
});

describe("master admin switches chosen service-center users back on", () => {
    it("the real story: two switched off, one chosen, that one signs in and works, the other stays off, audited", async () => {
        const firmBefore = await w.db.collection("firms").findOne({ _id: scId });
        expect((await login(scAdmin)).status).toBe(403);
        expect((await login(scSecond)).status).toBe(403);

        const list = await call(usersRoute, "GET", "/x", { token: M(), params: sc() });
        expect(list.status).toBe(200);
        expect(list.body.users.map((u: { id: string }) => u.id).sort()).toEqual([String(scAdmin.id), String(scSecond.id)].sort());
        expect(JSON.stringify(list.body)).not.toMatch(/password/i);

        const put = await call(usersRoute, "PUT", "/x", { token: M(), params: sc(), body: { reactivateUserIds: [String(scAdmin.id)], note: "Asked by phone" } });
        expect(put.status, JSON.stringify(put.body)).toBe(200);
        expect(put.body).toEqual({ reactivated: 1 });

        // the chosen user signs in and works, even though the firm still says subscriptionStatus "inactive"
        const signedIn = await login(scAdmin);
        expect(signedIn.status, JSON.stringify(signedIn.body)).toBe(200);
        const work = await call(scRequestsRoute, "GET", "/api/service-center/requests", { token: signedIn.body.token ?? scAdmin.token });
        expect(work.status, JSON.stringify(work.body)).toBe(200);

        // the other one stays off: not by login, not in the database, not in the list any more
        expect(await status(scSecond)).toBe("inactive");
        expect((await login(scSecond)).status).toBe(403);
        expect((await call(usersRoute, "GET", "/x", { token: M(), params: sc() })).body.users.map((u: { id: string }) => u.id)).toEqual([String(scSecond.id)]);

        // nothing else about the service centre changed: no plan, limit, expiry or status
        expect(await w.db.collection("firms").findOne({ _id: scId })).toEqual(firmBefore);
        expect(await w.db.collection("users").countDocuments({ firmId: w.firmId, status: "active" })).toBe(4);

        const entries = await w.db.collection("entitlementAudit").find({}).toArray();
        expect(entries).toHaveLength(1);
        expect(entries[0]).toMatchObject({
            action: "users.reactivate", item: "users", note: "Asked by phone", source: "web", firmId: scId,
            actor: { id: String(w.master.id), role: "masterAdmin" },
            before: { status: "inactive", userIds: [String(scAdmin.id)] }, after: { status: "active", reactivated: 1 },
        });
    });

    it("only users of this service center can be named; one stranger refuses the whole request", async () => {
        const otherSc = new ObjectId();
        await w.db.collection("firms").insertOne({ _id: otherSc, name: "Other Centre", type: "service-center", subscriptionStatus: "inactive" });
        const otherUser = await mkUser(w.db, "service-center", otherSc, { status: "inactive" });
        const distributorUser = await mkUser(w.db, "employee", w.firmId, { status: "inactive" });
        const noFirm = await mkUser(w.db, "customer", null, { status: "inactive" });
        for (const stranger of [otherUser, distributorUser, noFirm]) {
            const res = await call(usersRoute, "PUT", "/x", { token: M(), params: sc(), body: { reactivateUserIds: [String(scAdmin.id), String(stranger.id)] } });
            expect(res.status, stranger.role).toBe(400);
            expect(res.body.code).toBe("VALIDATION");
            expect(await status(stranger)).toBe("inactive");
            expect(await status(scAdmin)).toBe("inactive"); // the valid id in the same request was not applied either
        }
        expect(await auditCount()).toBe(0);
        // an id that does not exist at all
        expect((await call(usersRoute, "PUT", "/x", { token: M(), params: sc(), body: { reactivateUserIds: [String(new ObjectId())] } })).status).toBe(400);
    });

    it("a user who is not 'inactive' is left as it is (rejected stays rejected, active stays active)", async () => {
        const rejected = await mkUser(w.db, "service-center", scId, { status: "rejected" });
        const res = await call(usersRoute, "PUT", "/x", { token: M(), params: sc(), body: { reactivateUserIds: [String(rejected.id), String(scActive.id)] } });
        expect(res.status).toBe(200);
        expect(res.body.reactivated).toBe(0);
        expect(await status(rejected)).toBe("rejected");
        expect(await status(scActive)).toBe("active");
    });

    it("naming people who are already on changes nothing and writes no audit entry (a double click)", async () => {
        const body = { reactivateUserIds: [String(scAdmin.id)] };
        expect((await call(usersRoute, "PUT", "/x", { token: M(), params: sc(), body })).body).toEqual({ reactivated: 1 });
        expect(await auditCount()).toBe(1);
        const again = await call(usersRoute, "PUT", "/x", { token: M(), params: sc(), body });
        expect(again.body).toEqual({ reactivated: 0 });
        expect(await auditCount()).toBe(1);
    });

    it("validates the body: nothing ticked, bad ids, unknown fields, and plan/expiry fields are refused", async () => {
        for (const body of [{}, { reactivateUserIds: [] }, { reactivateUserIds: ["nope"] }, { reactivateUserIds: [String(scAdmin.id)], expiryDate: "2030-01-01" }, { reactivateUserIds: [String(scAdmin.id)], all: true }]) {
            const res = await call(usersRoute, "PUT", "/x", { token: M(), params: sc(), body });
            expect(res.status, JSON.stringify(body)).toBe(400);
        }
        expect(await status(scAdmin)).toBe("inactive");
        expect(await auditCount()).toBe(0);
    });

    it("answers 404 for an unknown id, a distributor id, or a malformed id", async () => {
        for (const id of [String(new ObjectId()), String(w.firmId), "not-an-id"]) {
            expect((await call(usersRoute, "GET", "/x", { token: M(), params: { id } })).status, id).toBe(404);
            expect((await call(usersRoute, "PUT", "/x", { token: M(), params: { id }, body: { reactivateUserIds: [String(scAdmin.id)] } })).status, id).toBe(404);
        }
        expect(await status(scAdmin)).toBe("inactive");
    });
});

describe("nobody but the master admin", () => {
    it("firm admin, employee and service-center users are refused; so is a request without a token", async () => {
        const body = { reactivateUserIds: [String(scAdmin.id)] };
        for (const who of [w.admin, w.employee, scActive, w.otherFirm.admin]) {
            expect((await call(usersRoute, "GET", "/x", { token: who.token, params: sc() })).status, `GET ${who.role}`).toBe(403);
            expect((await call(usersRoute, "PUT", "/x", { token: who.token, params: sc(), body })).status, `PUT ${who.role}`).toBe(403);
        }
        expect((await call(usersRoute, "GET", "/x", { params: sc() })).status).toBe(401);
        expect((await call(usersRoute, "PUT", "/x", { params: sc(), body })).status).toBe(401);
        expect(await status(scAdmin)).toBe("inactive");
        expect(await auditCount()).toBe(0);
    });

    it("SaaS only: the single-firm edition has no such route", () => {
        expect(matchRoute("/api/master-admin/service-centers/sample/users", "PUT")?.editions).toEqual(["saas"]);
        expect(matchRoute("/api/master-admin/service-centers/sample/users", "GET")?.editions).toEqual(["saas"]);
    });
});

describe("the distributor renewal is unchanged", () => {
    it("still reactivates only the listed users, and a service center is still not renewable there", async () => {
        const gone = w.employee.id;
        await w.db.collection("users").updateOne({ _id: gone }, { $set: { status: "inactive" } });
        await w.db.collection("firms").updateOne({ _id: w.firmId }, { $set: { legacyExpiryDeactivation: { detectedAt: new Date(), userIds: [gone] } } });
        expect((await call(accessRoute, "PUT", "/x", { token: M(), params: { id: String(w.firmId) }, body: { expiryDate: null, reactivateUserIds: [String(scAdmin.id)] } })).status).toBe(400);
        const ok = await call(accessRoute, "PUT", "/x", { token: M(), params: { id: String(w.firmId) }, body: { expiryDate: null, reactivateUserIds: [String(gone)] } });
        expect(ok.status).toBe(200);
        expect(ok.body.reactivated).toBe(1);
        expect(await status(scAdmin)).toBe("inactive");
        // and the new route does not accept a distributor's own listed user
        expect((await call(usersRoute, "PUT", "/x", { token: M(), params: sc(), body: { reactivateUserIds: [String(gone)] } })).status).toBe(400);
    });
});
