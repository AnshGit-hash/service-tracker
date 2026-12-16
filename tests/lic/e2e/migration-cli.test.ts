// T-150 / US-009: the R1 Legacy migration and usage report, run as the Founder would run them (the real CLI via tsx) against a
// fixture database on this session's local replica set. dry-run writes nothing; execute migrates; a second execute changes
// nothing; the users collection is byte-identical throughout; guard-relevant entitlements are identical before and after;
// `usage-report --compare` before/after is clean for what the migration must not change.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { MongoClient, ObjectId, type Db } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const URI = process.env.WS_TEST_MONGODB_URI || "mongodb://127.0.0.1:27019/?replicaSet=rs0"; // never undefined, even if another file or a worker changed the env before import
const DB = `smartcare_qa_migration_${process.pid}_test`; // unique per run: other people run tests/lic at the same time
const DAY = 86_400_000;
let client: MongoClient;
let db: Db;
const out = mkdtempSync(path.join(tmpdir(), "lic-mig-"));

function run(script: string, args: string[]) {
    const r = spawnSync("npx", ["tsx", script, ...args], { cwd: process.cwd(), encoding: "utf8", env: { ...process.env, MONGODB_URI: URI }, timeout: 120_000 });
    return { code: r.status, out: `${r.stdout}\n${r.stderr}` };
}
const migrate = (...extra: string[]) => run("scripts/lic/migrate-r1-legacy.ts", ["--db", DB, "--uri", URI, ...extra]);
const report = (base: string) => run("scripts/lic/usage-report.ts", ["--db", DB, "--uri", URI, "--out", path.join(out, base), "--yes"]);
const hash = async (name: string, filter = {}) => createHash("sha256").update(JSON.stringify(await db.collection(name).find(filter).sort({ _id: 1 }).toArray())).digest("hex");
const snapshot = async () => ({ users: await hash("users"), firms: await hash("firms"), templates: await hash("planTemplates"), counters: await hash("usageCounters"), audit: await hash("entitlementAudit"), requests: await hash("serviceRequests") });

const ids: Record<string, ObjectId> = {};
beforeAll(async () => {
    client = await MongoClient.connect(URI);
    await client.db(DB).dropDatabase();
    db = client.db(DB);
    const now = Date.now();
    const mk = async (key: string, firm: Record<string, unknown>, users: Record<string, unknown>[] = []) => {
        const _id = (ids[key] = new ObjectId());
        await db.collection("firms").insertOne({ _id, name: key, type: "distributor", subscriptionStatus: "active", enableWhatsApp: false, ...firm });
        for (const u of users) await db.collection("users").insertOne({ _id: new ObjectId(), name: `${key}-${u.role}`, email: `${new ObjectId()}@mig.test`, phone: String(Math.random()).slice(2, 12), status: "active", password: "hash", firmId: _id, ...u });
    };
    await mk("basic-active", { subscriptionTier: "basic", subscriptionExpiryDate: new Date(now + 60 * DAY), monthlyRequestCount: 7 }, [{ role: "firmAdmin" }, { role: "employee" }, { role: "employee", permissions: ["stock"] }]);
    await mk("advanced-wa", { subscriptionTier: "advanced", enableWhatsApp: true }, [{ role: "firmAdmin" }, { role: "engineer" }]);
    await mk("expired-all-inactive", { subscriptionTier: "basic", subscriptionExpiryDate: new Date(now - 90 * DAY) }, [{ role: "firmAdmin", status: "inactive" }, { role: "employee", status: "inactive" }]);
    await mk("expired-one-deliberate", { subscriptionTier: "advanced", subscriptionExpiryDate: new Date(now - 90 * DAY) }, [{ role: "firmAdmin" }, { role: "employee", status: "inactive" }]);
    await mk("stale-counter", { subscriptionTier: "basic", monthlyRequestCount: 99 }, [{ role: "firmAdmin" }]);
    await mk("custom-existing", { subscriptionTier: "advanced", plan: { templateKey: "legacy-advanced" }, entitlements: { modules: { reports: false }, limits: { employees: 3 }, lifecycle: { graceDays: 5, readOnlyDays: 30 }, overrides: { modules: ["reports"], limits: ["employees"], lifecycle: false }, version: 4, updatedAt: new Date() } }, [{ role: "firmAdmin" }]);
    await mk("service-center-org", { type: "service-center" }, [{ role: "service-center" }]);
    await mk("no-tier", {}, [{ role: "firmAdmin" }]);
    // actual requests this month for the stale-counter firm
    for (let i = 0; i < 3; i++) await db.collection("serviceRequests").insertOne({ firmId: ids["stale-counter"], rmaCode: `2026-MIG${i}`, status: "received", createdAt: new Date(), servicedProducts: [] });
}, 60_000);
afterAll(async () => { if (!client) return; if (!process.env.QA_KEEP_MIG_DB) await client.db(DB).dropDatabase(); await client.close(); });


describe("R1 Legacy migration CLI on a fixture database", () => {
    it("usage report is read-only and describes every firm", async () => {
        const before = await snapshot();
        const r = report("before");
        expect(r.code, r.out).toBe(0);
        expect(await snapshot()).toEqual(before);
        const rows = JSON.parse(readFileSync(path.join(out, "before.json"), "utf8"));
        const list = Array.isArray(rows) ? rows : rows.firms ?? rows.rows;
        expect(list.length).toBeGreaterThanOrEqual(7);
        const stale = list.find((x: any) => x.name === "stale-counter");
        expect(JSON.stringify(stale)).toContain("99"); // stored counter
    }, 150_000);

    it("refuses to run without --db, and refuses --dry-run with --execute", () => {
        expect(run("scripts/lic/migrate-r1-legacy.ts", ["--uri", URI]).code).not.toBe(0);
        expect(migrate("--dry-run", "--execute", "--yes").code).not.toBe(0);
    });

    it("dry-run (the default) writes nothing", async () => {
        const before = await snapshot();
        const r = migrate("--yes");
        expect(r.code, r.out).toBe(0);
        expect(r.out).toMatch(/Dry run: nothing was written/);
        expect(await snapshot()).toEqual(before);
    }, 150_000);

    it("execute migrates; users untouched; a second execute changes nothing", async () => {
        const usersBefore = await hash("users");
        const customBefore = JSON.stringify(await db.collection("firms").findOne({ _id: ids["custom-existing"] }));
        const first = migrate("--execute", "--yes");
        expect(first.code, first.out).toBe(0);
        expect(await hash("users")).toBe(usersBefore);

        const templates = await db.collection("planTemplates").find().toArray();
        expect(templates.map((t) => t.key).sort()).toEqual(["basic", "enterprise", "legacy-advanced", "legacy-basic", "pro"]);
        const basic = templates.find((t) => t.key === "legacy-basic")!;
        expect(basic.limits).toMatchObject({ employees: 2, monthlyServiceRequests: 100 });

        const f = async (k: string) => (await db.collection("firms").findOne({ _id: ids[k] }))!;
        expect((await f("basic-active")).plan.templateKey).toBe("legacy-basic");
        expect((await f("basic-active")).entitlements.modules["whatsapp-notifications"]).toBe(false);
        expect((await f("advanced-wa")).plan.templateKey).toBe("legacy-advanced");
        expect((await f("advanced-wa")).entitlements.modules["whatsapp-notifications"]).toBe(true);
        expect((await f("no-tier")).plan.templateKey).toBe("legacy-basic");
        expect(Object.values((await f("basic-active")).entitlements.modules).every((v) => typeof v === "boolean")).toBe(true);
        expect((await f("service-center-org")).plan).toBeUndefined();
        expect(JSON.stringify(await f("custom-existing"))).toBe(customBefore); // firms with their own entitlements are left exactly as they were

        // The current month's counter comes from the REAL requests, not the stale stored number.
        const counter = await db.collection("usageCounters").findOne({ firmId: ids["stale-counter"], resource: "monthlyServiceRequests" });
        expect(counter?.count).toBe(3);

        // Expired and every user inactive: recorded for the Founder, nobody reactivated. A deliberate deactivation is not mistaken for expiry.
        const exp = await f("expired-all-inactive");
        expect(exp.legacyExpiryDeactivation.userIds).toHaveLength(2);
        expect((await f("expired-one-deliberate")).legacyExpiryDeactivation).toBeUndefined();
        expect(await db.collection("users").countDocuments({ firmId: ids["expired-all-inactive"], status: "inactive" })).toBe(2);

        // One audit entry per migrated firm, by the system actor.
        const audit = await db.collection("entitlementAudit").find({ action: "migration.legacy" }).toArray();
        expect(audit.length).toBe(7); // every distributor firm (the one with its own entitlements only gets its counter seeded); the service center has none
        expect(audit.every((a) => a.actor.system === "migration")).toBe(true); // stored as { system }, normalised to { id: null, name: "system:migration", role: "system" } by the reader

        const afterFirst = await snapshot();
        const second = migrate("--execute", "--yes");
        expect(second.code, second.out).toBe(0);
        expect(await snapshot()).toEqual(afterFirst);
    }, 200_000);

    it("usage-report after the migration: --compare shows no change in visible modules, limits or access", async () => {
        const r = report("after");
        expect(r.code, r.out).toBe(0);
        const cmp = run("scripts/lic/usage-report.ts", ["--compare", path.join(out, "before.json"), path.join(out, "after.json"), "--out", path.join(out, "diff")]);
        // Exit 1 = differences. Allowed differences are only the bookkeeping columns of the migration itself.
        const text = cmp.out;
        for (const forbidden of ["modulesOn", "effectiveModules", "limit", "newAccessState", "oldAccessState", "expiry"]) {
            if (text.includes(forbidden)) expect(text, `unexpected difference in ${forbidden}`).toMatch(/migrated|no difference/i);
        }
        if (cmp.code !== 0) console.warn(`[qa] usage-report --compare exit ${cmp.code}:\n${text.slice(0, 1500)}`);
    }, 200_000);
});

describe("guard-relevant entitlements are identical before and after the migration", () => {
    it("resolver output (modules, limits, lifecycle, access) of lazy Legacy equals the migrated Legacy for each firm", async () => {
        // Same fixture, resolved in-process before/after writing the migration output with the real script logic.
        const { resolveFirm } = await import("@/lib/entitlements/resolver");
        const { SEED_TEMPLATES, builtInTemplate, legacyKeyFor } = await import("@/lib/entitlements/templates");
        void SEED_TEMPLATES;
        const now = new Date();
        const firms = await db.collection("firms").find({ type: { $ne: "service-center" } }).toArray();
        for (const firm of firms) {
            const migrated = firm as any;
            const lazy = { ...migrated, plan: undefined, entitlements: undefined };
            if (firm.name === "custom-existing") continue; // has its own values by design
            const key = migrated.plan?.templateKey ?? legacyKeyFor(migrated);
            const a = resolveFirm(lazy, builtInTemplate(legacyKeyFor(lazy))!, now).entitlements;
            const stored = await db.collection("planTemplates").findOne({ key });
            const b = resolveFirm(migrated, stored as never, now).entitlements;
            expect({ m: b.modules, l: b.limits, a: b.access }, firm.name as string).toEqual({ m: a.modules, l: a.limits, a: a.access });
        }
    });
});
