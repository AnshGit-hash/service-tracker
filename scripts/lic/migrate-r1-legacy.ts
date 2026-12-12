/**
 * R1 Legacy migration (docs/ARCHITECTURE.md P2.8.1 step 3, T-120). Moves every existing firm onto its Legacy plan with
 * no change in behaviour. Safe by construction: dry run is the DEFAULT, it is idempotent, and it NEVER writes to `users`.
 *
 *   npx tsx scripts/lic/migrate-r1-legacy.ts --db <database> [--uri <mongodb uri>] [--out report.json]            dry run
 *   npx tsx scripts/lic/migrate-r1-legacy.ts --db <database> [--uri ...] --execute [--yes]                       writes
 *
 * `--db` is required (there is no default). The target host and database are printed and the operator must type the
 * database name to continue, unless `--yes` is given. The connection string comes from `--uri` or MONGODB_URI.
 *
 * What it does (everything is skipped when already done, so a second run changes nothing):
 *   1. Seeds the five plan templates (legacy-basic, legacy-advanced, basic, pro, enterprise) when missing.
 *   2. For each firm WITHOUT `entitlements`: writes `plan` (its Legacy template by tier) and the materialized `entitlements`
 *      (every module on, M18 = the firm's `enableWhatsApp`, the template's limits and lifecycle, `version: 1`).
 *      A firm that already has `entitlements` (custom overrides) is left exactly as it is.
 *   3. Seeds this month's `monthlyServiceRequests` counter from the real number of service requests created in the IST
 *      calendar month (decision D2), only when that counter does not exist yet.
 *   4. Records `firms.legacyExpiryDeactivation = { detectedAt, userIds }` for a firm whose expiry is past the old 5-day
 *      grace and whose users are all inactive. It only RECORDS; no user is changed and nobody is reactivated (D5).
 *   5. Writes one `migration.legacy` audit entry (actor `{ system: "migration" }`) for each firm it changed.
 * Service-center organisations are free tenants with no plan and are skipped.
 */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { MongoClient, ObjectId, type Db } from "mongodb";
import { businessTimezone, dateInZone, startOfDayInZone } from "@/lib/entitlements/lifecycle";
import { LEGACY_BASIC, SEED_TEMPLATES, builtInTemplate, legacyKeyFor } from "@/lib/entitlements/templates";
import type { PlanTemplate, PlanTemplateSeed } from "@/lib/models/plan.model";

const OLD_GRACE_DAYS = 5;
const DAY_MS = 86_400_000;

export interface FirmOutcome {
    id: string;
    name: string;
    templateKey: string;
    entitlementsWritten: boolean;
    alreadyMigrated: boolean;
    counterSeeded: number | null;
    deactivationRecorded: number | null;
}

export interface MigrationSummary {
    mode: "dry-run" | "execute";
    database: string;
    period: string;
    templatesCreated: string[];
    firmsSeen: number;
    serviceCentersSkipped: number;
    entitlementsWritten: number;
    alreadyMigrated: number;
    countersSeeded: number;
    deactivationsRecorded: number;
    auditEntries: number;
    firms: FirmOutcome[];
}

const nextPeriod = (period: string) => {
    const [year, month] = period.split("-").map(Number);
    return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, "0")}`;
};

/** Stored templates by key; in dry run, a missing one is represented by its built-in seed. */
async function ensureTemplates(db: Db, execute: boolean): Promise<{ created: string[]; templates: Map<string, PlanTemplateSeed & { _id?: ObjectId }> }> {
    const collection = db.collection<PlanTemplate>("planTemplates");
    const stored = new Map((await collection.find({}).toArray()).map((template) => [template.key, template]));
    const missing = SEED_TEMPLATES.filter((seed) => !stored.has(seed.key));
    if (execute && missing.length > 0) {
        await collection.createIndex({ key: 1 }, { unique: true });
        const now = new Date();
        await collection.bulkWrite(
            missing.map((seed) => ({ updateOne: { filter: { key: seed.key }, update: { $setOnInsert: { ...seed, createdAt: now, updatedAt: now } }, upsert: true } })),
            { ordered: false },
        );
        for (const template of await collection.find({ key: { $in: missing.map((seed) => seed.key) } }).toArray()) stored.set(template.key, template);
    }
    const templates = new Map<string, PlanTemplateSeed & { _id?: ObjectId }>(stored);
    for (const seed of missing) if (!templates.has(seed.key)) templates.set(seed.key, seed);
    return { created: missing.map((seed) => seed.key), templates };
}

/** The users of a firm when the old rule left all of them inactive after expiry + 5 days; otherwise null. Only reads. */
async function deactivatedByOldRule(db: Db, firmId: ObjectId, expiry: Date | null | undefined, now: Date): Promise<ObjectId[] | null> {
    // No expiry, or one that is not a real date (the app and the old rule both treat it as none), is never "expired".
    const expiresAt = expiry ? new Date(expiry).getTime() : NaN;
    if (Number.isNaN(expiresAt) || now.getTime() <= expiresAt + OLD_GRACE_DAYS * DAY_MS) return null;
    const users = await db.collection("users").find({ firmId }, { projection: { status: 1 } }).toArray();
    const inactive = users.filter((user) => user.status === "inactive");
    if (inactive.length === 0 || users.some((user) => user.status === "active")) return null;
    return inactive.map((user) => user._id);
}

export async function runMigration(db: Db, options: { execute: boolean; now?: Date }): Promise<MigrationSummary> {
    const [{ currentFirmValues }, { recordAudit }] = await Promise.all([import("@/lib/services/plan.service"), import("@/lib/services/entitlementAudit.service")]);
    const now = options.now ?? new Date();
    const period = dateInZone(now, businessTimezone()).slice(0, 7);
    const periodStart = startOfDayInZone(`${period}-01`);
    const periodEnd = startOfDayInZone(`${nextPeriod(period)}-01`);
    const { created, templates } = await ensureTemplates(db, options.execute);
    const auditContext = { actor: { system: "migration" as const }, requestIp: null, source: "script" as const };

    const summary: MigrationSummary = {
        mode: options.execute ? "execute" : "dry-run", database: db.databaseName, period, templatesCreated: created, firmsSeen: 0,
        serviceCentersSkipped: await db.collection("firms").countDocuments({ type: "service-center" }),
        entitlementsWritten: 0, alreadyMigrated: 0, countersSeeded: 0, deactivationsRecorded: 0, auditEntries: 0, firms: [],
    };
    if (options.execute) await db.collection("usageCounters").createIndex({ firmId: 1, resource: 1 });

    for await (const firm of db.collection("firms").find({ type: { $ne: "service-center" } }).sort({ _id: 1 })) {
        summary.firmsSeen++;
        const key = firm.plan?.templateKey ?? legacyKeyFor(firm as { subscriptionTier?: "basic" | "advanced" });
        const template: PlanTemplateSeed & { _id?: ObjectId } = templates.get(key) ?? templates.get(LEGACY_BASIC) ?? builtInTemplate(LEGACY_BASIC)!;
        const outcome: FirmOutcome = { id: String(firm._id), name: String(firm.name ?? ""), templateKey: template.key, entitlementsWritten: false, alreadyMigrated: !!firm.entitlements, counterSeeded: null, deactivationRecorded: null };

        // 2. plan + entitlements
        if (!firm.entitlements) {
            outcome.entitlementsWritten = true;
            if (options.execute) {
                const values = currentFirmValues(firm as never, template, now);
                const set: Record<string, unknown> = { entitlements: { modules: values.modules, limits: values.limits, lifecycle: values.lifecycle, overrides: values.overrides, version: 1, updatedAt: now } };
                if (!firm.plan && template._id) set.plan = { templateId: template._id, templateKey: template.key, templateVersion: template.version, appliedAt: now };
                const result = await db.collection("firms").updateOne({ _id: firm._id, entitlements: { $exists: false } }, { $set: set });
                outcome.entitlementsWritten = result.modifiedCount === 1;
            }
        }

        // 3. this month's counter, from real createdAt counts (D2); an existing counter is never touched
        const counterId = `${firm._id}:monthlyServiceRequests:${period}`;
        if (!(await db.collection("usageCounters").findOne({ _id: counterId as never }, { projection: { _id: 1 } }))) {
            const actual = await db.collection("serviceRequests").countDocuments({ firmId: firm._id, createdAt: { $gte: periodStart, $lt: periodEnd } });
            outcome.counterSeeded = actual;
            if (options.execute) {
                const result = await db.collection("usageCounters").updateOne(
                    { _id: counterId as never },
                    { $setOnInsert: { firmId: firm._id, resource: "monthlyServiceRequests", period, count: actual, updatedAt: now } },
                    { upsert: true },
                );
                if (result.upsertedCount !== 1) outcome.counterSeeded = null;
            }
        }

        // 4. record (never change) users deactivated by the old expiry rule
        if (!firm.legacyExpiryDeactivation) {
            const userIds = await deactivatedByOldRule(db, firm._id, firm.subscriptionExpiryDate, now);
            if (userIds) {
                outcome.deactivationRecorded = userIds.length;
                if (options.execute) {
                    const result = await db.collection("firms").updateOne({ _id: firm._id, legacyExpiryDeactivation: { $exists: false } }, { $set: { legacyExpiryDeactivation: { detectedAt: now, userIds } } });
                    if (result.modifiedCount !== 1) outcome.deactivationRecorded = null;
                }
            }
        }

        // 5. audit, only for a firm this run changed
        const changed = outcome.entitlementsWritten || outcome.counterSeeded !== null || outcome.deactivationRecorded !== null;
        if (outcome.entitlementsWritten) summary.entitlementsWritten++;
        if (outcome.alreadyMigrated) summary.alreadyMigrated++;
        if (outcome.counterSeeded !== null) summary.countersSeeded++;
        if (outcome.deactivationRecorded !== null) summary.deactivationsRecorded++;
        if (changed) {
            summary.auditEntries++;
            if (options.execute) {
                await recordAudit(auditContext, [{
                    firmId: firm._id, action: "migration.legacy", item: template.key,
                    before: { entitlements: false },
                    after: { templateKey: template.key, entitlementsWritten: outcome.entitlementsWritten, monthlyCounterSeed: outcome.counterSeeded, legacyExpiryDeactivationUsers: outcome.deactivationRecorded },
                    note: "R1 Legacy migration",
                }]);
            }
        }
        summary.firms.push(outcome);
    }
    return summary;
}

// ---------------------------------------------------------------------------------------------------------------------
// Command line
// ---------------------------------------------------------------------------------------------------------------------

export interface CliArgs {
    db?: string;
    uri?: string;
    out?: string;
    execute: boolean;
    yes: boolean;
}

/** `--dry-run` is accepted and is the default. `--execute` is the only way to write; both together are refused. */
export function parseArgs(argv: string[]): CliArgs {
    const args: CliArgs = { execute: false, yes: false };
    let dryRun = false;
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        const value = () => {
            const next = argv[++i];
            if (next === undefined || next.startsWith("--")) throw new Error(`${arg} needs a value.`);
            return next;
        };
        if (arg === "--db") args.db = value();
        else if (arg === "--uri") args.uri = value();
        else if (arg === "--out") args.out = value();
        else if (arg === "--execute") args.execute = true;
        else if (arg === "--dry-run") dryRun = true;
        else if (arg === "--yes") args.yes = true;
        else throw new Error(`Unknown option ${arg}.`);
    }
    if (dryRun && args.execute) throw new Error("--dry-run and --execute cannot be used together.");
    return args;
}

/** Host and database for the operator to check, without credentials. */
export function describeTarget(uri: string, db: string): string {
    const hosts = uri.replace(/^mongodb(\+srv)?:\/\//, "").replace(/^[^@/]*@/, "").split(/[/?]/)[0];
    return `host=${hosts} db=${db}`;
}

async function confirmTarget(target: string, db: string, execute: boolean, yes: boolean): Promise<void> {
    console.log(`Mode: ${execute ? "EXECUTE (writes)" : "dry run (no writes)"}\nTarget: ${target}`);
    if (yes) return;
    if (!process.stdin.isTTY) throw new Error("Confirmation needed: run in a terminal, or pass --yes.");
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question(`Type the database name (${db}) to continue: `);
    rl.close();
    if (answer.trim() !== db) throw new Error("Not confirmed. Nothing was changed.");
}

export async function main(argv: string[]): Promise<number> {
    const args = parseArgs(argv);
    if (!args.db) throw new Error("--db <database> is required (there is no default).");
    const uri = args.uri ?? process.env.MONGODB_URI;
    if (!uri) throw new Error("Give --uri or set MONGODB_URI.");
    await confirmTarget(describeTarget(uri, args.db), args.db, args.execute, args.yes);

    // `recordAudit` writes through lib/mongodb, which reads these at import: they point at the same database.
    process.env.MONGODB_URI = uri;
    process.env.MONGODB_DB = args.db;
    const client = await MongoClient.connect(uri);
    try {
        const summary = await runMigration(client.db(args.db), { execute: args.execute });
        const { firms, ...totals } = summary;
        console.log(JSON.stringify(totals, null, 2));
        for (const firm of firms.filter((f) => f.entitlementsWritten || f.counterSeeded !== null || f.deactivationRecorded !== null).slice(0, 20)) {
            console.log(`  ${firm.name} [${firm.templateKey}] entitlements=${firm.entitlementsWritten} counter=${firm.counterSeeded ?? "-"} deactivationRecorded=${firm.deactivationRecorded ?? "-"}`);
        }
        if (args.out) fs.writeFileSync(path.resolve(args.out), JSON.stringify(summary, null, 2));
        if (!args.execute) console.log("Dry run: nothing was written. Add --execute to apply.");
    } finally {
        await client.close();
    }
    return 0;
}

if (path.basename(process.argv[1] ?? "") === "migrate-r1-legacy.ts") {
    main(process.argv.slice(2)).then(
        (code) => process.exit(code),
        (error) => {
            console.error(`Refusing to run: ${error instanceof Error ? error.message : error}`);
            process.exit(2);
        },
    );
}
