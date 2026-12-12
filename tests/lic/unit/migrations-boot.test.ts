// M1: a database that is not reachable yet at boot is retried (bounded), then reported as "not reachable" with no restore advice.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DatabaseUnreachableError, MIGRATIONS, runBootMigrations } from "@/lib/migrations";
import { getDb, resetAll } from "../../ws/helpers";

const mongo = vi.hoisted(() => ({ failures: 0, calls: 0 }));
vi.mock("@/lib/mongodb", async (original) => {
    const real = await original<typeof import("@/lib/mongodb")>();
    return {
        ...real,
        connectToDatabase: async () => {
            mongo.calls++;
            if (mongo.failures > 0) {
                mongo.failures--;
                throw new Error("connect ECONNREFUSED 127.0.0.1:27017");
            }
            return real.connectToDatabase();
        },
    };
});

beforeEach(async () => {
    mongo.failures = 0;
    mongo.calls = 0;
    await resetAll();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

describe("runBootMigrations when the database is not up yet", () => {
    it("retries with backoff and then runs the migrations", async () => {
        mongo.failures = 3;
        const result = await runBootMigrations({ waitMs: 5000, pauseMs: 5 });
        expect(result.applied).toEqual(MIGRATIONS.map((m) => m.id));
        expect(mongo.calls).toBeGreaterThanOrEqual(4);
        expect(await (await getDb()).collection("schemaMigrations").countDocuments()).toBe(MIGRATIONS.length);
    });

    it("gives up after the bound with DatabaseUnreachableError (and changes nothing)", async () => {
        mongo.failures = 1000;
        const started = Date.now();
        const error = await runBootMigrations({ waitMs: 300, pauseMs: 20 }).catch((e) => e);
        expect(error).toBeInstanceOf(DatabaseUnreachableError);
        expect(error.message).toMatch(/not reachable.*ECONNREFUSED/);
        expect(Date.now() - started).toBeLessThan(3000);
        mongo.failures = 0;
        expect(await (await getDb()).collection("schemaMigrations").countDocuments()).toBe(0);
    });
});
