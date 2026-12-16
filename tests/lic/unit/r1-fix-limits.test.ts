// R1 review fixes H1 (limits and lifecycle stay on without any switch), H2 (infrastructure errors fail open), L5, rejected employees.
// Needs the local throwaway MongoDB replica set (scripts/dev/start-test-replset.sh) and a database whose name ends in _test.
import bcrypt from "bcrypt";
import { Collection, ObjectId, type Db } from "mongodb";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connectToDatabase } from "@/lib/mongodb";
import { invalidateAll } from "@/lib/entitlements/cache";
import { LimitReachedError } from "@/lib/entitlements/errors";
import { getMonthlyUsage, reserveMonthlyServiceRequest, withLimitSlot } from "@/lib/entitlements/limits";
import { HttpError } from "@/lib/security/validation";
import { createEmployee } from "@/lib/services/employee.service";
import { handleLogin } from "@/lib/services/login.service";

const state = vi.hoisted(() => ({ resolverError: null as Error | null }));
vi.mock("@/lib/entitlements/resolver", async (importOriginal) => {
    const real = await importOriginal<typeof import("@/lib/entitlements/resolver")>();
    return {
        ...real,
        getEntitlements: (...args: Parameters<typeof real.getEntitlements>) => {
            if (state.resolverError) return Promise.reject(state.resolverError);
            return real.getEntitlements(...args);
        },
    };
});

let db: Db;
const DAY = 86_400_000;

beforeAll(async () => {
    ({ db } = await connectToDatabase());
    if (!db.databaseName.endsWith("_test")) throw new Error("Refusing to run: the test database name must end in _test.");
});

beforeEach(async () => {
    state.resolverError = null;
    delete process.env.ENTITLEMENTS_ENFORCEMENT;
    delete process.env.LIMITS_ENFORCEMENT;
    for (const name of ["firms", "users", "products", "serviceRequests", "usageCounters", "usageAlerts", "limitLocks", "notifications"]) {
        await db.collection(name).deleteMany({});
    }
    invalidateAll();
});
afterEach(() => {
    delete process.env.ENTITLEMENTS_ENFORCEMENT;
    delete process.env.LIMITS_ENFORCEMENT;
    vi.restoreAllMocks();
});

/** A lazy Legacy firm: no `entitlements` document, only the old tier and expiry fields. */
async function legacyFirm(tier: "basic" | "advanced", expiry?: Date): Promise<string> {
    const _id = new ObjectId();
    await db.collection("firms").insertOne({ _id, name: "Legacy", type: "distributor", subscriptionTier: tier, ...(expiry ? { subscriptionExpiryDate: expiry } : {}) } as never);
    invalidateAll();
    return _id.toString();
}
const rmas = (firmId: string, n: number) =>
    db.collection("serviceRequests").insertMany(Array.from({ length: n }, () => ({ firmId: new ObjectId(firmId), createdAt: new Date() })) as never);
const employee = (n: number) => ({ name: `E${n}`, email: `e${n}@t.test`, password: "pw-123456" });

describe("H1: with no switch set, Legacy keeps today's caps", () => {
    it("Basic: the 3rd employee is refused (shadow modules do not relax it)", async () => {
        const firmId = await legacyFirm("basic");
        await createEmployee(employee(1), firmId);
        await createEmployee(employee(2), firmId);
        await expect(createEmployee(employee(3), firmId)).rejects.toBeInstanceOf(LimitReachedError);
        expect(await db.collection("users").countDocuments({ firmId: new ObjectId(firmId) })).toBe(2);
    });

    it("rejected employees are not counted toward the cap", async () => {
        const firmId = await legacyFirm("basic");
        await db.collection("users").insertMany(Array.from({ length: 4 }, (_, n) => ({ firmId: new ObjectId(firmId), role: "employee", status: "rejected", email: `r${n}@t.test` })) as never);
        await createEmployee(employee(1), firmId);
        await createEmployee(employee(2), firmId);
        await expect(createEmployee(employee(3), firmId)).rejects.toBeInstanceOf(LimitReachedError);
    });

    it("Basic: the 101st service request of the month is refused; Advanced: the 201st", async () => {
        const basic = await legacyFirm("basic");
        await rmas(basic, 99);
        await reserveMonthlyServiceRequest(basic);
        await expect(reserveMonthlyServiceRequest(basic)).rejects.toBeInstanceOf(LimitReachedError);
        const advanced = await legacyFirm("advanced");
        await rmas(advanced, 199);
        await reserveMonthlyServiceRequest(advanced);
        await expect(reserveMonthlyServiceRequest(advanced)).rejects.toBeInstanceOf(LimitReachedError);
    });

    it("LIMITS_ENFORCEMENT=shadow logs and allows; off allows silently", async () => {
        const firmId = await legacyFirm("basic");
        await rmas(firmId, 100);
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        process.env.LIMITS_ENFORCEMENT = "shadow";
        expect((await reserveMonthlyServiceRequest(firmId)).count).toBe(101);
        expect(warn).toHaveBeenCalledTimes(1);
        process.env.LIMITS_ENFORCEMENT = "off";
        expect((await reserveMonthlyServiceRequest(firmId)).count).toBe(102);
        expect(warn).toHaveBeenCalledTimes(1);
    });

    describe("lifecycle at sign-in", () => {
        async function admin(firmId: string) {
            const email = `${new ObjectId()}@t.test`;
            await db.collection("users").insertOne({ name: "Admin", email, phone: "9000000000", password: await bcrypt.hash("pw-123456", 4), role: "firmAdmin", status: "active", firmId: new ObjectId(firmId) } as never);
            return email;
        }

        it("expiry + 35 days: blocked; expiry + 10 days: signs in as read-only; both with the module switch unset", async () => {
            const blocked = await legacyFirm("basic", new Date(Date.now() - 40 * DAY));
            await expect(handleLogin(await admin(blocked), "pw-123456")).rejects.toMatchObject({ status: 403, code: "ACCESS_BLOCKED" });
            const readOnly = await legacyFirm("basic", new Date(Date.now() - 10 * DAY));
            const result = (await handleLogin(await admin(readOnly), "pw-123456")) as unknown as { entitlements: { access: { state: string }; enforcement: unknown; masterOverride: boolean } };
            expect(result.entitlements.access.state).toBe("readOnly");
            expect(result.entitlements.enforcement).toEqual({ modules: "shadow", limits: "on" });
            expect(result.entitlements.masterOverride).toBe(false);
        });

        it("LIMITS_ENFORCEMENT=shadow lets a blocked firm sign in (logged)", async () => {
            const blocked = await legacyFirm("basic", new Date(Date.now() - 40 * DAY));
            process.env.LIMITS_ENFORCEMENT = "shadow";
            const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
            expect(await handleLogin(await admin(blocked), "pw-123456")).toHaveProperty("token");
            expect(warn).toHaveBeenCalledWith(expect.stringContaining("would-deny code=ACCESS_BLOCKED"));
        });

        it("H2: an entitlement lookup that fails does not stop the sign-in", async () => {
            const firmId = await legacyFirm("basic");
            const email = await admin(firmId);
            state.resolverError = new Error("connection lost");
            const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
            expect(await handleLogin(email, "pw-123456")).toHaveProperty("token");
            expect(error).toHaveBeenCalledWith(expect.stringContaining("[entitlements] error"));
        });
    });
});

describe("H2: the limit machinery fails open", () => {
    async function heldLock(firmId: string) {
        await db.collection("limitLocks").insertOne({ _id: `${firmId}:employees`, owner: "someone", expireAt: new Date(Date.now() + 60_000) } as never);
    }
    const insertEmployee = (firmId: string) => () => db.collection("users").insertOne({ firmId: new ObjectId(firmId), role: "employee", status: "active" } as never);

    it("a lock that cannot be had is a retryable 503 with limits on, never a plain error", async () => {
        const firmId = await legacyFirm("basic");
        await heldLock(firmId);
        const err = await withLimitSlot(firmId, "employees", 1, insertEmployee(firmId)).catch((e: unknown) => e);
        expect(err).toBeInstanceOf(HttpError);
        expect(err).toMatchObject({ status: 503, extra: { code: "TEMPORARILY_BUSY", retryable: true } });
        expect(await db.collection("users").countDocuments({})).toBe(0);
    }, 10_000);

    it("with limits in shadow the create goes ahead without the lock and the lock is left alone", async () => {
        const firmId = await legacyFirm("basic");
        await heldLock(firmId);
        process.env.LIMITS_ENFORCEMENT = "shadow";
        const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
        await withLimitSlot(firmId, "employees", 1, insertEmployee(firmId));
        expect(await db.collection("users").countDocuments({})).toBe(1);
        expect((await db.collection("limitLocks").findOne({ _id: `${firmId}:employees` } as never))?.owner).toBe("someone");
        expect(error).toHaveBeenCalledWith(expect.stringContaining("[entitlements] error where=acquireLock"));
    }, 10_000);

    it("a counter that cannot be reached returns a no-op reservation and logs, in every mode", async () => {
        const firmId = await legacyFirm("basic");
        const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
        vi.spyOn(Collection.prototype, "findOneAndUpdate").mockRejectedValueOnce(new Error("blip"));
        const reservation = await reserveMonthlyServiceRequest(firmId);
        expect(reservation.count).toBe(0);
        await expect(reservation.commit()).resolves.toBeUndefined();
        await expect(reservation.release()).resolves.toBeUndefined();
        expect(error).toHaveBeenCalledWith(expect.stringContaining("[entitlements] error where=reserveMonthlyServiceRequest"));
    });

    it("limitFor on a firm whose entitlements cannot be resolved lets the create through", async () => {
        const firmId = await legacyFirm("basic");
        state.resolverError = new Error("connection lost");
        const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
        await withLimitSlot(firmId, "employees", 1, async () => "created");
        expect(error).toHaveBeenCalledWith(expect.stringContaining("[entitlements] error where=limitFor"));
    });
});

describe("L5: a failing commit does not fail the service request", () => {
    it("commit swallows and logs a mirror-write failure; the counter stays right", async () => {
        const firmId = await legacyFirm("basic");
        const reservation = await reserveMonthlyServiceRequest(firmId);
        const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
        vi.spyOn(Collection.prototype, "updateOne").mockRejectedValueOnce(new Error("blip"));
        await expect(reservation.commit()).resolves.toBeUndefined();
        expect(error).toHaveBeenCalledWith(expect.stringContaining("[entitlements] error where=reservation.commit"));
        expect((await getMonthlyUsage(firmId, 100)).used).toBe(1);
    });
});

describe("M3: getMonthlyUsage", () => {
    it("reads the live counter and reports the limit and period", async () => {
        const firmId = await legacyFirm("basic");
        await rmas(firmId, 7);
        const usage = await getMonthlyUsage(firmId, 100);
        expect(usage).toEqual({ used: 7, limit: 100, period: expect.stringMatching(/^\d{4}-\d{2}$/) });
    });
});
