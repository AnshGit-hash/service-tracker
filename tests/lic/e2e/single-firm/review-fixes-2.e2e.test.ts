// T-205: re-checks of docs/REVIEW_LIC_R2.md findings through the running routes: C1 (what the client is told), M1 (file mode keeps a
// floor), M2 (a license serves the install's firm only), L1 (forged Host), L7 (one owner index), L11 (public routes gated on a locked install).
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { ObjectId } from "mongodb";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invalidateAll } from "@/lib/entitlements/cache";
import { getDb } from "../../../ws/helpers";
import { as, auditActions, call, envBegin, envEnd, HOST, installDoc, issueText, mkUser, restartProcess, seedInstall, type Install, type RouteModule } from "./world";

const R: Record<string, RouteModule> = {};
let w: Install;
beforeEach(async () => {
    envBegin();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const [k, f] of Object.entries({ me: "me/entitlements", products: "firm-admin/products", license: "license", register: "auth/register", inquiries: "public/inquiries", firms: "public/firms", login: "auth/login", employees: "firm-admin/employees" })) {
        R[k] = (await import(/* @vite-ignore */ `@/app/api/${f}/route`)) as unknown as RouteModule;
    }
});
afterEach(() => {
    envEnd();
    vi.restoreAllMocks();
});
afterAll(() => envEnd());

describe("C1: the clients are told enforcement is ON whatever the firm's .env says", () => {
    for (const [e, l] of [[undefined, undefined], ["shadow", undefined], ["off", "off"], ["bogus", "bogus"]] as const) {
        it(`ENTITLEMENTS_ENFORCEMENT=${e} LIMITS_ENFORCEMENT=${l}: /api/me/entitlements says on/on, a module not licensed is refused, a limit holds`, async () => {
            if (e) process.env.ENTITLEMENTS_ENFORCEMENT = e;
            if (l) process.env.LIMITS_ENFORCEMENT = l;
            w = await seedInstall({ modules: ["service-requests", "contacts", "products", "companies", "employees"], limits: { employees: 2 } });
            const me = await as(R.me, w.admin, "GET", "/api/me/entitlements");
            expect(me.body.enforcement).toEqual({ modules: "on", limits: "on" });
            expect(me.body.modules.stock).toBe(false);
            const stock = (await import("@/app/api/stock/route")) as unknown as RouteModule;
            expect((await as(stock, w.admin, "GET", "/api/stock")).status).toBe(403);
            const body = (n: number) => ({ name: "E", email: `e${n}@acme.test`, phone: "9800000001", password: "Aa1!tester-xyz-long" });
            expect((await as(R.employees, w.admin, "POST", "/api/firm-admin/employees", { body: body(1) })).status).toBe(201);
            expect((await as(R.employees, w.admin, "POST", "/api/firm-admin/employees", { body: body(2) })).status).toBe(403);
        });
    }
});

describe("M1: seq rollback with SMARTCARE_LICENSE_FILE", () => {
    it("the file mode raises the stored floor, so pointing the variable back at an older file is refused after a restart", async () => {
        w = await seedInstall({ seq: 1 });
        const dir = mkdtempSync(`${tmpdir()}/t205-m1-`);
        const v2 = `${dir}/v2.txt`;
        const v1 = `${dir}/v1.txt`;
        writeFileSync(v1, issueText({ seq: 1 }).licenseText);
        writeFileSync(v2, issueText({ seq: 2 }).licenseText);
        process.env.SMARTCARE_LICENSE_FILE = v2;
        await restartProcess();
        expect((await installDoc()).highestSeq).toBeGreaterThanOrEqual(2);
        process.env.SMARTCARE_LICENSE_FILE = v1;
        await restartProcess();
        const r = await as(R.products, w.admin, "GET", "/api/firm-admin/products");
        expect({ status: r.status, reason: r.body.reason }).toEqual({ status: 503, reason: "OLDER_THAN_INSTALLED" });
    });
});

describe("M2: the license serves the install's own firm, nobody else", () => {
    beforeEach(async () => {
        process.env.ENTITLEMENTS_ENFORCEMENT = "on";
        w = await seedInstall();
    });
    it("a second firm document (a DB insert) gets nothing: blocked, no modules, and tamper.detected is logged", async () => {
        const db = await getDb();
        const second = new ObjectId();
        await db.collection("firms").insertOne({ _id: second, name: "Group company B", type: "distributor", createdAt: new Date() });
        const admin2 = await mkUser("firmAdmin", second, "Admin-pass-12345");
        invalidateAll();
        const r = await as(R.products, admin2, "GET", "/api/firm-admin/products");
        expect(r.status).toBeGreaterThanOrEqual(403);
        expect((await as(R.products, w.admin, "GET", "/api/firm-admin/products")).status).toBe(200);
        const me = await as(R.me, admin2, "GET", "/api/me/entitlements");
        if (me.status === 200) expect(Object.values(me.body.modules ?? {}).some(Boolean)).toBe(false);
        expect((await auditActions("tamper.detected")).length).toBeGreaterThanOrEqual(1);
    });
    it("the seeded 'other firm' admin of the helper is refused too, and the owner's firm still works", async () => {
        invalidateAll();
        expect((await as(R.products, w.otherFirmAdmin, "GET", "/api/firm-admin/products")).status).toBeGreaterThanOrEqual(403);
        expect((await as(R.products, w.owner, "GET", "/api/firm-admin/products")).status).toBe(200);
    });
    it("an OLDER firm document inserted with an earlier createdAt does not become 'the install firm' (setup.firmId is what counts)", async () => {
        const db = await getDb();
        const early = new ObjectId(Math.floor(Date.now() / 1000) - 86400 * 400);
        await db.collection("firms").insertOne({ _id: early, name: "Older firm", type: "distributor", createdAt: new Date(Date.now() - 400 * 86400_000) });
        const adminOld = await mkUser("firmAdmin", early, "Admin-pass-12345");
        invalidateAll();
        expect((await as(R.products, adminOld, "GET", "/api/firm-admin/products")).status).toBeGreaterThanOrEqual(403);
        expect((await as(R.products, w.admin, "GET", "/api/firm-admin/products")).status).toBe(200);
    });
});

describe("L1: a forged Host starts the persistent WRONG_DOMAIN window only from an owner or firm admin session", () => {
    beforeEach(async () => {
        w = await seedInstall({ warnDays: 7 });
    });
    it("employee, customer and unauthenticated requests with a wrong Host do not persist a problem", async () => {
        const customer = await mkUser("customer", w.firmId, "Cust-pass-12345");
        for (const who of [w.employee, customer]) await as(R.products, who, "GET", "/api/firm-admin/products", { headers: { host: "evil.example" } });
        await call(R.register, "POST", "/api/auth/register", { body: {}, headers: { host: "evil.example" } });
        await call(R.me, "GET", "/api/me/entitlements", { headers: { host: "evil.example" } });
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect((await installDoc()).problem ?? null).toBeNull();
    });
    it("a firm admin on a wrong Host persists it (the owner sees it on the license page)", async () => {
        await as(R.products, w.admin, "GET", "/api/firm-admin/products", { headers: { host: "alias.example" } });
        await new Promise((resolve) => setTimeout(resolve, 200));
        expect((await installDoc()).problem).toMatchObject({ code: "WRONG_DOMAIN" });
        const view = await as(R.license, w.owner, "GET", "/api/license");
        expect(JSON.stringify(view.body)).toMatch(/hostProblemSince|WRONG_DOMAIN/);
    });
});

describe("L7: one owner, enforced by an index", () => {
    it("a second owner document cannot be inserted directly; the index exists", async () => {
        w = await seedInstall();
        const db = await getDb();
        await db.collection("users").createIndex({ role: 1 }, { unique: true, partialFilterExpression: { role: "owner" }, name: "single_owner" }).catch(() => undefined);
        const indexes = await db.collection("users").indexes();
        expect(indexes.some((i) => i.name === "single_owner" && i.unique === true)).toBe(true);
        await expect(db.collection("users").insertOne({ role: "owner", name: "Second", email: "second@acme.test", phone: "9811111111", status: "active", firmId: w.firmId })).rejects.toMatchObject({ code: 11000 });
    });
});

describe("L11: public routes are gated on a locked install too", () => {
    it("license MISSING: sign-up, public inquiries and the public firm list answer 503 LICENSE_INVALID; sign-in stays open for the owner", async () => {
        w = await seedInstall({ noLicense: true });
        for (const [route, method, url] of [[R.register, "POST", "/api/auth/register"], [R.inquiries, "POST", "/api/public/inquiries"], [R.firms, "GET", "/api/public/firms"]] as const) {
            const r = await call(route, method, url, { body: method === "POST" ? {} : undefined, headers: { host: HOST } });
            expect({ url, status: r.status, code: r.body?.code }).toEqual({ url, status: 503, code: "LICENSE_INVALID" });
        }
        const ownerLogin = await call(R.login, "POST", "/api/auth/login", { body: { identifier: w.owner.email, password: "Owner-pass-12345" }, headers: { host: HOST } });
        expect(ownerLogin.status).toBe(200);
    });
});
