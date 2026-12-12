// Go-live fix: a firm whose subscriptionExpiryDate is not a real date ("n/a", an invalid Date) must not crash the usage report
// ("Invalid time value"). It is reported with no expiry (exactly what lifecycle.ts does in the running app) and a visible marker.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ObjectId } from "mongodb";
import { beforeEach, describe, expect, it } from "vitest";
import { invalidateAll } from "@/lib/entitlements/cache";
import { lifecycle } from "@/lib/entitlements/lifecycle";
import { runMigration } from "../../../scripts/lic/migrate-r1-legacy";
import { buildUsageReport, compareReports, readExpiry, toCsv } from "../../../scripts/lic/usage-report";
import { getDb, resetAll } from "../../ws/helpers";

const DAY = 86_400_000;
const NOW = new Date();

async function firm(name: string, extra: Record<string, unknown> = {}): Promise<ObjectId> {
    const db = await getDb();
    return (await db.collection("firms").insertOne({ name, type: "distributor", subscriptionTier: "basic", subscriptionStatus: "active", ...extra })).insertedId;
}

let ids: Record<string, ObjectId>;
beforeEach(async () => {
    await resetAll();
    invalidateAll();
    ids = {
        text: await firm("Text expiry", { subscriptionExpiryDate: "n/a" }),
        formula: await firm("Formula expiry", { subscriptionExpiryDate: "=HYPERLINK(\"http://x\")" }),
        missing: await firm("Missing expiry"),
        empty: await firm("Empty expiry", { subscriptionExpiryDate: "" }),
        real: await firm("Real expiry", { subscriptionExpiryDate: new Date(NOW.getTime() - 2 * DAY) }),
    };
});

describe("readExpiry reads a stored expiry as the running app does", () => {
    it("treats missing, empty, invalid text and an invalid Date as no expiry, and keeps the unreadable value", () => {
        expect(readExpiry(undefined)).toEqual({ expiry: null, invalidExpiry: null });
        expect(readExpiry(null)).toEqual({ expiry: null, invalidExpiry: null });
        expect(readExpiry("")).toEqual({ expiry: null, invalidExpiry: null });
        expect(readExpiry("n/a")).toEqual({ expiry: null, invalidExpiry: "n/a" });
        expect(readExpiry(new Date("not a date"))).toEqual({ expiry: null, invalidExpiry: "Invalid Date" });
        expect(readExpiry({ x: 1 })).toEqual({ expiry: null, invalidExpiry: "{\"x\":1}" });
        const real = new Date("2026-01-31T12:00:00Z");
        expect(readExpiry(real)).toEqual({ expiry: real, invalidExpiry: null });
        expect(readExpiry("2026-01-31").expiry?.toISOString()).toBe("2026-01-31T00:00:00.000Z");
    });

    it("agrees with lifecycle(): whatever readExpiry calls invalid, the app calls active", () => {
        for (const raw of ["n/a", new Date("nope")]) {
            expect(readExpiry(raw).expiry).toBeNull();
            expect(lifecycle(raw, { graceDays: 5, readOnlyDays: 30 }, NOW)).toEqual({ state: "active" });
        }
    });
});

describe("buildUsageReport with an expiry that is not a real date", () => {
    it("does not crash, reports the firm with an empty expiry and the stored value, and matches the app's access state", async () => {
        const report = await buildUsageReport(await getDb(), { now: NOW });
        expect(report.firms).toHaveLength(5);
        const by = (name: string) => report.firms.find((row) => row.name === name)!;
        expect(by("Text expiry")).toMatchObject({ expiry: null, invalidExpiry: "n/a", oldAccessState: "active", newAccessState: "active", inactiveUsersWhileExpired: 0 });
        expect(by("Formula expiry")).toMatchObject({ expiry: null, invalidExpiry: "=HYPERLINK(\"http://x\")" });
        expect(by("Missing expiry")).toMatchObject({ expiry: null, invalidExpiry: null, newAccessState: "active" });
        expect(by("Empty expiry")).toMatchObject({ expiry: null, invalidExpiry: null });
        expect(by("Real expiry")).toMatchObject({ invalidExpiry: null, newAccessState: "grace" });
        expect(by("Real expiry").expiry).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });

    it("reports a stored invalid Date (whatever the database made of it) without crashing", async () => {
        const db = await getDb();
        await db.collection("firms").updateOne({ _id: ids.missing }, { $set: { subscriptionExpiryDate: new Date("nope") } });
        await expect(buildUsageReport(db, { now: NOW })).resolves.toBeDefined();
    });

    it("writes the marker to the CSV, and the formula guard applies to it", async () => {
        const report = await buildUsageReport(await getDb(), { now: NOW });
        const columns = ["name", "expiry", "invalidExpiry"];
        const csv = toCsv(columns, report.firms as unknown as Record<string, unknown>[]);
        const lines = csv.trim().split("\r\n");
        expect(lines[0]).toBe("name,expiry,invalidExpiry");
        expect(lines).toContain("Text expiry,,n/a");
        expect(lines).toContain(`Formula expiry,,"'=HYPERLINK(""http://x"")"`);
        expect(csv).not.toMatch(/,=HYPERLINK/);
        expect(lines).toContain("Missing expiry,,");
    });
});

describe("--compare with the new column", () => {
    it("a report made by the old script (no invalidExpiry) compares clean with a new one, in both directions", async () => {
        // The old script crashed on an unreadable expiry, so an old report can only describe a database without one.
        await (await getDb()).collection("firms").deleteMany({ _id: { $in: [ids.text, ids.formula] } });
        const newer = JSON.parse(JSON.stringify(await buildUsageReport(await getDb(), { now: NOW })));
        const older = JSON.parse(JSON.stringify(newer));
        for (const row of older.firms) delete row.invalidExpiry;
        for (const [a, b] of [[older, newer], [newer, older], [newer, newer]]) {
            const diff = compareReports(a, b);
            expect([diff.changed, diff.added, diff.removed]).toEqual([[], [], []]);
        }
    });

    it("still reports a real change, including the marker itself", async () => {
        const db = await getDb();
        const a = JSON.parse(JSON.stringify(await buildUsageReport(db, { now: NOW })));
        await db.collection("firms").updateOne({ _id: ids.text }, { $set: { subscriptionExpiryDate: new Date(NOW.getTime() + 30 * DAY) } });
        invalidateAll();
        const b = JSON.parse(JSON.stringify(await buildUsageReport(db, { now: NOW })));
        const changed = compareReports(a, b).changed.find((row) => row.name === "Text expiry")!;
        expect(Object.keys(changed.fields).sort()).toEqual(["expiry", "invalidExpiry"]);
        expect(changed.fields.invalidExpiry).toEqual({ a: "n/a", b: null });
    });
});

describe("the other lic scripts", () => {
    it("migrate-r1 does not treat an invalid expiry as an expired firm (no deactivation record), and does not crash", async () => {
        const db = await getDb();
        const bad = await firm("Bad expiry, all inactive", { subscriptionExpiryDate: "n/a" });
        await db.collection("users").insertOne({ firmId: bad, role: "firmAdmin", status: "inactive", name: "a", email: `${new ObjectId()}@t.test`, password: "hash" });
        const summary = await runMigration(db, { execute: true, now: NOW });
        expect(summary.deactivationsRecorded).toBe(0);
        expect((await db.collection("firms").findOne({ _id: bad }))!.legacyExpiryDeactivation).toBeUndefined();
    });
});

describe("the command line", () => {
    it("prints a one-line warning with the count, writes JSON and CSV, exits 0", async () => {
        const uri = process.env.WS_TEST_MONGODB_URI || "mongodb://127.0.0.1:27019/?replicaSet=rs0";
        const dbName = (await getDb()).databaseName;
        const out = mkdtempSync(path.join(tmpdir(), "lic-invalid-expiry-"));
        const r = spawnSync("npx", ["tsx", "scripts/lic/usage-report.ts", "--db", dbName, "--uri", uri, "--out", path.join(out, "r"), "--yes"], { cwd: process.cwd(), encoding: "utf8", timeout: 120_000 });
        expect(r.status, `${r.stdout}\n${r.stderr}`).toBe(0);
        const warnings = `${r.stdout}\n${r.stderr}`.split("\n").filter((line) => line.startsWith("Warning:"));
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toContain("2 firm(s)");
        const json = JSON.parse(readFileSync(path.join(out, "r.json"), "utf8"));
        expect(json.firms.find((row: { name: string }) => row.name === "Text expiry").invalidExpiry).toBe("n/a");
        expect(readFileSync(path.join(out, "r.csv"), "utf8").split("\r\n")[0]).toContain(",expiry,invalidExpiry,");
    }, 130_000);
});
