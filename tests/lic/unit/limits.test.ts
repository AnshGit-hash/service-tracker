// Needs the local throwaway MongoDB replica set (scripts/dev/start-test-replset.sh) and a database whose name ends in _test.
import { ObjectId, type Db } from "mongodb";
import { NextRequest } from "next/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connectToDatabase } from "@/lib/mongodb";
import { invalidateAll } from "@/lib/entitlements/cache";
import { LimitReachedError } from "@/lib/entitlements/errors";
import { startOfDayInZone } from "@/lib/entitlements/lifecycle";
import {
    assertStorageAvailable,
    currentPeriod,
    getUsage,
    recordStoredFile,
    reserveMonthlyServiceRequest,
    withLimitSlot,
} from "@/lib/entitlements/limits";
import { percentUsed } from "@/lib/entitlements/usage-alerts";
import { createEmployee } from "@/lib/services/employee.service";
import { GET as cronGet } from "@/app/api/cron/reset-monthly-counts/route";
import type { LimitKey } from "@/lib/modules/registry";

let db: Db;
let firmId: string;

beforeAll(async () => {
    ({ db } = await connectToDatabase());
    if (!db.databaseName.endsWith("_test")) throw new Error("Refusing to run: the test database name must end in _test.");
});

async function makeFirm(options: { tier?: "basic" | "advanced"; limits?: Partial<Record<LimitKey, number | null>>; type?: string } = {}) {
    const _id = new ObjectId();
    await db.collection("firms").insertOne({
        _id,
        name: "Acme",
        type: options.type ?? "distributor",
        subscriptionTier: options.tier ?? "basic",
        ...(options.limits
            ? { entitlements: { modules: {}, limits: options.limits, lifecycle: { graceDays: 5, readOnlyDays: 30 }, overrides: { modules: [], limits: [], lifecycle: false }, version: 1, updatedAt: new Date() } }
            : {}),
    } as never);
    invalidateAll();
    return _id.toString();
}
const setLimits = async (id: string, limits: Partial<Record<LimitKey, number | null>>) => {
    await db.collection("firms").updateOne({ _id: new ObjectId(id) }, { $set: { entitlements: { modules: {}, limits, lifecycle: { graceDays: 5, readOnlyDays: 30 }, overrides: { modules: [], limits: [], lifecycle: false }, version: 2, updatedAt: new Date() } } });
    invalidateAll();
};
const addProducts = (id: string, n: number) => db.collection("products").insertMany(Array.from({ length: n }, () => ({ firmId: new ObjectId(id), name: "p" })) as never);
const insertProduct = (id: string) => () => db.collection("products").insertOne({ firmId: new ObjectId(id), name: "new" } as never);
const countProducts = (id: string) => db.collection("products").countDocuments({ firmId: new ObjectId(id) });
const settle = (promises: Promise<unknown>[]) => Promise.allSettled(promises);

beforeEach(async () => {
    process.env.ENTITLEMENTS_ENFORCEMENT = "on";
    for (const name of ["firms", "users", "products", "onSiteBranches", "serviceRequests", "usageCounters", "usageAlerts", "limitLocks", "fileObjects", "notifications"]) {
        await db.collection(name).deleteMany({});
    }
    firmId = await makeFirm({ limits: { products: 3 } });
});
afterEach(() => {
    delete process.env.ENTITLEMENTS_ENFORCEMENT;
    delete process.env.LIMITS_ENFORCEMENT;
    vi.restoreAllMocks();
});

describe("withLimitSlot (record-count limits)", () => {
    it("20 parallel creates against 1 free slot give exactly 1 success", async () => {
        await addProducts(firmId, 2);
        const results = await settle(Array.from({ length: 20 }, () => withLimitSlot(firmId, "products", 1, insertProduct(firmId))));
        expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
        const failures = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
        expect(failures).toHaveLength(19);
        expect(failures.every((f) => f.reason instanceof LimitReachedError)).toBe(true);
        expect(await countProducts(firmId)).toBe(3);
    });

    it("refuses with the LIMIT_REACHED body", async () => {
        await addProducts(firmId, 3);
        const error = await withLimitSlot(firmId, "products", 1, insertProduct(firmId)).catch((e) => e);
        expect(error.status).toBe(403);
        expect(error.toBody()).toEqual({
            error: "Your organization has reached its limit of 3 products. Ask your administrator to contact the provider.",
            code: "LIMIT_REACHED",
            resource: "products",
            limit: 3,
            usage: 3,
        });
    });

    it("bulk is all or nothing", async () => {
        await addProducts(firmId, 1);
        await expect(withLimitSlot(firmId, "products", 3, async () => addProducts(firmId, 3))).rejects.toBeInstanceOf(LimitReachedError);
        expect(await countProducts(firmId)).toBe(1);
        await withLimitSlot(firmId, "products", 2, async () => addProducts(firmId, 2));
        expect(await countProducts(firmId)).toBe(3);
    });

    it("lowering a limit below usage blocks only new creation and deletes nothing", async () => {
        await addProducts(firmId, 3);
        await setLimits(firmId, { products: 1 });
        await expect(withLimitSlot(firmId, "products", 1, insertProduct(firmId))).rejects.toBeInstanceOf(LimitReachedError);
        expect(await countProducts(firmId)).toBe(3);
    });

    it("a limit of 0 allows none, null is unlimited", async () => {
        await setLimits(firmId, { products: 0 });
        await expect(withLimitSlot(firmId, "products", 1, insertProduct(firmId))).rejects.toBeInstanceOf(LimitReachedError);
        await setLimits(firmId, { products: null });
        await addProducts(firmId, 50);
        await withLimitSlot(firmId, "products", 1, insertProduct(firmId));
        expect(await countProducts(firmId)).toBe(51);
    });

    it("shadow logs would-deny and creates; off creates silently", async () => {
        await addProducts(firmId, 3);
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        process.env.LIMITS_ENFORCEMENT = "shadow";
        await withLimitSlot(firmId, "products", 1, insertProduct(firmId));
        expect(warn).toHaveBeenCalledWith(`[entitlements] would-deny code=LIMIT_REACHED firm=${firmId} route=limit:products method=CREATE role=none`);
        process.env.LIMITS_ENFORCEMENT = "shadow";
        await withLimitSlot(firmId, "products", 1, insertProduct(firmId));
        expect(warn).toHaveBeenCalledTimes(2);
        process.env.LIMITS_ENFORCEMENT = "off";
        await withLimitSlot(firmId, "products", 1, insertProduct(firmId));
        expect(warn).toHaveBeenCalledTimes(2);
        expect(await countProducts(firmId)).toBe(6);
    });

    it("releases the lock after a failed create and takes over an expired lock", async () => {
        await expect(withLimitSlot(firmId, "products", 1, async () => { throw new Error("insert failed"); })).rejects.toThrow("insert failed");
        expect(await db.collection("limitLocks").countDocuments({})).toBe(0);
        await db.collection("limitLocks").insertOne({ _id: `${firmId}:products`, owner: "dead", expireAt: new Date(Date.now() - 1000) } as never);
        await withLimitSlot(firmId, "products", 1, insertProduct(firmId));
        expect(await countProducts(firmId)).toBe(1);
    });

    it("writes the 80% and 100% alerts once, and tells the master admin once at 100%", async () => {
        await db.collection("users").insertOne({ role: "masterAdmin", status: "active", name: "Founder" } as never);
        await setLimits(firmId, { products: 5 });
        await addProducts(firmId, 3);
        await withLimitSlot(firmId, "products", 1, insertProduct(firmId)); // 4 of 5 = 80%
        await withLimitSlot(firmId, "products", 1, insertProduct(firmId)); // 5 of 5 = 100%
        const ids = (await db.collection("usageAlerts").find({}).toArray()).map((a) => a._id).sort();
        expect(ids).toEqual([`${firmId}:products:all:100`, `${firmId}:products:all:80`]);
        expect(await db.collection("notifications").countDocuments({ kind: "system" })).toBe(1);
        const note = await db.collection("notifications").findOne({});
        expect(note?.firmId).toBeNull();
    });
});

describe("employees and legacy parity", () => {
    it("legacy basic: 2 employees, the third is refused; customers and rejected accounts are not counted", async () => {
        const legacy = await makeFirm({ tier: "basic" });
        const employee = (n: number) => ({ name: `E${n}`, email: `e${n}@x.test`, password: "secret12" });
        await db.collection("users").insertMany([
            { firmId: new ObjectId(legacy), role: "customer", status: "active" },
            { firmId: new ObjectId(legacy), role: "employee", status: "rejected" },
        ] as never);
        await createEmployee(employee(1), legacy);
        await createEmployee(employee(2), legacy);
        const error = await createEmployee(employee(3), legacy).catch((e) => e);
        expect(error).toBeInstanceOf(LimitReachedError);
        expect(error.toBody()).toMatchObject({ code: "LIMIT_REACHED", resource: "employees", limit: 2, usage: 2 });
        expect(await db.collection("users").countDocuments({ firmId: new ObjectId(legacy), role: "employee" })).toBe(3);
    });

    it("legacy advanced has no employee limit", async () => {
        const legacy = await makeFirm({ tier: "advanced" });
        for (let n = 0; n < 6; n++) await createEmployee({ name: "E", email: `a${n}@x.test`, password: "secret12" }, legacy);
        expect(await db.collection("users").countDocuments({ firmId: new ObjectId(legacy), role: "employee" })).toBe(6);
    });
});

describe("monthly service-request counter", () => {
    const rmas = (id: string, n: number, createdAt: Date) =>
        db.collection("serviceRequests").insertMany(Array.from({ length: n }, () => ({ firmId: new ObjectId(id), createdAt })) as never);

    it("20 parallel reservations against 1 free slot give exactly 1", async () => {
        const id = await makeFirm({ tier: "basic" });
        await rmas(id, 99, new Date());
        const results = await settle(Array.from({ length: 20 }, () => reserveMonthlyServiceRequest(id)));
        expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
        expect(results.filter((r): r is PromiseRejectedResult => r.status === "rejected").every((r) => r.reason instanceof LimitReachedError)).toBe(true);
        const counter = await db.collection("usageCounters").findOne({ _id: `${id}:monthlyServiceRequests:${currentPeriod()}` } as never);
        expect(counter?.count).toBe(100);
    });

    it("seeds from the real count of the IST calendar month, not a stale counter", async () => {
        const id = await makeFirm({ tier: "basic" });
        await db.collection("firms").updateOne({ _id: new ObjectId(id) }, { $set: { monthlyRequestCount: 99 } });
        await rmas(id, 2, new Date("2026-11-30T18:40:00Z")); // 00:10 IST on 1 December
        await rmas(id, 5, new Date("2026-12-31T18:40:00Z")); // 00:10 IST on 1 January: next month
        await rmas(id, 3, new Date("2026-11-30T18:20:00Z")); // 23:50 IST on 30 November: previous month
        const reservation = await reserveMonthlyServiceRequest(id, new Date("2026-12-15T06:00:00Z"));
        expect(reservation.period).toBe("2026-12");
        expect(reservation.count).toBe(3);
        expect(startOfDayInZone("2026-12-01").toISOString()).toBe("2026-11-30T18:30:00.000Z");
    });

    it("uses the IST month key and starts again on the 1st with no job", async () => {
        expect(currentPeriod(new Date("2026-12-31T18:29:00Z"))).toBe("2026-12");
        expect(currentPeriod(new Date("2026-12-31T18:31:00Z"))).toBe("2027-01");
        const id = await makeFirm({ tier: "basic" });
        await rmas(id, 100, new Date("2026-12-20T06:00:00Z"));
        await expect(reserveMonthlyServiceRequest(id, new Date("2026-12-31T18:00:00Z"))).rejects.toBeInstanceOf(LimitReachedError);
        const january = await reserveMonthlyServiceRequest(id, new Date("2026-12-31T19:00:00Z"));
        expect(january.period).toBe("2027-01");
        expect(january.count).toBe(1);
    });

    it("release gives the slot back, commit mirrors firms.monthlyRequestCount", async () => {
        const id = await makeFirm({ tier: "basic" });
        const first = await reserveMonthlyServiceRequest(id);
        await first.release();
        const second = await reserveMonthlyServiceRequest(id);
        expect(second.count).toBe(1);
        await second.commit();
        expect((await db.collection("firms").findOne({ _id: new ObjectId(id) }))?.monthlyRequestCount).toBe(1);
    });

    it("advanced allows 200, a limit of 0 refuses, null is unlimited", async () => {
        const advanced = await makeFirm({ tier: "advanced" });
        await rmas(advanced, 199, new Date());
        await reserveMonthlyServiceRequest(advanced);
        await expect(reserveMonthlyServiceRequest(advanced)).rejects.toBeInstanceOf(LimitReachedError);
        await setLimits(advanced, { monthlyServiceRequests: 0 });
        await expect(reserveMonthlyServiceRequest(advanced)).rejects.toBeInstanceOf(LimitReachedError);
        await setLimits(advanced, { monthlyServiceRequests: null });
        const unlimited = await reserveMonthlyServiceRequest(advanced);
        expect(unlimited.count).toBe(201);
    });

    it("shadow logs and still counts; the 80% and 100% alerts are written once per period", async () => {
        const id = await makeFirm({ limits: { monthlyServiceRequests: 5 } });
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        process.env.LIMITS_ENFORCEMENT = "shadow";
        for (let n = 0; n < 7; n++) await (await reserveMonthlyServiceRequest(id)).commit();
        expect(warn.mock.calls.filter((c) => String(c[0]).includes("would-deny code=LIMIT_REACHED"))).toHaveLength(2);
        const period = currentPeriod();
        const ids = (await db.collection("usageAlerts").find({ firmId: new ObjectId(id) }).toArray()).map((a) => a._id).sort();
        expect(ids).toEqual([`${id}:monthlyServiceRequests:${period}:100`, `${id}:monthlyServiceRequests:${period}:80`]);
    });
});

describe("storage and usage", () => {
    it("counts an overwritten object once and refuses a file past the limit", async () => {
        const id = await makeFirm({ limits: { storageGb: 1 } });
        await recordStoredFile(id, `bills/${id}/a.jpg`, 400 * 1024 ** 2, "bills");
        await recordStoredFile(id, `bills/${id}/a.jpg`, 500 * 1024 ** 2, "bills");
        await assertStorageAvailable(id, 500 * 1024 ** 2);
        await expect(assertStorageAvailable(id, 600 * 1024 ** 2)).rejects.toBeInstanceOf(LimitReachedError);
        const usage = await getUsage(id);
        expect(usage.find((u) => u.resource === "storageGb")).toEqual({ resource: "storageGb", limit: 1, used: 0.49, percent: 49 });
    });

    it("getUsage reports all six limits with the period on the monthly one", async () => {
        const id = await makeFirm({ tier: "basic" });
        await db.collection("users").insertMany([
            { firmId: new ObjectId(id), role: "employee", status: "active" },
            { firmId: new ObjectId(id), role: "engineer", status: "active" },
        ] as never);
        const usage = await getUsage(id);
        expect(usage.map((u) => u.resource).sort()).toEqual(["branches", "employees", "engineers", "monthlyServiceRequests", "products", "storageGb"]);
        expect(usage.find((u) => u.resource === "employees")).toEqual({ resource: "employees", limit: 2, used: 1, percent: 50 });
        expect(usage.find((u) => u.resource === "monthlyServiceRequests")).toMatchObject({ limit: 100, used: 0, period: currentPeriod(), percent: 0 });
        expect(usage.find((u) => u.resource === "engineers")).toEqual({ resource: "engineers", limit: null, used: 1, percent: null });
    });

    it("percentUsed", () => {
        expect(percentUsed(81, 100)).toBe(81);
        expect(percentUsed(5, null)).toBeNull();
        expect(percentUsed(0, 0)).toBe(100);
        expect(percentUsed(150, 100)).toBe(100);
    });
});

describe("reset cron", () => {
    it("is a no-op that returns success and changes nothing", async () => {
        process.env.CRON_SECRET = "s3cret";
        await db.collection("firms").updateOne({ _id: new ObjectId(firmId) }, { $set: { monthlyRequestCount: 42 } });
        const response = await cronGet(new NextRequest("http://localhost/api/cron/reset-monthly-counts", { headers: { authorization: "Bearer s3cret" } }));
        expect(await response.json()).toEqual({ success: true, message: "Monthly counts are computed per period; nothing to reset." });
        expect((await db.collection("firms").findOne({ _id: new ObjectId(firmId) }))?.monthlyRequestCount).toBe(42);
        const denied = await cronGet(new NextRequest("http://localhost/api/cron/reset-monthly-counts"));
        expect(denied.status).toBe(401);
        delete process.env.CRON_SECRET;
    });
});
