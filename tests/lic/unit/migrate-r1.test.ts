import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ObjectId } from "mongodb";
import { beforeEach, describe, expect, it } from "vitest";
import { invalidateAll } from "@/lib/entitlements/cache";
import { evaluateGuard } from "@/lib/entitlements/guard";
import { getEntitlements } from "@/lib/entitlements/resolver";
import { SEED_TEMPLATES } from "@/lib/entitlements/templates";
import { MODULE_KEYS, type Requirement, type Role } from "@/lib/modules/registry";
import type { AuditContext } from "@/lib/services/entitlementAudit.service";
import { setFirmOverrides } from "@/lib/services/plan.service";
import { describeTarget, parseArgs as parseMigrationArgs, runMigration } from "../../../scripts/lic/migrate-r1-legacy";
import { buildUsageReport, compareReports, oldAccessState, parseArgs as parseReportArgs, toCsv } from "../../../scripts/lic/usage-report";
import { getDb, resetAll } from "../../ws/helpers";

const DAY = 86_400_000;
const NOW = new Date();
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY);
const ctx: AuditContext = { actor: { id: new ObjectId().toString(), name: "Raj", role: "masterAdmin" }, requestIp: null, source: "web" };
const root = join(__dirname, "../../..");

async function firm(name: string, extra: Record<string, unknown> = {}): Promise<ObjectId> {
    const db = await getDb();
    return (await db.collection("firms").insertOne({ name, type: "distributor", subscriptionTier: "basic", subscriptionStatus: "active", ...extra })).insertedId;
}
async function user(firmId: ObjectId, status: string, role = "employee") {
    const db = await getDb();
    return (await db.collection("users").insertOne({ firmId, role, status, name: `${role}-${new ObjectId()}`, email: `${new ObjectId()}@t.test`, password: "hash" })).insertedId;
}

/** Everything the scripts could touch, as plain data. */
async function snapshot() {
    const db = await getDb();
    const out: Record<string, unknown> = {};
    for (const { name } of await db.listCollections().toArray()) out[name] = await db.collection(name).find({}).sort({ _id: 1 }).toArray();
    return out;
}

let fixture: Record<string, ObjectId>;

beforeEach(async () => {
    await resetAll();
    invalidateAll();
    const db = await getDb();
    fixture = {
        basicWa: await firm("Basic WA", { enableWhatsApp: true }),
        advanced: await firm("Advanced", { subscriptionTier: "advanced", enableWhatsApp: false, subscriptionExpiryDate: new Date(NOW.getTime() + 60 * DAY) }),
        graceFirm: await firm("In grace", { subscriptionExpiryDate: daysAgo(2) }),
        pastGrace: await firm("Past grace", { subscriptionExpiryDate: daysAgo(10), subscriptionStatus: "inactive", monthlyRequestCount: 99 }),
        waOff: await firm("WA off", { enableWhatsApp: false }),
        custom: await firm("Custom"),
        pastGraceActiveUser: await firm("Past grace one active", { subscriptionExpiryDate: daysAgo(10) }),
    };
    // A firm that already carries its own entitlements before the migration.
    await setFirmOverrides(fixture.custom.toString(), { limits: { employees: 9 }, modules: { "mobile-app": false, "tally-billing": false } }, ctx);
    for (const id of [fixture.pastGrace]) {
        await user(id, "inactive", "firmAdmin");
        await user(id, "inactive");
    }
    await user(fixture.pastGraceActiveUser, "inactive");
    await user(fixture.pastGraceActiveUser, "active");
    await user(fixture.basicWa, "active", "firmAdmin");
    await db.collection("firms").insertOne({ name: "SC org", type: "service-center", subscriptionExpiryDate: daysAgo(400) });
    // Service requests: two this month, one last month; the stored counter is stale.
    const thisMonth = new Date();
    const lastMonth = new Date(thisMonth.getFullYear(), thisMonth.getMonth() - 1, 15);
    await db.collection("serviceRequests").insertMany([
        { firmId: fixture.pastGrace, createdAt: thisMonth, rmaSlipUrl: "https://x/a.pdf" },
        { firmId: fixture.pastGrace, createdAt: thisMonth, rmaSlipUrl: "" },
        { firmId: fixture.pastGrace, createdAt: lastMonth },
    ]);
    invalidateAll();
});

const REQUIREMENTS: (Requirement | null)[] = [null, "service-requests", "whatsapp-notifications", "tally-billing", "transport-challans", "customer-portal", { anyOf: ["on-site", "installation"] }];
const ROLES: (Role | undefined)[] = [undefined, "employee", "engineer", "branchManager"];

/** What the guard says about a firm for a spread of routes, roles, methods and clients. */
async function decisions(firmId: ObjectId) {
    invalidateAll();
    const ent = await getEntitlements(firmId.toString());
    const matrix: Record<string, string> = {};
    for (const requirement of REQUIREMENTS) {
        for (const role of ROLES) {
            for (const method of ["GET", "POST"]) {
                for (const mobileClient of [false, true]) {
                    const refusal = evaluateGuard({ ent, role, requirement, method, mobileClient });
                    matrix[`${JSON.stringify(requirement)}|${role}|${method}|${mobileClient}`] = refusal ? `${refusal.status} ${refusal.code}` : "allow";
                }
            }
        }
    }
    return { modules: ent.modules, limits: ent.limits, access: ent.access, matrix };
}

describe("migrate-r1-legacy", () => {
    it("dry run is the default and writes nothing", async () => {
        const db = await getDb();
        await db.collection("planTemplates").deleteMany({});
        const before = await snapshot();
        const summary = await runMigration(db, { execute: false, now: NOW });
        expect(summary.mode).toBe("dry-run");
        expect(summary).toMatchObject({ firmsSeen: 7, serviceCentersSkipped: 1, entitlementsWritten: 6, alreadyMigrated: 1 });
        expect(summary.templatesCreated).toEqual(SEED_TEMPLATES.map((t) => t.key));
        expect(await snapshot()).toEqual(before);
        expect(parseMigrationArgs(["--db", "x"]).execute).toBe(false);
        expect(parseMigrationArgs(["--db", "x", "--dry-run"]).execute).toBe(false);
        expect(() => parseMigrationArgs(["--dry-run", "--execute"])).toThrow();
    });

    it("guard decisions are identical before and after, for every representative firm", async () => {
        const names = Object.keys(fixture);
        const before = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await decisions(fixture[n])])));
        const summary = await runMigration(await getDb(), { execute: true, now: NOW });
        expect(summary.entitlementsWritten).toBe(6);
        const after = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await decisions(fixture[n])])));
        expect(after).toEqual(before);
        // The fixture really exercises the differences: read-only and WhatsApp on/off.
        expect(after.pastGrace.access.state).toBe("readOnly");
        expect(after.basicWa.modules["whatsapp-notifications"]).toBe(true);
        expect(after.waOff.modules["whatsapp-notifications"]).toBe(false);
        expect(after.custom.limits.employees).toBe(9);
        expect(after.custom.modules["mobile-app"]).toBe(false);
        expect(after.advanced.limits.monthlyServiceRequests).toBe(200);
    });

    it("writes plan and entitlements per tier, M18 = enableWhatsApp, and leaves a firm with its own entitlements alone", async () => {
        const db = await getDb();
        const customBefore = await db.collection("firms").findOne({ _id: fixture.custom });
        await runMigration(db, { execute: true, now: NOW });
        const basic = await db.collection("firms").findOne({ _id: fixture.waOff });
        const advanced = await db.collection("firms").findOne({ _id: fixture.advanced });
        expect(basic?.plan.templateKey).toBe("legacy-basic");
        expect(advanced?.plan.templateKey).toBe("legacy-advanced");
        expect(basic?.entitlements).toMatchObject({ version: 1, limits: { employees: 2, monthlyServiceRequests: 100 }, lifecycle: { graceDays: 5, readOnlyDays: 30 } });
        expect(basic?.entitlements.modules["whatsapp-notifications"]).toBe(false);
        expect(basic?.entitlements.modules["service-requests"]).toBe(true);
        expect(MODULE_KEYS.filter((k) => basic?.entitlements.modules[k]).length).toBe(19);
        expect((await db.collection("firms").findOne({ _id: fixture.basicWa }))?.entitlements.modules["whatsapp-notifications"]).toBe(true);
        expect(await db.collection("firms").findOne({ _id: fixture.custom })).toEqual(customBefore);
        expect(await db.collection("planTemplates").countDocuments()).toBe(5);
        const sc = await db.collection("firms").findOne({ name: "SC org" });
        expect(sc?.plan).toBeUndefined();
        expect(sc?.entitlements).toBeUndefined();
    });

    it("seeds this month's counter from real createdAt counts, not the stale stored count", async () => {
        const db = await getDb();
        await runMigration(db, { execute: true, now: NOW });
        const period = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit" }).format(NOW).slice(0, 7);
        const counter = await db.collection("usageCounters").findOne({ _id: `${fixture.pastGrace}:monthlyServiceRequests:${period}` as never });
        expect(counter).toMatchObject({ count: 2, resource: "monthlyServiceRequests", period });
        expect((await db.collection("usageCounters").findOne({ _id: `${fixture.waOff}:monthlyServiceRequests:${period}` as never }))?.count).toBe(0);
        // A live counter is never overwritten.
        await db.collection("usageCounters").updateOne({ _id: `${fixture.pastGrace}:monthlyServiceRequests:${period}` as never }, { $set: { count: 7 } });
        await runMigration(db, { execute: true, now: NOW });
        expect((await db.collection("usageCounters").findOne({ _id: `${fixture.pastGrace}:monthlyServiceRequests:${period}` as never }))?.count).toBe(7);
    });

    it("records legacyExpiryDeactivation only for firms past grace whose users are all inactive", async () => {
        const db = await getDb();
        await runMigration(db, { execute: true, now: NOW });
        const recorded = await db.collection("firms").findOne({ _id: fixture.pastGrace });
        expect(recorded?.legacyExpiryDeactivation.userIds).toHaveLength(2);
        const users = await db.collection("users").find({ firmId: fixture.pastGrace }).toArray();
        expect(users.every((u) => u.status === "inactive")).toBe(true);
        for (const name of ["pastGraceActiveUser", "graceFirm", "basicWa", "waOff"]) {
            expect((await db.collection("firms").findOne({ _id: fixture[name] }))?.legacyExpiryDeactivation, name).toBeUndefined();
        }
    });

    it("writes one migration.legacy audit entry per changed firm with the system actor", async () => {
        const db = await getDb();
        const summary = await runMigration(db, { execute: true, now: NOW });
        const entries = await db.collection("entitlementAudit").find({ action: "migration.legacy" }).toArray();
        expect(entries).toHaveLength(summary.auditEntries);
        const perFirm = new Map<string, number>();
        for (const entry of entries) perFirm.set(String(entry.firmId), (perFirm.get(String(entry.firmId)) ?? 0) + 1);
        expect([...perFirm.values()].every((n) => n === 1)).toBe(true);
        expect(perFirm.has(String(fixture.waOff))).toBe(true);
        expect(entries[0]).toMatchObject({ actor: { system: "migration" }, source: "script", note: "R1 Legacy migration" });
        const { listAudit } = await import("@/lib/services/entitlementAudit.service");
        expect((await listAudit({ action: "migration.legacy" })).items[0].actor).toEqual({ id: null, name: "system:migration", role: "system" });
    });

    it("is idempotent: a second run changes nothing", async () => {
        const db = await getDb();
        await runMigration(db, { execute: true, now: NOW });
        const after = await snapshot();
        const second = await runMigration(db, { execute: true, now: NOW });
        expect(second).toMatchObject({ entitlementsWritten: 0, countersSeeded: 0, deactivationsRecorded: 0, auditEntries: 0, templatesCreated: [] });
        expect(await snapshot()).toEqual(after);
    });

    it("never writes to users", async () => {
        const db = await getDb();
        const before = await db.collection("users").find({}).sort({ _id: 1 }).toArray();
        await runMigration(db, { execute: true, now: NOW });
        await runMigration(db, { execute: true, now: NOW });
        expect(await db.collection("users").find({}).sort({ _id: 1 }).toArray()).toEqual(before);
        for (const file of ["scripts/lic/migrate-r1-legacy.ts", "scripts/lic/usage-report.ts"]) {
            expect(readFileSync(join(root, file), "utf8"), file).not.toMatch(/collection(?:<[^>]*>)?\(\s*["']users["']\s*\)\s*\.(updateOne|updateMany|replaceOne|findOneAndUpdate|findOneAndReplace|bulkWrite|insertOne|insertMany|deleteOne|deleteMany|drop)/);
        }
    });

    it("needs --db, prints credential-free target text and rejects unknown options", () => {
        expect(parseMigrationArgs([]).db).toBeUndefined();
        expect(describeTarget("mongodb://user:secret@db.example.com:27017/?replicaSet=rs0", "smart")).toBe("host=db.example.com:27017 db=smart");
        expect(describeTarget("mongodb+srv://user:secret@cluster.example.net/x", "smart")).not.toContain("secret");
        expect(() => parseMigrationArgs(["--wat"])).toThrow();
        expect(() => parseMigrationArgs(["--db"])).toThrow();
    });
});

describe("usage-report", () => {
    it("is read-only and reports the P2.8.1 columns", async () => {
        const before = await snapshot();
        const db = await getDb();
        const report = await buildUsageReport(db, { now: NOW });
        expect(await snapshot()).toEqual(before);
        expect(report.skipped.serviceCenterOrganisations).toBe(1);
        expect(report.firms).toHaveLength(7);
        const row = report.firms.find((f) => f.name === "Past grace")!;
        expect(row).toMatchObject({
            tier: "basic", templateKey: "legacy-basic", migrated: false, oldAccessState: "blocked", newAccessState: "readOnly",
            monthlyRequestsStored: 99, monthlyRequestsActual: 2, monthlyRequestsDifference: 97,
            usersTotal: 2, usersInactive: 2, inactiveUsersWhileExpired: 2, employees: 1, storageAccountedBytes: 0,
        });
        expect(row.modulesWithData).toEqual(["service-requests", "employees"]);
        expect(row.storageEstimatedBytes).toBe(1 * 150 * 1024);
        expect(row.modulesOn).toHaveLength(19);
        expect(report.firms.find((f) => f.name === "Custom")).toMatchObject({ migrated: true });
        expect(report.firms.find((f) => f.name === "In grace")).toMatchObject({ oldAccessState: "grace", newAccessState: "grace" });
        expect(oldAccessState(null, NOW)).toBe("active");
    });

    it("counts accounted storage from fileObjects and honours the assumed PDF size", async () => {
        const db = await getDb();
        await db.collection("fileObjects").insertOne({ _id: "k1" as never, firmId: fixture.basicWa, bytes: 5000, kind: "upload", createdAt: NOW });
        const report = await buildUsageReport(db, { now: NOW, assumedPdfKb: 10 });
        expect(report.firms.find((f) => f.name === "Basic WA")?.storageAccountedBytes).toBe(5000);
        expect(report.firms.find((f) => f.name === "Past grace")?.storageEstimatedBytes).toBe(10 * 1024);
    });

    it("--compare shows no difference in visible modules or counts before and after the migration", async () => {
        const db = await getDb();
        const beforeReport = await buildUsageReport(db, { now: NOW });
        await runMigration(db, { execute: true, now: NOW });
        invalidateAll();
        const afterReport = await buildUsageReport(db, { now: NOW });
        const diff = compareReports(JSON.parse(JSON.stringify(beforeReport)), JSON.parse(JSON.stringify(afterReport)));
        expect(diff.changed).toEqual([]);
        expect(diff.added).toEqual([]);
        expect(diff.removed).toEqual([]);
    });

    it("--compare lists what differs", async () => {
        const db = await getDb();
        const a = JSON.parse(JSON.stringify(await buildUsageReport(db, { now: NOW })));
        await setFirmOverrides(fixture.waOff.toString(), { modules: { reports: false } }, ctx);
        await db.collection("products").insertOne({ firmId: fixture.waOff, name: "P" });
        const b = JSON.parse(JSON.stringify(await buildUsageReport(db, { now: NOW })));
        const diff = compareReports(a, b);
        expect(diff.changed).toHaveLength(1);
        expect(Object.keys(diff.changed[0].fields).sort()).toEqual(["modulesOn", "modulesWithData", "products"]);
    });

    it("writes CSV safely and needs --db and --out", () => {
        expect(toCsv(["name", "list"], [{ name: "=cmd|x", list: ["a", "b"] }, { name: 'Q "q", Ltd', list: [] }])).toBe("name,list\r\n'=cmd|x,a|b\r\n\"Q \"\"q\"\", Ltd\",\r\n");
        expect(parseReportArgs(["--compare", "a.json", "b.json"]).compare).toEqual(["a.json", "b.json"]);
        expect(() => parseReportArgs(["--compare", "a.json"])).toThrow();
    });
});
