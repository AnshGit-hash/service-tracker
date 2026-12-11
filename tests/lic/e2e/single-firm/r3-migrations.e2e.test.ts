// R3 wave A, QA (T-211): boot migrations against the real test database, and the real `instrumentation.register()` boot path.
import { ObjectId, type Db } from "mongodb";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const bootFailure = vi.hoisted(() => ({ fail: false }));
vi.mock("@/lib/migrations/0001-baseline", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/migrations/0001-baseline")>();
    return { ...actual, baseline: { ...actual.baseline, up: async (db: Db) => { if (bootFailure.fail) throw new Error("disk full (simulated)"); return actual.baseline.up(db); } } };
});

import { migrateAtBoot, MIGRATIONS } from "@/lib/migrations";
import { runMigrations, validateMigrations } from "@/lib/migrations/runner";
import { MigrationError, type Migration } from "@/lib/migrations/types";
import * as healthRoute from "@/app/api/health/route";
import * as licenseRoute from "@/app/api/license/route";
import { getDb, resetAll } from "../../../ws/helpers";
import { as, call, envBegin, envEnd, seedInstall, type RouteModule } from "./world";

const quiet = { log: () => undefined };
const records = async (db: Db) => (await db.collection("schemaMigrations").find({}).toArray()).map((r) => r._id as unknown as string).sort();
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(async () => { envBegin(); await resetAll(); bootFailure.fail = false; });
afterEach(() => { envEnd(); vi.restoreAllMocks(); for (const k of ["SMARTCARE_APP_VERSION", "SMARTCARE_FEATURE_LINE", "SMARTCARE_FEATURE_LINE_DATE", "NEXT_RUNTIME"]) delete process.env[k]; });
afterAll(() => envEnd());

describe("R3 migrations: runner against Mongo", () => {
    it("five instances booting at once run each step exactly once", async () => {
        const db = await getDb();
        const ran: string[] = [];
        const steps: Migration[] = ["0001-a", "0002-b", "0003-c"].map((id) => ({ id, description: id, up: async () => { ran.push(id); await delay(40); } }));
        const results = await Promise.all(Array.from({ length: 5 }, () => runMigrations(db, steps, { appVersion: "t", pollMs: 20, ...quiet })));
        expect(ran.sort()).toEqual(["0001-a", "0002-b", "0003-c"]);
        expect(await records(db)).toEqual(["0001-a", "0002-b", "0003-c"]);
        expect(results.flatMap((r) => r.applied).sort()).toEqual(["0001-a", "0002-b", "0003-c"]);
        expect(await db.collection("migrationLock").countDocuments({})).toBe(0); // lock released
        // and a later boot does nothing at all
        const later = await runMigrations(db, steps, { appVersion: "t", ...quiet });
        expect(later.applied).toEqual([]);
        expect(ran).toHaveLength(3);
    });

    it("a failing step: error names it, earlier steps recorded, the failing and later ones NOT recorded, lock released, retry works", async () => {
        const db = await getDb();
        let broken = true;
        const ran: string[] = [];
        const steps: Migration[] = [
            { id: "0001-ok", description: "ok", up: async () => { ran.push("1"); } },
            { id: "0002-bad", description: "bad", up: async () => { ran.push("2"); if (broken) throw new Error("boom"); } },
            { id: "0003-later", description: "later", up: async () => { ran.push("3"); } },
        ];
        const err = await runMigrations(db, steps, { appVersion: "t", ...quiet }).catch((e) => e);
        expect(err).toBeInstanceOf(MigrationError);
        expect(err.message).toMatch(/0002-bad/);
        expect(err.message).toMatch(/boom/);
        expect(await records(db)).toEqual(["0001-ok"]);
        expect(ran).toEqual(["1", "2"]);
        expect(await db.collection("migrationLock").countDocuments({})).toBe(0);
        broken = false;
        const again = await runMigrations(db, steps, { appVersion: "t", ...quiet });
        expect(again.applied).toEqual(["0002-bad", "0003-later"]);
        expect(await records(db)).toEqual(["0001-ok", "0002-bad", "0003-later"]);
    });

    it("lease takeover: a dead holder's expired lock is taken over; a live one is waited on, then gives up with a clear error; a runner that lost its lock stops", async () => {
        const db = await getDb();
        const ran: string[] = [];
        const steps: Migration[] = [{ id: "0001-a", description: "a", up: async () => { ran.push("a"); } }];
        // dead holder
        await db.collection("migrationLock").insertOne({ _id: "boot" as never, owner: "dead", acquiredAt: new Date(Date.now() - 3_600_000), expiresAt: new Date(Date.now() - 1000) });
        const took = await runMigrations(db, steps, { appVersion: "t", ...quiet });
        expect(took.applied).toEqual(["0001-a"]);
        expect(await db.collection("migrationLock").countDocuments({})).toBe(0);
        // live holder
        await resetAll();
        await db.collection("migrationLock").insertOne({ _id: "boot" as never, owner: "alive", acquiredAt: new Date(), expiresAt: new Date(Date.now() + 60_000) });
        const t0 = Date.now();
        const err = await runMigrations(db, steps, { appVersion: "t", waitMs: 300, pollMs: 50, ...quiet }).catch((e) => e);
        expect(err).toBeInstanceOf(MigrationError);
        expect(err.message).toMatch(/lock/i);
        expect(Date.now() - t0).toBeGreaterThanOrEqual(250);
        expect(await records(db)).toEqual([]);
        expect((await db.collection("migrationLock").findOne({ _id: "boot" as never }))!.owner).toBe("alive"); // the live holder's lock was not removed
        // lock stolen while a step runs: the next renew fails and later steps do not run
        await resetAll();
        const order: string[] = [];
        const two: Migration[] = [
            { id: "0001-a", description: "a", up: async () => { order.push("a"); await db.collection("migrationLock").updateOne({ _id: "boot" as never }, { $set: { owner: "thief" } }); } },
            { id: "0002-b", description: "b", up: async () => { order.push("b"); } },
        ];
        const lost = await runMigrations(db, two, { appVersion: "t", ...quiet }).catch((e) => e);
        expect(lost).toBeInstanceOf(MigrationError);
        expect(order).toEqual(["a"]);
        expect((await db.collection("migrationLock").findOne({ _id: "boot" as never }))!.owner).toBe("thief"); // release only removes our own lock
    });

    it("a step that is slower than the lease is not run twice by a second instance while the first still renews between steps", async () => {
        const db = await getDb();
        let running = 0, maxRunning = 0;
        const slow = async () => { running++; maxRunning = Math.max(maxRunning, running); await delay(150); running--; };
        const steps: Migration[] = [{ id: "0001-a", description: "a", up: slow }, { id: "0002-b", description: "b", up: slow }];
        await Promise.all([runMigrations(db, steps, { appVersion: "t", leaseMs: 5000, pollMs: 20, ...quiet }), runMigrations(db, steps, { appVersion: "t", leaseMs: 5000, pollMs: 20, ...quiet })]);
        expect(maxRunning).toBe(1);
    });

    it("rejects malformed, repeated and unordered ids before anything runs", async () => {
        const db = await getDb();
        const up = vi.fn(async () => undefined);
        for (const ids of [["1-a"], ["0001-A"], ["0001-a", "0001-a"], ["0002-b", "0001-a"], ["0001-a_b"], ["0001-"]]) {
            const list = ids.map((id) => ({ id, description: id, up }));
            expect(() => validateMigrations(list), ids.join()).toThrow(MigrationError);
            await expect(runMigrations(db, list, { appVersion: "t", ...quiet })).rejects.toBeInstanceOf(MigrationError);
        }
        expect(up).not.toHaveBeenCalled();
        expect(await db.collection("schemaMigrations").countDocuments({})).toBe(0);
    });

    it("migrations only add: the shipped baseline leaves existing data exactly as it was", async () => {
        const db = await getDb();
        const firmId = new ObjectId();
        await db.collection("firms").insertOne({ _id: firmId, name: "Keep me" });
        await db.collection("users").insertOne({ role: "owner", email: "o@x.test", firmId });
        const snap = JSON.stringify([await db.collection("firms").find({}).toArray(), await db.collection("users").find({}).toArray()]);
        await runMigrations(db, MIGRATIONS, { appVersion: "t", ...quiet });
        expect(JSON.stringify([await db.collection("firms").find({}).toArray(), await db.collection("users").find({}).toArray()])).toBe(snap);
        expect(await records(db)).toEqual(MIGRATIONS.map((m) => m.id));
    });
});

describe("R3 migrations: the real boot hook (instrumentation.register)", () => {
    const logs = () => vi.spyOn(console, "error").mockImplementation(() => undefined);

    it("SaaS edition: does nothing, never touches schemaMigrations", async () => {
        envEnd(); envBegin("saas");
        process.env.NEXT_RUNTIME = "nodejs";
        const { register } = await import("@/instrumentation");
        await register();
        expect(await (await getDb()).collection("schemaMigrations").countDocuments({})).toBe(0);
    });

    it("single-firm: runs the baseline before serving and records it", async () => {
        process.env.NEXT_RUNTIME = "nodejs";
        const { register } = await import("@/instrumentation");
        vi.spyOn(console, "log").mockImplementation(() => undefined);
        await register();
        const { stopLicenseMonitor } = await import("@/lib/license/state");
        stopLicenseMonitor();
        expect(await records(await getDb())).toEqual(MIGRATIONS.map((m) => m.id));
    });

    it("single-firm with a failing step: process.exit(1), clear log, nothing recorded, the license monitor is never started", async () => {
        process.env.NEXT_RUNTIME = "nodejs";
        bootFailure.fail = true;
        const errors = logs();
        const exit = vi.spyOn(process, "exit").mockImplementation(((code?: number) => { throw new Error(`exit:${code}`); }) as never);
        const { register } = await import("@/instrumentation");
        await expect(register()).rejects.toThrow(/exit:1/);
        expect(exit).toHaveBeenCalledWith(1);
        const text = errors.mock.calls.map((c) => c.join(" ")).join("\n");
        expect(text).toMatch(/STARTUP STOPPED/);
        expect(text).toMatch(/0001-baseline/);
        expect(text).toMatch(/disk full/);
        expect(text).toMatch(/restore/i);
        expect(await records(await getDb())).toEqual([]);
        expect(await (await getDb()).collection("migrationLock").countDocuments({})).toBe(0);
        // the same boot works once the cause is gone, and records the step
        exit.mockClear();
        bootFailure.fail = false;
        vi.spyOn(console, "log").mockImplementation(() => undefined);
        await register();
        (await import("@/lib/license/state")).stopLicenseMonitor();
        expect(exit).not.toHaveBeenCalled();
        expect(await records(await getDb())).toEqual(["0001-baseline"]);
    });

    it("migrateAtBoot with a failing run exits 1 exactly once and prints the restore hint", async () => {
        const errors = logs();
        const exit = vi.fn((code: number) => { throw new Error(`exit:${code}`); });
        await expect(migrateAtBoot(async () => { throw new MigrationError("Migration 0002-x failed: nope", "0002-x"); }, exit as never)).rejects.toThrow("exit:1");
        expect(exit).toHaveBeenCalledTimes(1);
        expect(errors.mock.calls.flat().join("\n")).toMatch(/smartcare restore/);
    });
});

describe("R3 version metadata on the wire", () => {
    it("GET /api/health (public, both editions) and GET /api/license (owner) report version and featureLine", async () => {
        process.env.SMARTCARE_APP_VERSION = "2027.2.5";
        process.env.SMARTCARE_FEATURE_LINE_DATE = "2027-04-01";
        const inst = await seedInstall();
        const health = await call(healthRoute as RouteModule, "GET", "/api/health");
        expect(health.body, JSON.stringify(health.body)).toMatchObject({ version: "2027.2.5", featureLine: "2027.2" });
        const view = await as(licenseRoute as RouteModule, inst.owner, "GET", "/api/license");
        expect(view.status).toBe(200);
        expect(view.body).toMatchObject({ version: "2027.2.5", featureLine: "2027.2", featureLineDate: "2027-04-01" });
        // image labels win; a patch build keeps its line
        process.env.SMARTCARE_FEATURE_LINE = "2027.1";
        process.env.SMARTCARE_APP_VERSION = "2027.1.9";
        expect((await call(healthRoute as RouteModule, "GET", "/api/health")).body).toMatchObject({ version: "2027.1.9", featureLine: "2027.1" });
        // nothing else about the install is on the public health body
        const body = (await call(healthRoute as RouteModule, "GET", "/api/health")).body;
        expect(Object.keys(body).sort()).toEqual(["db", "edition", "featureLine", "license", "ok", "storage", "version"]);
        expect(["ok", "problem", "n/a"]).toContain(body.license);
    });

    it("SaaS /api/health also answers with the version", async () => {
        envEnd(); envBegin("saas");
        process.env.SMARTCARE_APP_VERSION = "2027.3.0";
        const r = await call(healthRoute as RouteModule, "GET", "/api/health");
        expect(r.body).toMatchObject({ version: "2027.3.0", featureLine: "2027.3" });
    });
});
