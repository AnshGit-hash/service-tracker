// T-211: boot migration runner and version metadata (docs/ARCHITECTURE.md P2.13.2, P2.13.4, US-017).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DatabaseUnreachableError, MIGRATIONS, migrateAtBoot } from "@/lib/migrations";
import { runMigrations, validateMigrations } from "@/lib/migrations/runner";
import { MigrationError, type Migration } from "@/lib/migrations/types";
import { appVersion, featureLine, featureLineDate } from "@/lib/version";
import { getInstanceInfo, getHealth, resetHealthCache } from "@/lib/services/instance.service";
import { getLicenseView } from "@/lib/license/install";
import { getDb, resetAll } from "../../ws/helpers";

const quiet = { appVersion: "2027.1.0", log: () => undefined, pollMs: 10 };
const step = (id: string, up: Migration["up"] = async () => undefined): Migration => ({ id, description: `step ${id}`, up });
const recorded = async () => (await (await getDb()).collection("schemaMigrations").find({}).sort({ _id: 1 }).toArray()).map((r) => r._id as unknown as string);

beforeEach(resetAll);

describe("runner", () => {
    it("applies pending migrations in order, records them, and a second run does nothing", async () => {
        const db = await getDb();
        const order: string[] = [];
        const list = [step("0001-a", async () => void order.push("a")), step("0002-b", async () => void order.push("b"))];
        expect((await runMigrations(db, list, quiet)).applied).toEqual(["0001-a", "0002-b"]);
        expect(order).toEqual(["a", "b"]);
        expect(await recorded()).toEqual(["0001-a", "0002-b"]);
        expect(await db.collection("schemaMigrations").findOne({ _id: "0001-a" as never })).toMatchObject({ appVersion: "2027.1.0", description: "step 0001-a" });
        expect((await runMigrations(db, list, quiet)).applied).toEqual([]);
        expect(order).toEqual(["a", "b"]);
        expect(await db.collection("migrationLock").countDocuments()).toBe(0);
    });

    it("applies only the new ones on a later upgrade", async () => {
        const db = await getDb();
        await runMigrations(db, [step("0001-a")], quiet);
        const second = vi.fn(async () => undefined);
        const result = await runMigrations(db, [step("0001-a"), step("0002-b", second)], quiet);
        expect(result).toEqual({ applied: ["0002-b"], alreadyApplied: ["0001-a"] });
        expect(second).toHaveBeenCalledOnce();
    });

    it("a failing migration stops the run: not recorded, later ones untouched, lock released, error names it", async () => {
        const db = await getDb();
        const later = vi.fn(async () => undefined);
        const list = [step("0001-a"), step("0002-bad", async () => { throw new Error("boom"); }), step("0003-c", later)];
        const error = await runMigrations(db, list, quiet).catch((e) => e);
        expect(error).toBeInstanceOf(MigrationError);
        expect(error).toMatchObject({ migrationId: "0002-bad" });
        expect(error.message).toContain("0002-bad failed: boom");
        expect(later).not.toHaveBeenCalled();
        expect(await recorded()).toEqual(["0001-a"]);
        expect(await db.collection("migrationLock").countDocuments()).toBe(0);
        // fixed and retried: continues from where it stopped
        expect((await runMigrations(db, [step("0001-a"), step("0002-bad"), step("0003-c", later)], quiet)).applied).toEqual(["0002-bad", "0003-c"]);
    });

    it("a migration that ran but was not recorded (crash) runs again, and stays correct when idempotent", async () => {
        const db = await getDb();
        const addDefault: Migration["up"] = (d) => d.collection("things").updateMany({ flag: { $exists: false } }, { $set: { flag: true } }).then(() => undefined);
        await db.collection("things").insertMany([{ n: 1 }, { n: 2, flag: false }]);
        await addDefault(db); // the "crashed" first run
        await runMigrations(db, [step("0001-flag", addDefault)], quiet);
        expect((await db.collection("things").find({}).sort({ n: 1 }).toArray()).map((t) => t.flag)).toEqual([true, false]);
    });

    it("two instances starting together apply each migration once", async () => {
        const db = await getDb();
        let calls = 0;
        const slow = step("0001-slow", async () => { calls++; await new Promise((r) => setTimeout(r, 150)); });
        const [a, b] = await Promise.all([runMigrations(db, [slow], quiet), runMigrations(db, [slow], quiet)]);
        expect(calls).toBe(1);
        expect([...a.applied, ...b.applied]).toEqual(["0001-slow"]);
    });

    it("takes over a lock whose lease ran out, and gives up waiting on a live one", async () => {
        const db = await getDb();
        await db.collection("migrationLock").insertOne({ _id: "boot" as never, owner: "dead", acquiredAt: new Date(0), expiresAt: new Date(Date.now() - 1000) });
        expect((await runMigrations(db, [step("0001-a")], quiet)).applied).toEqual(["0001-a"]);
        await db.collection("migrationLock").insertOne({ _id: "boot" as never, owner: "alive", acquiredAt: new Date(), expiresAt: new Date(Date.now() + 60_000) });
        const error = await runMigrations(db, [step("0001-a"), step("0002-b")], { ...quiet, waitMs: 60 }).catch((e) => e);
        expect(error).toBeInstanceOf(MigrationError);
        expect(error.message).toMatch(/lock/);
        expect(await recorded()).toEqual(["0001-a"]);
    });

    it("warns about records a newer build wrote, and still runs", async () => {
        const db = await getDb();
        await db.collection("schemaMigrations").insertOne({ _id: "0009-future" as never, description: "x", appliedAt: new Date(), appVersion: "9", durationMs: 1 });
        const log = vi.fn();
        const result = await runMigrations(db, [step("0001-a")], { ...quiet, log });
        expect(result.applied).toEqual(["0001-a"]);
        expect(log).toHaveBeenCalledWith(expect.stringContaining("0009-future"));
    });

    it("rejects a list with bad, repeated or out-of-order ids", () => {
        expect(() => validateMigrations([step("1-a")])).toThrow(MigrationError);
        expect(() => validateMigrations([step("0001-a"), step("0001-a")])).toThrow(/strictly increasing/);
        expect(() => validateMigrations([step("0002-b"), step("0001-a")])).toThrow(/strictly increasing/);
        expect(() => validateMigrations(MIGRATIONS)).not.toThrow();
    });
});

describe("lock lease and heartbeat (M6)", () => {
    it("a step much longer than the lease keeps its lock, so a second instance never runs it", async () => {
        const db = await getDb();
        let running = 0;
        let maxRunning = 0;
        const slow = step("0001-slow", async () => { running++; maxRunning = Math.max(maxRunning, running); await new Promise((r) => setTimeout(r, 700)); running--; });
        const options = { ...quiet, leaseMs: 150, pollMs: 20 };
        const [a, b] = await Promise.all([runMigrations(db, [slow], options), runMigrations(db, [slow], options)]);
        expect(maxRunning).toBe(1);
        expect([...a.applied, ...b.applied]).toEqual(["0001-slow"]);
    });

    it("after a crash the next boot waits at most one lease, not 15 minutes", async () => {
        const db = await getDb();
        // the crashed process left its lock behind; its heartbeat died with it
        await db.collection("migrationLock").insertOne({ _id: "boot" as never, owner: "crashed", acquiredAt: new Date(), expiresAt: new Date(Date.now() + 250) });
        const started = Date.now();
        const result = await runMigrations(db, [step("0001-a")], { ...quiet, leaseMs: 250, pollMs: 20 });
        expect(result.applied).toEqual(["0001-a"]);
        expect(Date.now() - started).toBeLessThan(2000);
    });

    it("a step that loses its lock while it runs is not recorded and stops the run", async () => {
        const db = await getDb();
        const later = vi.fn(async () => undefined);
        const stolen = step("0001-a", async () => {
            await db.collection("migrationLock").updateOne({ _id: "boot" as never }, { $set: { owner: "thief" } });
            await new Promise((r) => setTimeout(r, 200)); // long enough for a heartbeat to notice
        });
        const error = await runMigrations(db, [stolen, step("0002-b", later)], { ...quiet, leaseMs: 90 }).catch((e) => e);
        expect(error).toBeInstanceOf(MigrationError);
        expect(error.migrationId).toBe("0001-a");
        expect(later).not.toHaveBeenCalled();
        expect(await recorded()).toEqual([]);
    });

    it("the default lease is 60 seconds", async () => {
        const db = await getDb();
        let seen: Date | null = null;
        await runMigrations(db, [step("0001-a", async () => { seen = (await db.collection("migrationLock").findOne({ _id: "boot" as never }))!.expiresAt as Date; })], quiet);
        expect(seen!.getTime() - Date.now()).toBeLessThanOrEqual(60_000);
        expect(seen!.getTime() - Date.now()).toBeGreaterThan(50_000);
    });
});

describe("boot step", () => {
    afterEach(() => vi.restoreAllMocks());

    it("exits non-zero with a clear log when the run fails, and exits nothing when it works", async () => {
        const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
        vi.spyOn(console, "log").mockImplementation(() => undefined);
        const exit = vi.fn() as unknown as (code: number) => never;
        await migrateAtBoot(async () => ({ applied: ["0001-baseline"], alreadyApplied: [] }), exit);
        expect(exit).not.toHaveBeenCalled();
        await migrateAtBoot(async () => { throw new MigrationError("Migration 0002-x failed: boom", "0002-x"); }, exit);
        expect(exit).toHaveBeenCalledWith(1);
        expect(err.mock.calls.flat().join("\n")).toMatch(/STARTUP STOPPED: Migration 0002-x failed: boom[\s\S]*Restore the backup/);
    });

    it("prints the restore advice only when a step actually started", async () => {
        const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const exit = vi.fn() as unknown as (code: number) => never;
        const text = () => err.mock.calls.flat().join("\n");
        await migrateAtBoot(async () => { throw new DatabaseUnreachableError("The database is not reachable (boom)."); }, exit);
        expect(text()).toMatch(/not reachable[\s\S]*nothing was changed/);
        expect(text()).not.toMatch(/restore/i);
        err.mockClear();
        await migrateAtBoot(async () => { throw new MigrationError("Another instance has held the migration lock for too long."); }, exit);
        expect(text()).toMatch(/No migration step had started/);
        expect(text()).not.toMatch(/restore/i);
        err.mockClear();
        await migrateAtBoot(async () => { throw new Error("socket closed"); }, exit);
        expect(text()).not.toMatch(/restore/i);
        expect(exit).toHaveBeenCalledTimes(3);
    });

    it("the shipped list runs on an empty database and is recorded", async () => {
        const { runBootMigrations } = await import("@/lib/migrations");
        vi.spyOn(console, "log").mockImplementation(() => undefined);
        expect((await runBootMigrations()).applied).toEqual(MIGRATIONS.map((m) => m.id));
        expect(await recorded()).toEqual(MIGRATIONS.map((m) => m.id));
    });
});

describe("version metadata", () => {
    const keys = ["SMARTCARE_APP_VERSION", "SMARTCARE_FEATURE_LINE", "SMARTCARE_FEATURE_LINE_DATE"] as const;
    afterEach(() => keys.forEach((k) => delete process.env[k]));

    it("takes the line from the image, else from the version; a patch build keeps its line", () => {
        process.env.SMARTCARE_APP_VERSION = "2027.1.3";
        expect(featureLine()).toBe("2027.1");
        process.env.SMARTCARE_FEATURE_LINE = "2027.1";
        process.env.SMARTCARE_FEATURE_LINE_DATE = "2027-01-15";
        expect([appVersion(), featureLine(), featureLineDate()]).toEqual(["2027.1.3", "2027.1", "2027-01-15"]);
        process.env.SMARTCARE_APP_VERSION = "weird";
        delete process.env.SMARTCARE_FEATURE_LINE;
        expect(featureLine()).toBe("unknown");
        process.env.SMARTCARE_FEATURE_LINE_DATE = "15/01/2027";
        expect(featureLineDate()).toBeNull();
    });

    it("/api/health and /api/instance report version and featureLine", async () => {
        process.env.SMARTCARE_APP_VERSION = "2027.2.0";
        process.env.SMARTCARE_FEATURE_LINE_DATE = "2027-04-01";
        resetHealthCache();
        expect(await getHealth()).toMatchObject({ version: "2027.2.0", featureLine: "2027.2" });
        expect(await getInstanceInfo()).toMatchObject({ appVersion: "2027.2.0" });
    });

    it("GET /api/license (the license page) reports version, featureLine and featureLineDate", async () => {
        process.env.SMARTCARE_APP_VERSION = "2027.1.3";
        process.env.SMARTCARE_FEATURE_LINE_DATE = "2027-01-15";
        expect(await getLicenseView("any-firm")).toMatchObject({ version: "2027.1.3", appVersion: "2027.1.3", featureLine: "2027.1", featureLineDate: "2027-01-15" });
    });
});
