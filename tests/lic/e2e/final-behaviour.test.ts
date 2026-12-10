// T-150 final round: behaviour added by the code review. Two independent switches (ENTITLEMENTS_ENFORCEMENT = modules,
// LIMITS_ENFORCEMENT = limits + lifecycle), the kill switch, fail-open, 503 TEMPORARILY_BUSY, the `enforcement`,
// `masterOverride` and `usage` fields of /api/me/entitlements, delete-account exempt, and the neutral cross-tenant refusal.
import { ObjectId } from "mongodb";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { call, daysFromNow, mkUser, seedWorld, signToken, type RouteModule, type World } from "./harness";

const failure = vi.hoisted(() => ({ next: 0 }));
vi.mock("@/lib/entitlements/resolver", async (importOriginal) => {
    const original = await importOriginal<typeof import("@/lib/entitlements/resolver")>();
    return {
        ...original,
        getEntitlements: (...args: Parameters<typeof original.getEntitlements>) => {
            if (failure.next > 0) {
                failure.next -= 1;
                return Promise.reject(new Error("simulated infrastructure failure"));
            }
            return original.getEntitlements(...args);
        },
    };
});

let meRoute: RouteModule;
let employees: RouteModule;
let products: RouteModule;
let engineers: RouteModule;
let branches: RouteModule;
let preService: RouteModule;
let deleteAccount: RouteModule;
beforeAll(async () => {
    meRoute = (await import("@/app/api/me/entitlements/route")) as unknown as RouteModule;
    employees = (await import("@/app/api/firm-admin/employees/route")) as unknown as RouteModule;
    products = (await import("@/app/api/firm-admin/products/route")) as unknown as RouteModule;
    engineers = (await import("@/app/api/firm-admin/engineers/route")) as unknown as RouteModule;
    branches = (await import("@/app/api/on-site/branches/route")) as unknown as RouteModule;
    preService = (await import("@/app/api/customer/pre-service-requests/route")) as unknown as RouteModule;
    deleteAccount = (await import("@/app/api/profile/delete-account/route")) as unknown as RouteModule;
});

const setMode = (modules?: string, limits?: string) => {
    for (const [key, value] of [["ENTITLEMENTS_ENFORCEMENT", modules], ["LIMITS_ENFORCEMENT", limits]] as const) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
};
afterEach(() => { setMode(); failure.next = 0; vi.restoreAllMocks(); });

let w: World;
const expired = (days: number) => ({ subscriptionTier: "advanced", subscriptionExpiryDate: daysFromNow(-days) });
const newEmployee = () => ({ name: "Emp", email: `e-${new ObjectId()}@lic.test`, phone: "9800000000", password: "Aa1!tester-xyz" });
const productsGet = (token: string) => call(products, "GET", "/api/firm-admin/products", { token });

describe("two switches", () => {
    it("defaults: modules shadow, limits on (what /api/me/entitlements reports)", async () => {
        setMode();
        w = await seedWorld();
        const r = await call(meRoute, "GET", "/api/me/entitlements", { token: w.admin.token });
        expect(r.status).toBe(200);
        expect(r.body.enforcement).toEqual({ modules: "shadow", limits: "on" });
        expect(r.body.masterOverride).toBe(false);
    });

    it.each([["on", "on"], ["off", "shadow"], ["shadow", "off"]])("reports modules=%s limits=%s", async (modules, limits) => {
        setMode(modules, limits);
        w = await seedWorld();
        const r = await call(meRoute, "GET", "/api/me/entitlements", { token: w.employee.token });
        expect(r.body.enforcement).toEqual({ modules, limits });
    });

    it("masterOverride is true only for a master-admin session signed in as a firm user", async () => {
        setMode("on", "on");
        w = await seedWorld();
        const token = await signToken({ id: String(w.admin.id), role: "firmAdmin", name: "x", firmId: String(w.firmId), masterOverride: true });
        const r = await call(meRoute, "GET", "/api/me/entitlements", { token });
        expect(r.body.masterOverride).toBe(true);
        expect((await call(meRoute, "GET", "/api/me/entitlements", { token: w.admin.token })).body.masterOverride).toBe(false);
    });

    it("usage.monthlyServiceRequests {used, limit, period} is readable by every firm role", async () => {
        setMode("on", "on");
        w = await seedWorld({ subscriptionTier: "basic" });
        for (const who of [w.admin, w.employee, w.engineer]) {
            const r = await call(meRoute, "GET", "/api/me/entitlements", { token: who.token });
            expect(r.status).toBe(200);
            const usage = r.body.usage?.monthlyServiceRequests;
            expect(usage, who.role).toBeDefined();
            expect(usage.limit).toBe(100);
            expect(typeof usage.used).toBe("number");
            expect(usage.period).toMatch(/^\d{4}-\d{2}$/);
        }
    });

    it("lifecycle follows LIMITS_ENFORCEMENT, not the module switch: blocked firm refused with modules=shadow", async () => {
        setMode("shadow", "on");
        w = await seedWorld(expired(40));
        const r = await productsGet(w.admin.token);
        expect(r.status).toBe(403);
        expect(r.body.code).toBe("ACCESS_BLOCKED");
    });

    it("module gating follows ENTITLEMENTS_ENFORCEMENT, not the limits switch: module off refused with limits=off", async () => {
        setMode("on", "off");
        w = await seedWorld({ entitlements: undefined });
        await w.db.collection("firms").updateOne({ _id: w.firmId }, { $set: { plan: { templateKey: "legacy-advanced" }, entitlements: { modules: { products: false, stock: false, "firm-stock": false }, limits: {}, lifecycle: { graceDays: 5, readOnlyDays: 30 }, overrides: { modules: ["products"], limits: [], lifecycle: false }, version: 1, updatedAt: new Date() } } });
        const { invalidateAll } = await import("@/lib/entitlements/cache");
        invalidateAll();
        const r = await productsGet(w.admin.token);
        expect(r.status).toBe(403);
        expect(r.body.code).toBe("FEATURE_DISABLED");
    });

    it("kill switch (both off): an expired and blocked firm is served as before R1", async () => {
        setMode("off", "off");
        w = await seedWorld(expired(400));
        const r = await productsGet(w.admin.token);
        expect(r.status).toBe(200);
    });

    it("limits=shadow: a read-only firm can still write, nothing is refused", async () => {
        setMode("on", "shadow");
        w = await seedWorld({ ...expired(10), subscriptionTier: "advanced" });
        const r = await call(employees, "POST", "/api/firm-admin/employees", { token: w.admin.token, body: newEmployee() });
        expect(r.status).not.toBe(403);
    });

    it("delete-account is exempt: a blocked firm's user still reaches the handler (400 for a missing password, not ACCESS_BLOCKED)", async () => {
        setMode("on", "on");
        w = await seedWorld(expired(40));
        const r = await call(deleteAccount, "POST", "/api/profile/delete-account", { token: w.employee.token, body: {} });
        expect(r.status).toBe(400);
        expect(r.body.code).toBeUndefined();
    });
});

describe("fail-open and 503", () => {
    it("an infrastructure error in the entitlement lookup never becomes a 500 or a refusal: the request is served and logged", async () => {
        setMode("on", "on");
        w = await seedWorld();
        const log = vi.spyOn(console, "error").mockImplementation(() => {});
        const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
        const info = vi.spyOn(console, "log").mockImplementation(() => {});
        failure.next = 50;
        const r = await productsGet(w.admin.token);
        failure.next = 0;
        expect(r.status).toBe(200);
        const lines = [...log.mock.calls, ...warn.mock.calls, ...info.mock.calls].map((c) => c.join(" ")).join("\n");
        expect(lines).toContain("[entitlements] error");
    });

    // Every counted create takes the `<firm>:<resource>` lock; if it cannot be had within 2 s the answer must be a retryable 503.
    let companyId: ObjectId = new ObjectId();
    const lockCases: Array<[string, string, string, () => RouteModule, () => unknown]> = [
        ["employees", "/api/firm-admin/employees", "employees", () => employees, newEmployee],
        ["products", "/api/firm-admin/products", "products", () => products, () => ({ name: `P${new ObjectId()}`, modelNo: `M${new ObjectId()}`, category: "AC", companyId: String(companyId), warranty: 12 })],
        ["engineers", "/api/firm-admin/engineers", "engineers", () => engineers, () => ({ name: "Eng", email: `g-${new ObjectId()}@lic.test`, phone: `97${Math.floor(10_000_000 + Math.random() * 89_999_999)}`, password: "Aa1!tester-xyz" })],
        ["branches", "/api/on-site/branches", "branches", () => branches, () => ({ name: `Branch ${new ObjectId()}`, pincode: "110001", servicePincodes: ["110001"], manager: { name: "Mgr", phone: `97${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`, password: "secret12" } })],
    ];
    // BUG-008 (open): employees, products, engineers and branches answer 500 instead of 503 because their catch blocks only
    // know entitlement errors, not the HttpError that carries TEMPORARILY_BUSY. `it.fails` documents it; remove `.fails` once fixed.
    for (const lockCase of lockCases) it(`BUG-008 ${lockCase[0]}: a lock timeout with limits=on is a retryable 503 TEMPORARILY_BUSY, never a 500; limits=shadow goes ahead`, async () => {
        const [, url, resource, route, mk] = lockCase;
        setMode("on", "on");
        w = await seedWorld({ subscriptionTier: "advanced" });
        await w.db.collection("firms").updateOne({ _id: w.firmId }, { $set: { plan: { templateKey: "legacy-advanced" }, entitlements: { modules: {}, limits: { [resource]: 50 }, lifecycle: { graceDays: 5, readOnlyDays: 30 }, overrides: { modules: [], limits: [resource], lifecycle: false }, version: 1, updatedAt: new Date() } } });
        const { invalidateAll } = await import("@/lib/entitlements/cache");
        invalidateAll();
        companyId = new ObjectId();
        await w.db.collection("companies").insertOne({ _id: companyId, firmId: w.firmId, name: "Co", createdAt: new Date() });
        await w.db.collection("limitLocks").insertOne({ _id: `${w.firmId}:${resource}` as never, owner: "qa", expireAt: new Date(Date.now() + 60_000) });
        const busy = await call(route(), "POST", url, { token: w.admin.token, body: mk() });
        expect({ status: busy.status, code: busy.body?.code, retryable: busy.body?.retryable }).toEqual({ status: 503, code: "TEMPORARILY_BUSY", retryable: true });
        expect(String(busy.body.error)).not.toMatch(/limit|plan|upgrade/i);
        setMode("on", "shadow");
        const through = await call(route(), "POST", url, { token: w.admin.token, body: mk() });
        expect(through.status).toBeLessThan(500);
    }, 15_000);
});

describe("neutral cross-tenant write refusal (customer / service center)", () => {
    const body = (firmId: ObjectId) => ({ firmId: String(firmId), servicedProducts: [{ productName: "Fan", serialNumber: "S1", issue: "noise" }] });
    const states: Array<[string, Record<string, unknown>]> = [
        ["blocked", expired(40)],
        ["read-only", expired(10)],
    ];

    it.each(states)("%s firm: 403 with a plain message and no code, identical to a module-off firm", async (_name, firm) => {
        setMode("on", "on");
        w = await seedWorld(firm);
        const customer = await mkUser(w.db, "customer", null);
        const r = await call(preService, "POST", "/api/customer/pre-service-requests", { token: customer.token, body: body(w.firmId) });
        expect(r.status).toBe(403);
        expect(typeof r.body.error).toBe("string");
        expect(r.body.code).toBeUndefined();
        expect(Object.keys(r.body)).toEqual(["error"]);
        expect(r.body.error).not.toMatch(/blocked|read-only|read only|expired|plan|subscription|module|not included/i);

        const w2 = await seedWorld({ entitlements: undefined });
        await w2.db.collection("firms").updateOne({ _id: w2.firmId }, { $set: { plan: { templateKey: "legacy-advanced" }, entitlements: { modules: { "customer-portal": false }, limits: {}, lifecycle: { graceDays: 5, readOnlyDays: 30 }, overrides: { modules: ["customer-portal"], limits: [], lifecycle: false }, version: 1, updatedAt: new Date() } } });
        const { invalidateAll } = await import("@/lib/entitlements/cache");
        invalidateAll();
        const c2 = await mkUser(w2.db, "customer", null);
        const off = await call(preService, "POST", "/api/customer/pre-service-requests", { token: c2.token, body: body(w2.firmId) });
        expect(off.status).toBe(403);
        expect(off.body).toEqual(r.body);
    });

    it("the message is plain text the old store app shows as is (reads `error`, ignores a missing `code`, no 'inactive' text that would sign the user out)", async () => {
        setMode("on", "on");
        w = await seedWorld(expired(40));
        const customer = await mkUser(w.db, "customer", null);
        const r = await call(preService, "POST", "/api/customer/pre-service-requests", { token: customer.token, body: body(w.firmId) });
        expect(r.body.error).toBe("This firm is not accepting this request right now.");
        expect(r.body.error).not.toMatch(/inactive|expired|unauthori[sz]ed/i);
    });

    it("modules=shadow, limits=on: lifecycle still refuses; modules=on, limits=off: read-only firm is served", async () => {
        setMode("shadow", "on");
        w = await seedWorld(expired(10));
        const customer = await mkUser(w.db, "customer", null);
        expect((await call(preService, "POST", "/api/customer/pre-service-requests", { token: customer.token, body: body(w.firmId) })).status).toBe(403);
        setMode("on", "off");
        expect((await call(preService, "POST", "/api/customer/pre-service-requests", { token: customer.token, body: body(w.firmId) })).status).not.toBe(403);
    });
});

beforeEach(() => { failure.next = 0; });
