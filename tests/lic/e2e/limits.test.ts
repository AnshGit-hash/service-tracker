// T-150 / US-007: each limit over the real create routes, concurrency, 80/100 alerts, monthly period, storage, usage endpoint,
// Founder alert list. LIMITS_ENFORCEMENT=on (the production default after the code review).
import { ObjectId } from "mongodb";
import { beforeEach, afterEach, describe, expect, it, vi, beforeAll } from "vitest";
import { call, seedWorld, type RouteModule, type World } from "./harness";

let employees: RouteModule;
let engineers: RouteModule;
let products: RouteModule;
let branches: RouteModule;
let rmas: RouteModule;
let entRoute: RouteModule;
let usageRoute: RouteModule;
let alertsRoute: RouteModule;
let alertsReadAll: RouteModule;
let firmsRoute: RouteModule;
beforeAll(async () => {
    employees = (await import("@/app/api/firm-admin/employees/route")) as unknown as RouteModule;
    engineers = (await import("@/app/api/firm-admin/engineers/route")) as unknown as RouteModule;
    products = (await import("@/app/api/firm-admin/products/route")) as unknown as RouteModule;
    branches = (await import("@/app/api/on-site/branches/route")) as unknown as RouteModule;
    rmas = (await import("@/app/api/employee/service-requests/route")) as unknown as RouteModule;
    entRoute = (await import("@/app/api/master-admin/firms/[id]/entitlements/route")) as unknown as RouteModule;
    usageRoute = (await import("@/app/api/me/usage/route")) as unknown as RouteModule;
    alertsRoute = (await import("@/app/api/master-admin/limit-alerts/route")) as unknown as RouteModule;
    alertsReadAll = (await import("@/app/api/master-admin/limit-alerts/read-all/route")) as unknown as RouteModule;
    firmsRoute = (await import("@/app/api/master-admin/firms/route")) as unknown as RouteModule;
});

let w: World;
let n = 0;
const uniq = () => `${Date.now()}${++n}`;
const setLimits = (limits: Record<string, number | null>) => call(entRoute, "PUT", "/x", { token: w.master.token, params: { id: String(w.firmId) }, body: { limits } });
const LIMIT_TEXT = (limit: number, what: string) => `Your organization has reached its limit of ${limit} ${what}. Ask your administrator to contact the provider.`;

const newEmployee = () => ({ name: "Emp", email: `emp-${uniq()}@lic.test`, phone: "9800000000", password: "Aa1!tester-xyz" });
const newEngineer = () => ({ name: "Eng", email: `eng-${uniq()}@lic.test`, phone: `97${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`, password: "Aa1!tester-xyz", address: "Road 1" });

async function seedCatalog() {
    const companyId = new ObjectId();
    await w.db.collection("companies").insertOne({ _id: companyId, firmId: w.firmId, name: "Acme" });
    const productId = new ObjectId();
    await w.db.collection("products").insertOne({ _id: productId, firmId: w.firmId, name: "Seed AC", modelNo: "S1", warranty: 12, companyId });
    const contactId = new ObjectId();
    await w.db.collection("contacts").insertOne({ _id: contactId, firmId: w.firmId, name: "Cust", phone: "9811111111", type: "customer", email: "", address: "x", createdAt: new Date() });
    return { companyId: String(companyId), productId: String(productId), contactId: String(contactId) };
}
const rmaBody = (c: Awaited<ReturnType<typeof seedCatalog>>) => ({
    contactId: c.contactId,
    servicedProducts: [{ productId: c.productId, productName: "Seed AC", modelNo: "S1", companyId: c.companyId, companyName: "Acme", quantity: 1, items: [{ serialNumber: `SN-${uniq()}`, problemDescription: "x", purchaseDate: "2026-11-01", inWarranty: true, serviceCharge: 0 }] }],
    billReferenceNo: "", overallServiceCharge: 0,
});

beforeEach(async () => {
    process.env.ENTITLEMENTS_ENFORCEMENT = "on";
    process.env.LIMITS_ENFORCEMENT = "on";
    w = await seedWorld({ subscriptionTier: "basic" });
});
afterEach(() => { delete process.env.ENTITLEMENTS_ENFORCEMENT; delete process.env.LIMITS_ENFORCEMENT; vi.restoreAllMocks(); });

describe("US-007 employees (Legacy Basic = 2, as today)", () => {
    it("the third employee is refused with LIMIT_REACHED and the documented body; Advanced is unlimited", async () => {
        const first = await call(employees, "POST", "/x", { token: w.admin.token, body: newEmployee() }); // the seeded legacy employee is #1
        expect(first.status, JSON.stringify(first.body)).toBe(201);
        const third = await call(employees, "POST", "/x", { token: w.admin.token, body: newEmployee() });
        expect(third.status).toBe(403);
        expect(third.body).toEqual({ error: LIMIT_TEXT(2, "employees"), code: "LIMIT_REACHED", resource: "employees", limit: 2, usage: 2 });
        expect(await w.db.collection("users").countDocuments({ firmId: w.firmId, role: "employee" })).toBe(2);
        // The same via /api/me/usage
        const usage = await call(usageRoute, "GET", "/api/me/usage", { token: w.admin.token });
        expect(usage.body.usage.find((u: any) => u.resource === "employees")).toMatchObject({ limit: 2, used: 2, percent: 100 });
        // Advanced firm: no employee limit
        await w.db.collection("firms").updateOne({ _id: w.firmId }, { $set: { subscriptionTier: "advanced" } });
        const { invalidateAll } = await import("@/lib/entitlements/cache");
        invalidateAll();
        for (let i = 0; i < 4; i++) expect((await call(employees, "POST", "/x", { token: w.admin.token, body: newEmployee() })).status).toBe(201);
    });

    it("20 parallel creates for 1 free slot give exactly 1 employee; nobody gets a 500", async () => {
        const results = await Promise.all(Array.from({ length: 20 }, () => call(employees, "POST", "/x", { token: w.admin.token, body: newEmployee() })));
        const codes = results.map((r) => r.status);
        expect(codes.filter((c) => c === 201)).toHaveLength(1);
        expect(codes.every((c) => c === 201 || c === 403 || c === 503), codes.join(",")).toBe(true);
        expect(await w.db.collection("users").countDocuments({ firmId: w.firmId, role: "employee" })).toBe(2);
    });

    it("lowering the limit below usage deletes nothing and refuses only new creation; unlimited (null) lifts it", async () => {
        await setLimits({ employees: 5 });
        for (let i = 0; i < 3; i++) expect((await call(employees, "POST", "/x", { token: w.admin.token, body: newEmployee() })).status).toBe(201);
        expect((await setLimits({ employees: 1 })).status).toBe(200);
        expect(await w.db.collection("users").countDocuments({ firmId: w.firmId, role: "employee" })).toBe(4);
        expect((await call(employees, "POST", "/x", { token: w.admin.token, body: newEmployee() })).status).toBe(403);
        expect((await setLimits({ employees: null })).status).toBe(200);
        expect((await call(employees, "POST", "/x", { token: w.admin.token, body: newEmployee() })).status).toBe(201);
    });

    it("limit 0 refuses the very first", async () => {
        await w.db.collection("users").deleteOne({ _id: w.employee.id });
        await setLimits({ employees: 0 });
        const r = await call(employees, "POST", "/x", { token: w.admin.token, body: newEmployee() });
        expect(r.status).toBe(403);
        expect(r.body).toMatchObject({ code: "LIMIT_REACHED", limit: 0, usage: 0 });
    });
});

describe("US-007 engineers, products, branches", () => {
    it("engineers: limit 1", async () => {
        await setLimits({ engineers: 1 });
        expect((await call(engineers, "POST", "/x", { token: w.admin.token, body: newEngineer() })).status).toBe(403); // the seeded engineer already uses the slot
        await setLimits({ engineers: 2 });
        expect([200, 201]).toContain((await call(engineers, "POST", "/x", { token: w.admin.token, body: newEngineer() })).status);
        const r = await call(engineers, "POST", "/x", { token: w.admin.token, body: newEngineer() });
        expect(r.body).toMatchObject({ code: "LIMIT_REACHED", resource: "engineers", limit: 2, usage: 2 });
    });
    it("products: limit counts the firm's products; concurrency 10 for 1 slot gives 1", async () => {
        const c = await seedCatalog();
        await setLimits({ products: 2 });
        const body = () => ({ name: `P${uniq()}`, modelNo: `M${uniq()}`, category: "AC", companyId: c.companyId, warranty: 12 });
        const results = await Promise.all(Array.from({ length: 10 }, () => call(products, "POST", "/x", { token: w.admin.token, body: body() })));
        expect(results.filter((r) => r.status === 201 || r.status === 200)).toHaveLength(1);
        expect(results.filter((r) => r.status === 403 && r.body.code === "LIMIT_REACHED").length).toBeGreaterThanOrEqual(8);
        expect(await w.db.collection("products").countDocuments({ firmId: w.firmId })).toBe(2);
    });
    it("branches: limit 1; the branch and its manager are created together or not at all", async () => {
        const body = (i: string) => ({ name: `Branch ${i}`, pincode: "110001", servicePincodes: ["110001"], manager: { name: "Mgr", phone: `97${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`, password: "secret12" } });
        await setLimits({ branches: 1 });
        const a = await call(branches, "POST", "/x", { token: w.admin.token, body: body("A") });
        expect(a.status, JSON.stringify(a.body)).toBe(201);
        const b = await call(branches, "POST", "/x", { token: w.admin.token, body: body("B") });
        expect(b.status).toBe(403);
        expect(b.body).toMatchObject({ code: "LIMIT_REACHED", resource: "branches" });
        expect(await w.db.collection("onSiteBranches").countDocuments({ firmId: w.firmId })).toBe(1);
        expect(await w.db.collection("users").countDocuments({ firmId: w.firmId, role: "branchManager", branchId: { $ne: null } })).toBe(2); // seeded manager + new one
    });
});

describe("US-007 monthly service requests", () => {
    it("limit 3: the 4th is refused; deleting an RMA does not free a slot; 10 parallel for 1 slot gives 1", async () => {
        const c = await seedCatalog();
        await setLimits({ monthlyServiceRequests: 3 });
        for (let i = 0; i < 2; i++) {
            const ok = await call(rmas, "POST", "/x", { token: w.employee.token, body: rmaBody(c) });
            expect(ok.status, JSON.stringify(ok.body)).toBe(201);
        }
        const race = await Promise.all(Array.from({ length: 10 }, () => call(rmas, "POST", "/x", { token: w.employee.token, body: rmaBody(c) })));
        expect(race.filter((r) => r.status === 201)).toHaveLength(1);
        const refused = race.find((r) => r.status === 403)!;
        expect(refused.body).toMatchObject({ code: "LIMIT_REACHED", resource: "monthlyServiceRequests", limit: 3 });
        expect(await w.db.collection("serviceRequests").countDocuments({ firmId: w.firmId })).toBe(3);
        await w.db.collection("serviceRequests").deleteOne({ firmId: w.firmId });
        expect((await call(rmas, "POST", "/x", { token: w.employee.token, body: rmaBody(c) })).status).toBe(403);
        const usage = await call(usageRoute, "GET", "/x", { token: w.admin.token });
        expect(usage.body.usage.find((u: any) => u.resource === "monthlyServiceRequests")).toMatchObject({ limit: 3, used: 3, percent: 100 });
    });

    it("the counter is keyed by calendar month (IST): the next month starts at 0 with no job", async () => {
        const { reserveMonthlyServiceRequest, currentPeriod } = await import("@/lib/entitlements/limits");
        await setLimits({ monthlyServiceRequests: 1 });
        const firm = String(w.firmId);
        const dec = new Date("2026-12-15T06:00:00Z");
        const r1 = await reserveMonthlyServiceRequest(firm, dec);
        await r1.commit();
        await expect(reserveMonthlyServiceRequest(firm, dec)).rejects.toMatchObject({ code: "LIMIT_REACHED" });
        // 31 Dec 18:29:59 UTC is still 31 Dec 23:59:59 IST; 18:30:00 UTC is 1 Jan IST
        expect(currentPeriod(new Date("2026-12-31T18:29:59Z"))).toBe("2026-12");
        expect(currentPeriod(new Date("2026-12-31T18:30:00Z"))).toBe("2027-01");
        const jan = await reserveMonthlyServiceRequest(firm, new Date("2027-01-01T00:00:00Z"));
        expect(jan.period).toBe("2027-01");
        expect(jan.count).toBe(1);
        await expect(reserveMonthlyServiceRequest(firm, new Date("2027-01-01T00:00:00Z"))).rejects.toMatchObject({ code: "LIMIT_REACHED" });
    });

    it("a failed save gives the slot back (release)", async () => {
        const { reserveMonthlyServiceRequest } = await import("@/lib/entitlements/limits");
        await setLimits({ monthlyServiceRequests: 1 });
        const r = await reserveMonthlyServiceRequest(String(w.firmId));
        await r.release();
        const again = await reserveMonthlyServiceRequest(String(w.firmId));
        expect(again.count).toBe(1);
    });

    it("Legacy Basic = 100 a month and Legacy Advanced = 200 (today's caps), seeded counter respected", async () => {
        const { getEntitlements } = await import("@/lib/entitlements/resolver");
        expect((await getEntitlements(String(w.firmId))).limits).toMatchObject({ monthlyServiceRequests: 100, employees: 2 });
        await w.db.collection("firms").updateOne({ _id: w.firmId }, { $set: { subscriptionTier: "advanced" } });
        const { invalidateAll } = await import("@/lib/entitlements/cache");
        invalidateAll();
        expect((await getEntitlements(String(w.firmId))).limits).toMatchObject({ monthlyServiceRequests: 200, employees: null });
    });
});

describe("US-007 80% and 100% alerts, Founder list", () => {
    it("alerts are written once per firm/resource/period at 80 and at 100; the Founder sees them; read-all clears the unread list", async () => {
        const c = await seedCatalog();
        await setLimits({ monthlyServiceRequests: 5 });
        for (let i = 0; i < 4; i++) expect((await call(rmas, "POST", "/x", { token: w.employee.token, body: rmaBody(c) })).status).toBe(201);
        let alerts = await w.db.collection("usageAlerts").find({ firmId: w.firmId }).toArray();
        expect(alerts.map((a) => a.threshold).sort()).toEqual([80]);
        expect((await call(rmas, "POST", "/x", { token: w.employee.token, body: rmaBody(c) })).status).toBe(201);
        await call(rmas, "POST", "/x", { token: w.employee.token, body: rmaBody(c) }); // refused: must not duplicate
        alerts = await w.db.collection("usageAlerts").find({ firmId: w.firmId }).toArray();
        expect(alerts.map((a) => a.threshold).sort()).toEqual([100, 80]);
        const list = await call(alertsRoute, "GET", "/api/master-admin/limit-alerts?unreadOnly=true", { token: w.master.token });
        expect(list.status).toBe(200);
        expect(list.body.items).toHaveLength(2);
        expect(list.body.items[0]).toMatchObject({ firmId: String(w.firmId), firmName: "QA Firm", resource: "monthlyServiceRequests", read: false });
        // The Founder is told once, in app, at 100%.
        expect(await w.db.collection("notifications").countDocuments({ recipientUserId: w.master.id, title: "Plan limit reached" })).toBe(1);
        // The firm list shows a limit-alert count for the firm.
        const firms = await call(firmsRoute, "GET", "/api/master-admin/firms", { token: w.master.token });
        const row = (Array.isArray(firms.body) ? firms.body : firms.body.firms ?? firms.body.items).find((f: any) => String(f.id ?? f._id) === String(w.firmId));
        expect(row.limitAlerts).toBeGreaterThanOrEqual(1);
        const read = await call(alertsReadAll, "POST", "/x", { token: w.master.token });
        expect(read.status).toBe(200);
        expect(read.body.updated).toBe(2);
        expect((await call(alertsRoute, "GET", "/x?unreadOnly=true", { token: w.master.token })).body.items).toHaveLength(0);
        expect((await call(alertsRoute, "GET", "/x", { token: w.master.token })).body.items).toHaveLength(2);
        expect((await call(alertsRoute, "GET", "/x", { token: w.admin.token })).status).toBe(403); // firm admins cannot read the Founder's list
    });

    it("storage: the limit is checked against recorded bytes; an overwrite is counted once", async () => {
        const { assertStorageAvailable, recordStoredFile, getUsage } = await import("@/lib/entitlements/limits");
        await setLimits({ storageGb: 1 });
        const firm = String(w.firmId);
        await assertStorageAvailable(firm, 100 * 1024 * 1024);
        await recordStoredFile(firm, "pdf/a.pdf", 900 * 1024 * 1024, "pdf");
        await recordStoredFile(firm, "pdf/a.pdf", 900 * 1024 * 1024, "pdf"); // same object again
        expect((await getUsage(firm)).find((u) => u.resource === "storageGb")!.used).toBeCloseTo(0.88, 1);
        await expect(assertStorageAvailable(firm, 200 * 1024 * 1024)).rejects.toMatchObject({ code: "LIMIT_REACHED" });
    });
});

describe("limits follow LIMITS_ENFORCEMENT, not the module switch", () => {
    it("shadow: nothing is refused and would-deny is logged; off: nothing is checked; on: refused (even with module gating in shadow)", async () => {
        process.env.ENTITLEMENTS_ENFORCEMENT = "shadow";
        await w.db.collection("users").deleteOne({ _id: w.employee.id });
        await setLimits({ employees: 0 });
        process.env.LIMITS_ENFORCEMENT = "on";
        expect((await call(employees, "POST", "/x", { token: w.admin.token, body: newEmployee() })).status).toBe(403);
        process.env.LIMITS_ENFORCEMENT = "shadow";
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        expect((await call(employees, "POST", "/x", { token: w.admin.token, body: newEmployee() })).status).toBe(201);
        expect(warn.mock.calls.some((c) => String(c[0]).includes("would-deny code=LIMIT_REACHED"))).toBe(true);
        process.env.LIMITS_ENFORCEMENT = "off";
        expect((await call(employees, "POST", "/x", { token: w.admin.token, body: newEmployee() })).status).toBe(201);
    });
});
