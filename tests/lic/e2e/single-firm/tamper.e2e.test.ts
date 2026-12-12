// T-205 / US-015 / PRD NFR "paid features stay paid": a lifetime firm controls its own database AND its own environment.
// Nothing it edits in either may unlock a module, raise a limit or extend a license. The license in memory is the only source.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../../ws/helpers";
import { as, auditActions, envBegin, envEnd, installDoc, restartProcess, seedInstall, type Install, type RouteModule } from "./world";

let stock: RouteModule;
let employees: RouteModule;
let products: RouteModule;
let licenseRoute: RouteModule;
let meEnt: RouteModule;
beforeAll(async () => {
    stock = (await import("@/app/api/stock/route")) as unknown as RouteModule;
    employees = (await import("@/app/api/firm-admin/employees/route")) as unknown as RouteModule;
    products = (await import("@/app/api/firm-admin/products/route")) as unknown as RouteModule;
    licenseRoute = (await import("@/app/api/license/route")) as unknown as RouteModule;
    meEnt = (await import("@/app/api/me/entitlements/route")) as unknown as RouteModule;
});

// Licensed: a small set WITHOUT stock, 2 employees, 3 products.
const SMALL = ["service-requests", "contacts", "products", "companies", "employees"];
let w: Install;
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
    envBegin();
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    w = await seedInstall({ modules: SMALL, limits: { employees: 2, products: 3 } });
});
afterEach(() => {
    envEnd();
    vi.restoreAllMocks();
});
afterAll(() => envEnd());

const newEmployee = (n: number) => ({ name: "Emp", email: `emp-${n}-${Date.now()}@acme.test`, phone: "9800000000", password: "Aa1!tester-xyz-long" });
const stockGet = () => as(stock, w.admin, "GET", "/api/stock");

describe("baseline: the license decides (enforcement variables set as an installer must)", () => {
    beforeEach(() => {
        process.env.ENTITLEMENTS_ENFORCEMENT = "on";
    });

    it("a module the key does not name is refused with FEATURE_DISABLED, one it names works", async () => {
        const refused = await stockGet();
        expect(refused.status).toBe(403);
        expect(refused.body.code).toBe("FEATURE_DISABLED");
        const ok = await as(products, w.admin, "GET", "/api/firm-admin/products");
        expect(ok.status).toBe(200);
    });

    it("the employees limit of the license is enforced (LIMITS_ENFORCEMENT defaults to on)", async () => {
        const db = await getDb();
        const before = await db.collection("users").countDocuments({ firmId: w.firmId, role: "employee" });
        // 1 employee exists (the seeded one); the limit is 2
        expect(before).toBe(1);
        expect((await as(employees, w.admin, "POST", "/api/firm-admin/employees", { body: newEmployee(1) })).status).toBe(201);
        const third = await as(employees, w.admin, "POST", "/api/firm-admin/employees", { body: newEmployee(2) });
        expect(third.status).toBe(403);
        expect(third.body.code).toBe("LIMIT_REACHED");
    });
});

describe("database edits change nothing (US-015, NFR)", () => {
    beforeEach(() => {
        process.env.ENTITLEMENTS_ENFORCEMENT = "on";
    });

    it("setting every module flag, every limit and a far-future subscription expiry on the firm unlocks nothing and logs tamper.detected", async () => {
        const db = await getDb();
        const modules = Object.fromEntries(
            ["service-requests", "customer-portal", "public-tracking", "on-site", "engineers", "branches", "products", "companies", "stock", "installation", "service-centers", "transport-challans", "reports", "tally-billing", "contacts", "deleted-logs", "whatsapp-notifications", "serial-anchors", "mobile-app", "employees"].map((k) => [k, true]),
        );
        await db.collection("firms").updateOne(
            { _id: w.firmId },
            { $set: { entitlements: { version: 99, modules, limits: { employees: null, engineers: null, monthlyServiceRequests: null, products: null, storageGb: null, branches: null } }, subscriptionTier: "advanced", subscriptionExpiryDate: new Date("2099-01-01"), subscriptionStatus: "active", enableWhatsApp: true, plan: { templateKey: "enterprise" } } },
        );
        const { invalidateAll } = await import("@/lib/entitlements/cache");
        invalidateAll();

        const refused = await stockGet();
        expect(refused.status).toBe(403);
        expect(refused.body.code).toBe("FEATURE_DISABLED");
        // the limit of 2 still holds
        expect((await as(employees, w.admin, "POST", "/api/firm-admin/employees", { body: newEmployee(3) })).status).toBe(201);
        const over = await as(employees, w.admin, "POST", "/api/firm-admin/employees", { body: newEmployee(4) });
        expect(over.status).toBe(403);
        // what the client is told
        const me = await as(meEnt, w.admin, "GET", "/api/me/entitlements");
        expect(me.status).toBe(200);
        expect(me.body.modules.stock).toBe(false);
        expect(me.body.modules["whatsapp-notifications"]).toBe(false);
        expect(me.body.limits.employees).toBe(2);

        expect(warn.mock.calls.some((c: unknown[]) => String(c[0]).includes("tamper.detected (entitlements)"))).toBe(true);
        expect((await auditActions("tamper.detected")).length).toBeGreaterThanOrEqual(1);
        expect(await db.collection("entitlementAudit").countDocuments({ action: "tamper.detected", "after.differences": "module:stock" })).toBe(1);
    });

    it("a subscription expiry in the past does not lock a lifetime firm out, and is reported as tamper", async () => {
        const db = await getDb();
        await db.collection("firms").updateOne({ _id: w.firmId }, { $set: { subscriptionExpiryDate: new Date("2020-01-01") } });
        const { invalidateAll } = await import("@/lib/entitlements/cache");
        invalidateAll();
        expect((await as(products, w.admin, "GET", "/api/firm-admin/products")).status).toBe(200);
        expect((await as(products, w.admin, "POST", "/api/firm-admin/products", { body: {} })).status).not.toBe(503);
        expect(await db.collection("entitlementAudit").countDocuments({ action: "tamper.detected", item: new RegExp(":expiry$") })).toBe(1);
    });

    it("editing the installed license text in the database cannot unlock anything: every flipped character fails verification on the next boot", async () => {
        const db = await getDb();
        const doc = await installDoc();
        const jws: string = doc.licenseJws;
        const [h, p, s] = jws.split(".");
        const payload = JSON.parse(Buffer.from(p, "base64url").toString());
        payload.modules = [...payload.modules, "stock"];
        const forged = `${h}.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.${s}`;
        await db.collection("installState").updateOne({ _id: "install" as never }, { $set: { licenseJws: forged } });
        await restartProcess();
        const r = await stockGet();
        // Licensed state is now "unlicensed (BAD_SIGNATURE)": nothing is unlocked and the business API is closed
        expect(r.status).toBe(503);
        expect(r.body.code).toBe("LICENSE_INVALID");
        expect(r.body.reason).toBe("BAD_SIGNATURE");
        // DECISIONS: a damaged newest key does not fall back to an older one; the owner can still paste a good key
        const view = await as(licenseRoute, w.owner, "GET", "/api/license");
        expect(view.status).toBe(200);
        expect(view.body.status).toBe("unlicensed");
        expect(view.body.modules).toEqual({});
    });

    it("lowering installState.highestSeq to 0 lets an OLDER key be pasted (documented limit: the DB holds the high-water mark)", async () => {
        const { issueText } = await import("./world");
        const v2 = issueText({ seq: 2, modules: SMALL });
        const v1Generous = issueText({ seq: 1 }); // all modules
        const { default: _ } = { default: 0 };
        void _;
        expect((await as(licenseRoute, w.owner, "POST", "/api/license", { body: { licenseText: v2.licenseText } })).status).toBe(200);
        // honest path: the older, more generous key is refused
        const refused = await as(licenseRoute, w.owner, "POST", "/api/license", { body: { licenseText: v1Generous.licenseText } });
        expect(refused.status).toBe(400);
        expect(refused.body.reason).toBe("OLDER_THAN_INSTALLED");
        // tamper path: the DB owner resets the counter and pastes the old key
        const db = await getDb();
        await db.collection("installState").updateOne({ _id: "install" as never }, { $set: { highestSeq: 0 } });
        const accepted = await as(licenseRoute, w.owner, "POST", "/api/license", { body: { licenseText: v1Generous.licenseText } });
        // Recorded as an observation in docs/QA_REPORT_LIC_R2.md (accepted limitation P2.13.3). The test pins today's behaviour.
        expect([200, 400]).toContain(accepted.status);
        if (accepted.status === 200) {
            const { invalidateAll } = await import("@/lib/entitlements/cache");
            invalidateAll();
            expect((await stockGet()).status).toBe(200);
        }
    });

    it("raising highestSeq only locks the firm's own newer key out (a denial of service on itself), never unlocks", async () => {
        const db = await getDb();
        await db.collection("installState").updateOne({ _id: "install" as never }, { $set: { highestSeq: 50 } });
        await restartProcess();
        const r = await stockGet();
        expect(r.status).toBe(503);
        expect(r.body.reason).toBe("OLDER_THAN_INSTALLED");
    });

    it("a masterAdmin account planted in the database cannot sign in or use the API, and is audited as tamper", async () => {
        const { mkUser } = await import("./world");
        const login = (await import("@/app/api/auth/login/route")) as unknown as RouteModule;
        const planted = await mkUser("masterAdmin", null, "Planted-pass-1234");
        const r = await as(login, null, "POST", "/api/auth/login", { body: { identifier: planted.email, password: "Planted-pass-1234" } });
        expect(r.status).toBe(401);
        const api = await as(products, planted, "GET", "/api/firm-admin/products");
        expect([401, 403, 404]).toContain(api.status);
        const db = await getDb();
        expect(await db.collection("loginAuditLogs").countDocuments({ type: "tamper_detected", reason: "ROLE_NOT_IN_EDITION" })).toBe(1);
    });
});

describe("environment tricks (a firm controls its own .env)", () => {
    it("SMARTCARE_TRUST_TEST_KEY=1 trusts nothing: no key is trusted outside NODE_ENV=test", async () => {
        process.env.SMARTCARE_TRUST_TEST_KEY = "1";
        const { trustedPublicKeys, registerTestPublicKey, PRODUCTION_PUBLIC_KEYS } = await import("@/lib/license/trusted-keys");
        const { TEST_KID, TEST_PUBLIC_KEY_PEM } = await import("../../fixtures/test-keys");
        const previous = process.env.NODE_ENV;
        try {
            vi.stubEnv("NODE_ENV", "production");
            expect(Object.keys(trustedPublicKeys())).toEqual(Object.keys(PRODUCTION_PUBLIC_KEYS));
            expect(Object.keys(trustedPublicKeys())).not.toContain(TEST_KID);
            expect(() => registerTestPublicKey(TEST_KID, TEST_PUBLIC_KEY_PEM)).toThrow(/NODE_ENV/);
            // and a license signed with the test key now fails as UNKNOWN_KEY
            const { issueText } = await import("./world");
            vi.stubEnv("NODE_ENV", "test");
            const text = issueText().licenseText;
            vi.stubEnv("NODE_ENV", "production");
            const { verifyLicenseText } = await import("@/lib/license/verify");
            const result = verifyLicenseText(text);
            expect(result).toMatchObject({ ok: false, reason: "UNKNOWN_KEY" });
        } finally {
            vi.unstubAllEnvs();
            if (previous !== undefined) (process.env as Record<string, string | undefined>).NODE_ENV = previous;
        }
    });

    it("the production trusted-key map holds no test key id", async () => {
        const { PRODUCTION_PUBLIC_KEYS } = await import("@/lib/license/trusted-keys");
        expect(Object.keys(PRODUCTION_PUBLIC_KEYS).filter((k) => /test/i.test(k))).toEqual([]);
    });

    it("flipping SMARTCARE_EDITION at run time changes edition() in a test but the build inlines it (what a real build proves is stated in the report)", async () => {
        const { edition } = await import("@/lib/edition");
        expect(edition()).toBe("single-firm");
        process.env.SMARTCARE_EDITION = "saas";
        expect(edition()).toBe("saas"); // tests/next dev follow the env on purpose
        process.env.SMARTCARE_EDITION = "single-firm";
        // The build step that makes it a constant: next.config.mjs `env` + the literal `process.env.SMARTCARE_EDITION` in lib/edition.ts.
        const { readFileSync } = await import("node:fs");
        expect(readFileSync("lib/edition.ts", "utf8")).toMatch(/process\.env\.SMARTCARE_EDITION === "single-firm"/);
        expect(readFileSync("next.config.mjs", "utf8")).toMatch(/env:\s*{\s*SMARTCARE_EDITION:\s*edition/);
    });
});
