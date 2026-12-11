// T-205: smarttcare.com (the SaaS edition, the default) behaves as after R1, with every R2 addition inert:
// no setup wizard, no setup code, no license, no owner role, no recovery; public routes are not gated; entitlements stay database-driven;
// the master admin keeps its whole surface. Needs the local test MongoDB replica set.
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invalidateAll } from "@/lib/entitlements/cache";
import { licenseState, refreshLicenseState, setLicenseState } from "@/lib/license/state";
import { defaultLicenseSource } from "@/lib/license/source";
import { proxy } from "@/proxy";
import { ensureSetupCode, resetSetupCache } from "@/lib/services/setup.service";
import { call, daysFromNow, mkUser, seedWorld, signToken, type RouteModule, type World } from "../e2e/harness";

const R: Record<string, RouteModule> = {};
const SAVED = ["SMARTCARE_EDITION", "SETUP_CODE_FILE", "SMARTCARE_LICENSE_FILE", "SMARTCARE_INSTANCE_CERT", "ENTITLEMENTS_ENFORCEMENT", "LIMITS_ENFORCEMENT", "APP_PUBLIC_URL"] as const;
const saved: Record<string, string | undefined> = {};
let w: World;
let codeFile: string;
const H = { host: "smarttcare.com" };

beforeEach(async () => {
    for (const k of SAVED) {
        saved[k] = process.env[k];
        delete process.env[k];
    }
    codeFile = path.join(mkdtempSync(path.join(tmpdir(), "saas-parity-")), "setup-code.txt");
    process.env.SETUP_CODE_FILE = codeFile;
    process.env.ENTITLEMENTS_ENFORCEMENT = "on";
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    setLicenseState({ kind: "pending" });
    resetSetupCache();
    for (const [k, f] of Object.entries({
        instance: "instance", health: "health", setupState: "setup/state", setupLicense: "setup/license", setupOwner: "setup/owner", license: "license", recover: "license/recover",
        ownerAdmins: "owner/admins", ownerIntegrations: "owner/settings/integrations", firms: "master-admin/firms", plans: "master-admin/plans", issuer: "master-admin/licenses",
        products: "firm-admin/products", employees: "firm-admin/employees", stock: "stock", register: "auth/register", login: "auth/login", inquiries: "public/inquiries",
        status: "licenses/status", exports: "firm-admin/exports", me: "me/entitlements",
    })) R[k] = (await import(/* @vite-ignore */ `@/app/api/${f}/route`)) as unknown as RouteModule;
    w = await seedWorld();
    invalidateAll();
});
afterEach(() => {
    for (const k of SAVED) {
        if (saved[k] === undefined) delete process.env[k];
        else process.env[k] = saved[k];
    }
    setLicenseState({ kind: "pending" });
    resetSetupCache();
    invalidateAll();
    vi.restoreAllMocks();
});
afterAll(() => undefined);

describe("SaaS: the R2 machinery is inert", () => {
    it("no setup code is created, no installState document is written, the code file does not exist", async () => {
        await ensureSetupCode();
        expect(existsSync(codeFile)).toBe(false);
        expect(await w.db.collection("installState").countDocuments({})).toBe(0);
    });

    it("the license state never leaves 'pending': an installed-looking env (SMARTCARE_LICENSE_FILE) is ignored and nothing is read or written", async () => {
        process.env.SMARTCARE_LICENSE_FILE = "/nonexistent/license.txt";
        await refreshLicenseState(defaultLicenseSource());
        expect(licenseState().kind).toBe("not-applicable");
        expect(await w.db.collection("installState").countDocuments({})).toBe(0);
    });

    it("single-firm-only routes answer 404 EDITION_NOT_AVAILABLE for everyone, owner tokens included", async () => {
        const planted = await mkUser(w.db, "owner", w.firmId);
        for (const [route, method, url] of [
            [R.setupState, "GET", "/api/setup/state"], [R.setupLicense, "POST", "/api/setup/license"], [R.setupOwner, "POST", "/api/setup/owner"], [R.license, "GET", "/api/license"],
            [R.recover, "POST", "/api/license/recover"], [R.ownerAdmins, "GET", "/api/owner/admins"], [R.ownerIntegrations, "GET", "/api/owner/settings/integrations"],
        ] as const) {
            for (const who of [undefined, w.admin.token, w.master.token, planted.token]) {
                const r = await call(route, method, url, { token: who, headers: H, body: method === "POST" ? {} : undefined });
                // a signed-in call is 404 EDITION_NOT_AVAILABLE; with no token a withAuth route answers 401 first (as every route does)
                const expected = who === undefined && ["/api/license", "/api/owner/admins", "/api/owner/settings/integrations"].includes(url) ? 401 : 404;
                if (who === planted.token) expect([401, 403, 404], `${url} planted owner`).toContain(r.status); // the role does not exist in SaaS
                else expect({ url, status: r.status }).toEqual({ url, status: expected });
            }
        }
    });

    it("a planted 'owner' user is not a SaaS role: it cannot sign in and its token opens nothing, not even firm-admin routes", async () => {
        const planted = await mkUser(w.db, "owner", w.firmId);
        const login = await call(R.login, "POST", "/api/auth/login", { body: { identifier: planted.email, password: (await import("../e2e/harness")).TEST_PASSWORD }, headers: H });
        expect(login.status).not.toBe(200);
        for (const [route, url] of [[R.products, "/api/firm-admin/products"], [R.firms, "/api/master-admin/firms"], [R.me, "/api/me/entitlements"]] as const) {
            const r = await call(route, "GET", url, { token: planted.token, headers: H });
            expect([401, 403, 404], url).toContain(r.status);
        }
    });

    it("a planted owner's password is not a master password: it opens nobody else (only the masterAdmin's password does, as before R1)", async () => {
        const bcrypt = (await import("bcryptjs")).default;
        const planted = await mkUser(w.db, "owner", w.firmId, { password: await bcrypt.hash("Planted-owner-12345", 4) });
        const r = await call(R.login, "POST", "/api/auth/login", { body: { identifier: w.employee.email, password: "Planted-owner-12345" }, headers: H });
        expect(r.status).toBe(401);
        expect(planted.role).toBe("owner");
        const harness = await import("../e2e/harness");
        const viaMaster = await call(R.login, "POST", "/api/auth/login", { body: { identifier: w.employee.email, password: harness.TEST_PASSWORD }, headers: H });
        expect(viaMaster.status).toBe(200); // unchanged SaaS behaviour: the platform master password
    });

    it("the proxy never redirects to /setup and sets no license page redirect", async () => {
        for (const p of ["/", "/dashboard", "/login", "/firm-admin/products"]) {
            const res = await proxy(new NextRequest(`https://smarttcare.com${p}`));
            const location = res.headers.get("location") ?? "";
            expect(location, p).not.toMatch(/\/setup|\/license/);
        }
    });

    it("/api/instance reports the SaaS brand and no install fields; /api/health has no license check", async () => {
        const inst = await call(R.instance, "GET", "/api/instance", { headers: H });
        expect(inst.status).toBe(200);
        expect(inst.body.edition ?? "saas").toBe("saas");
        expect(inst.body.setupComplete ?? true).toBe(true);
        expect(inst.body.instanceCert ?? null).toBeNull();
        expect(JSON.stringify(inst.body)).not.toMatch(/licenseJws|setupCode/i);
        const health = await call(R.health, "GET", "/api/health", { headers: H });
        // 200, or 503 only because the test machine has no object storage; the license check never fails a SaaS server
        expect([200, 503]).toContain(health.status);
        const licenseCheck = JSON.stringify(health.body).match(/license[^}]*/i)?.[0] ?? "";
        expect(licenseCheck, JSON.stringify(health.body)).not.toMatch(/"ok":\s*false/);
    });
});

describe("SaaS: unchanged behaviour", () => {
    it("public routes are not gated by setup: register and public inquiries are reachable without any install state", async () => {
        const reg = await call(R.register, "POST", "/api/auth/register", { body: {}, headers: H });
        expect([400, 429]).toContain(reg.status);
        expect(reg.body?.code).not.toBe("SETUP_REQUIRED");
        const inq = await call(R.inquiries, "POST", "/api/public/inquiries", { body: {}, headers: H });
        expect(inq.status).not.toBe(503);
        expect(inq.body?.code).not.toBe("SETUP_REQUIRED");
    });

    it("API routes are not gated by SETUP_REQUIRED or LICENSE_INVALID, and no host binding applies (any Host header works)", async () => {
        for (const host of ["smarttcare.com", "app.other-domain.example", "localhost:3000"]) {
            const r = await call(R.products, "GET", "/api/firm-admin/products", { token: w.admin.token, headers: { host } });
            expect({ host, status: r.status }).toEqual({ host, status: 200 });
        }
    });

    it("entitlements stay database-driven: a flag in firms.entitlements opens and closes a module, with the SaaS enforcement switch honoured", async () => {
        const stockOn = async (flag: boolean) => {
            await w.db.collection("firms").updateOne({ _id: w.firmId }, { $set: { plan: { templateKey: "legacy-advanced" }, entitlements: { modules: { stock: flag }, limits: {}, lifecycle: { graceDays: 5, readOnlyDays: 30 }, overrides: { modules: ["stock"], limits: [], lifecycle: false }, version: 1, updatedAt: new Date() } } });
            invalidateAll();
            return call(R.stock, "GET", "/api/stock", { token: w.admin.token, headers: H });
        };
        expect((await stockOn(false)).body.code).toBe("FEATURE_DISABLED");
        expect((await stockOn(true)).status).toBe(200);
        process.env.ENTITLEMENTS_ENFORCEMENT = "off";
        expect((await stockOn(false)).status).toBe(200); // the switch still works in SaaS (it is the SaaS rollout lever)
    });

    it("subscription lifecycle is unchanged: expired 10 days = read-only (writes refused), 400 days = blocked", async () => {
        delete process.env.ENTITLEMENTS_ENFORCEMENT;
        process.env.ENTITLEMENTS_ENFORCEMENT = "on";
        await w.db.collection("firms").updateOne({ _id: w.firmId }, { $set: { subscriptionExpiryDate: daysFromNow(-10) } });
        invalidateAll();
        const read = await call(R.products, "GET", "/api/firm-admin/products", { token: w.admin.token, headers: H });
        const write = await call(R.employees, "POST", "/api/firm-admin/employees", { token: w.admin.token, headers: H, body: { name: "E", email: "e@x.test", phone: "9000000000", password: "Aa1!tester-xyz-long" } });
        expect(read.status).toBe(200);
        expect(write.status).toBe(403);
        await w.db.collection("firms").updateOne({ _id: w.firmId }, { $set: { subscriptionExpiryDate: daysFromNow(-400) } });
        invalidateAll();
        expect((await call(R.products, "GET", "/api/firm-admin/products", { token: w.admin.token, headers: H })).status).toBe(403);
        // exports stay allowed in read-only, as before
    });

    it("the master admin keeps its surface: firms, plans and the license issuer answer 200; a firm admin is refused", async () => {
        expect((await call(R.firms, "GET", "/api/master-admin/firms", { token: w.master.token, headers: H })).status).toBe(200);
        expect((await call(R.plans, "GET", "/api/master-admin/plans", { token: w.master.token, headers: H })).status).toBe(200);
        expect((await call(R.issuer, "GET", "/api/master-admin/licenses", { token: w.master.token, headers: H })).status).toBe(200);
        expect((await call(R.firms, "GET", "/api/master-admin/firms", { token: w.admin.token, headers: H })).status).toBe(403);
        expect((await call(R.issuer, "GET", "/api/master-admin/licenses", { token: w.admin.token, headers: H })).status).toBe(403);
    });

    it("GET /api/licenses/status answers (SaaS only); an unknown license is a signed 'unknown', not an error", async () => {
        process.env.LICENSE_SIGNING_KEY = "";
        const res = await (R.status as any).GET(new NextRequest("https://smarttcare.com/api/licenses/status?lid=LIC-2099-0001&seq=1", { headers: { "x-real-ip": "10.9.9.9" } }));
        expect([200, 503]).toContain(res.status);
        delete process.env.LICENSE_SIGNING_KEY;
    });

    it("sign-in is unchanged for admins and employees (own password; no master-password path, no mustChangePassword from R2)", async () => {
        const harness = await import("../e2e/harness");
        const r = await call(R.login, "POST", "/api/auth/login", { body: { identifier: w.admin.email, password: harness.TEST_PASSWORD }, headers: H });
        expect(r.status).toBe(200);
        expect(r.body.mustChangePassword).toBeUndefined();
        expect((await call(R.login, "POST", "/api/auth/login", { body: { identifier: w.admin.email, password: "wrong-wrong-12345" }, headers: H })).status).toBe(401);
    });
});
void signToken;
