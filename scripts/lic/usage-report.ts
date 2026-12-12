/**
 * Pre-release usage report (docs/ARCHITECTURE.md P2.8.1 step 1, T-120). STRICTLY READ-ONLY: it only runs find/aggregate/count.
 *
 * Report (one row per distributor firm; service-center organisations have no plan and are listed in `skipped`):
 *   MONGODB_URI=... npx tsx scripts/lic/usage-report.ts --db <database> --out <path/base> [--yes] [--assumed-pdf-kb 150]
 *       writes <path/base>.json and <path/base>.csv
 * Compare two runs (for example before and after the migration, PRD success metric 2):
 *   npx tsx scripts/lic/usage-report.ts --compare a.json b.json [--out <path/base>]
 *       prints the differences, writes them to <base>.json / <base>.csv when --out is given, exits 1 when anything differs.
 *
 * `--db` is required (there is no default), the target host and database are printed, and the operator must confirm
 * (type the database name) unless `--yes` is given. The connection string comes from `--uri` or MONGODB_URI.
 *
 * Columns: tier, expiry, access state under the old rule and under the new one, modules that hold data, effective modules
 * on, counts per limit, monthly service requests stored (`firms.monthlyRequestCount`) versus actual (IST calendar month),
 * users inactive while the firm is expired, and storage. Storage is two columns: `storageAccountedBytes` (the `fileObjects`
 * register, empty before R1) and `storageEstimatedBytes`, a best-effort estimate of legacy stored PDFs (documents that carry
 * a PDF url x `--assumed-pdf-kb`). The estimate is a report column only; nothing is written anywhere.
 *
 * A firm whose `subscriptionExpiryDate` is not a real date (for example "n/a") is reported like any other, with `expiry` empty
 * and `invalidExpiry` holding the stored value, exactly as the running app treats it: no expiry (lifecycle.ts). The count is
 * printed as a warning. Reports made before this column existed compare cleanly with new ones.
 */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { MongoClient, type Db, type Document } from "mongodb";
import { businessTimezone, dateInZone, startOfDayInZone } from "@/lib/entitlements/lifecycle";
import { LEGACY_BASIC, builtInTemplate, legacyKeyFor } from "@/lib/entitlements/templates";
import type { PlanTemplateSeed } from "@/lib/models/plan.model";
import { MODULE_KEYS, type ModuleKey } from "@/lib/modules/registry";

const OLD_GRACE_DAYS = 5;
const DAY_MS = 86_400_000;

export interface UsageRow {
    id: string;
    name: string;
    tier: string;
    templateKey: string;
    migrated: boolean;
    expiry: string | null;
    /** The stored value when `subscriptionExpiryDate` is not a real date (the firm is then treated as having no expiry), else null. */
    invalidExpiry: string | null;
    oldAccessState: "active" | "grace" | "blocked";
    newAccessState: string;
    modulesWithData: string[];
    modulesOn: string[];
    employees: number;
    engineers: number;
    products: number;
    branches: number;
    monthlyRequestsStored: number | null;
    monthlyRequestsActual: number;
    monthlyRequestsDifference: number | null;
    usersTotal: number;
    usersInactive: number;
    inactiveUsersWhileExpired: number;
    whatsappOn: boolean;
    storageAccountedBytes: number;
    storageEstimatedBytes: number;
}

export interface UsageReport {
    generatedAt: string;
    database: string;
    period: string;
    assumedPdfBytes: number;
    skipped: { serviceCenterOrganisations: number };
    firms: UsageRow[];
}

/** Collections that hold a module's own data, counted per firm. A module that is not listed holds none (reports, tracking, mobile). */
const MODULE_DATA: Partial<Record<ModuleKey, { collection: string; match?: Document }[]>> = {
    "service-requests": [{ collection: "serviceRequests" }],
    "customer-portal": [{ collection: "preServiceRequests" }],
    "on-site": [{ collection: "onSiteRequests" }],
    engineers: [{ collection: "users", match: { role: "engineer" } }],
    branches: [{ collection: "onSiteBranches" }],
    products: [{ collection: "products" }],
    companies: [{ collection: "companies" }],
    stock: [{ collection: "replacementStock" }, { collection: "directStockBills" }],
    installation: [{ collection: "installations" }],
    "service-centers": [{ collection: "service_contacts" }],
    "transport-challans": [{ collection: "transportChallans" }],
    contacts: [{ collection: "contacts" }],
    "deleted-logs": [{ collection: "deletedServiceRequests" }],
    "serial-anchors": [{ collection: "serialPurchaseAnchors" }],
    employees: [{ collection: "users", match: { role: "employee" } }],
};

/** Fields that hold the url of a stored PDF, for the legacy storage estimate. */
const PDF_FIELDS: { collection: string; fields: string[] }[] = [
    { collection: "serviceRequests", fields: ["rmaSlipUrl", "finalChallanUrl"] },
    { collection: "transportChallans", fields: ["pdfUrl"] },
    { collection: "directStockBills", fields: ["invoiceUrl", "directBillInvoiceUrl"] },
    { collection: "onSiteRequests", fields: ["completionReportUrl", "fsrUrl"] },
    { collection: "transactions", fields: ["receiptUrl"] },
];

/** The firm's expiry as the app reads it (lifecycle.ts): empty or not a real date = no expiry, and the unreadable value is kept for the report. */
export function readExpiry(raw: unknown): { expiry: Date | null; invalidExpiry: string | null } {
    if (!raw) return { expiry: null, invalidExpiry: null };
    const expiry = raw instanceof Date ? raw : new Date(raw as string);
    if (!Number.isNaN(expiry.getTime())) return { expiry, invalidExpiry: null };
    return { expiry: null, invalidExpiry: typeof raw === "object" && !(raw instanceof Date) ? JSON.stringify(raw) : String(raw) };
}

/** The rule before R1: no expiry = active; past expiry = grace for 5 days; after that blocked (and users deactivated at login). */
export function oldAccessState(expiry: Date | null | undefined, now: Date): UsageRow["oldAccessState"] {
    if (!expiry) return "active";
    const e = new Date(expiry);
    if (now <= e) return "active";
    return now <= new Date(e.getTime() + OLD_GRACE_DAYS * DAY_MS) ? "grace" : "blocked";
}

type Counts = Map<string, number>;

/** `firmId -> count` of one collection in one pass. */
async function countByFirm(db: Db, collection: string, match: Document = {}): Promise<Counts> {
    const rows = await db.collection(collection).aggregate<{ _id: unknown; n: number }>([{ $match: { ...match, firmId: { $ne: null } } }, { $group: { _id: "$firmId", n: { $sum: 1 } } }]).toArray();
    return new Map(rows.map((row) => [String(row._id), row.n]));
}

const nonEmpty = (field: string): Document => ({ [field]: { $type: "string", $ne: "" } });

async function pdfCountByFirm(db: Db): Promise<Counts> {
    const total: Counts = new Map();
    for (const { collection, fields } of PDF_FIELDS) {
        for (const field of fields) {
            for (const [firmId, n] of await countByFirm(db, collection, nonEmpty(field))) total.set(firmId, (total.get(firmId) ?? 0) + n);
        }
    }
    return total;
}

async function storageAccountedByFirm(db: Db): Promise<Counts> {
    const rows = await db.collection("fileObjects").aggregate<{ _id: unknown; bytes: number }>([{ $group: { _id: "$firmId", bytes: { $sum: "$bytes" } } }]).toArray();
    return new Map(rows.map((row) => [String(row._id), row.bytes]));
}

async function templatesByKey(db: Db): Promise<Map<string, PlanTemplateSeed>> {
    const stored = await db.collection<PlanTemplateSeed>("planTemplates").find({}).toArray();
    return new Map(stored.map((template) => [template.key, template]));
}

/** Builds the report. Only reads. */
export async function buildUsageReport(db: Db, options: { now?: Date; assumedPdfKb?: number } = {}): Promise<UsageReport> {
    const { resolveFirm } = await import("@/lib/entitlements/resolver");
    const now = options.now ?? new Date();
    const assumedPdfBytes = Math.round((options.assumedPdfKb ?? 150) * 1024);
    const period = dateInZone(now, businessTimezone()).slice(0, 7);
    const [year, month] = period.split("-").map(Number);
    const next = month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, "0")}`;

    const [templates, serviceCenters, firmDocs] = await Promise.all([
        templatesByKey(db),
        db.collection("firms").countDocuments({ type: "service-center" }),
        db.collection("firms").find({ type: { $ne: "service-center" } }).sort({ name: 1 }).toArray(),
    ]);

    const moduleCounts = new Map<ModuleKey, Counts[]>();
    for (const key of MODULE_KEYS) {
        const sources = MODULE_DATA[key] ?? [];
        moduleCounts.set(key, await Promise.all(sources.map((source) => countByFirm(db, source.collection, source.match))));
    }
    const [employees, engineers, products, branches, monthly, usersTotal, usersInactive, accounted, pdfs] = await Promise.all([
        countByFirm(db, "users", { role: "employee", status: { $ne: "rejected" } }),
        countByFirm(db, "users", { role: "engineer" }),
        countByFirm(db, "products"),
        countByFirm(db, "onSiteBranches"),
        countByFirm(db, "serviceRequests", { createdAt: { $gte: startOfDayInZone(`${period}-01`), $lt: startOfDayInZone(`${next}-01`) } }),
        countByFirm(db, "users"),
        countByFirm(db, "users", { status: "inactive" }),
        storageAccountedByFirm(db),
        pdfCountByFirm(db),
    ]);

    const firms = firmDocs.map<UsageRow>((doc) => {
        const id = String(doc._id);
        const key = doc.plan?.templateKey ?? legacyKeyFor(doc as { subscriptionTier?: "basic" | "advanced" });
        const template = templates.get(key) ?? builtInTemplate(key) ?? builtInTemplate(LEGACY_BASIC)!;
        const { entitlements } = resolveFirm(doc as never, template, now);
        const { expiry, invalidExpiry } = readExpiry(doc.subscriptionExpiryDate);
        const monthlyActual = monthly.get(id) ?? 0;
        const stored = typeof doc.monthlyRequestCount === "number" ? doc.monthlyRequestCount : null;
        const inactive = usersInactive.get(id) ?? 0;
        return {
            id,
            name: String(doc.name ?? ""),
            tier: doc.subscriptionTier === "advanced" ? "advanced" : "basic",
            templateKey: template.key,
            migrated: !!doc.entitlements,
            expiry: expiry ? dateInZone(expiry, businessTimezone()) : null,
            invalidExpiry,
            oldAccessState: oldAccessState(expiry, now),
            newAccessState: entitlements.access.state,
            modulesWithData: MODULE_KEYS.filter((module) => (moduleCounts.get(module) ?? []).some((counts) => (counts.get(id) ?? 0) > 0)),
            modulesOn: MODULE_KEYS.filter((module) => entitlements.modules[module]),
            employees: employees.get(id) ?? 0,
            engineers: engineers.get(id) ?? 0,
            products: products.get(id) ?? 0,
            branches: branches.get(id) ?? 0,
            monthlyRequestsStored: stored,
            monthlyRequestsActual: monthlyActual,
            monthlyRequestsDifference: stored === null ? null : stored - monthlyActual,
            usersTotal: usersTotal.get(id) ?? 0,
            usersInactive: inactive,
            inactiveUsersWhileExpired: expiry && now > expiry ? inactive : 0,
            whatsappOn: doc.enableWhatsApp === true,
            storageAccountedBytes: accounted.get(id) ?? 0,
            storageEstimatedBytes: (pdfs.get(id) ?? 0) * assumedPdfBytes,
        };
    });
    return { generatedAt: now.toISOString(), database: db.databaseName, period, assumedPdfBytes, skipped: { serviceCenterOrganisations: serviceCenters }, firms };
}

// ---------------------------------------------------------------------------------------------------------------------
// Compare
// ---------------------------------------------------------------------------------------------------------------------

export interface UsageDiff {
    added: { id: string; name: string }[];
    removed: { id: string; name: string }[];
    changed: { id: string; name: string; fields: Record<string, { a: unknown; b: unknown }> }[];
    firmsA: number;
    firmsB: number;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** A column an older report does not have reads as null, so a report made by the old script compares cleanly with a new one. */
const valueOf = (row: UsageRow, key: keyof UsageRow) => row[key] ?? null;

/** Firm by firm, field by field. `migrated` is ignored: it is expected to change when the migration runs. */
export function compareReports(a: UsageReport, b: UsageReport, ignore: string[] = ["migrated"]): UsageDiff {
    const left = new Map(a.firms.map((row) => [row.id, row]));
    const right = new Map(b.firms.map((row) => [row.id, row]));
    const changed: UsageDiff["changed"] = [];
    for (const [id, rowA] of left) {
        const rowB = right.get(id);
        if (!rowB) continue;
        const fields: Record<string, { a: unknown; b: unknown }> = {};
        for (const key of new Set([...Object.keys(rowA), ...Object.keys(rowB)]) as Set<keyof UsageRow>) {
            if (!ignore.includes(key) && !same(valueOf(rowA, key), valueOf(rowB, key))) fields[key] = { a: valueOf(rowA, key), b: valueOf(rowB, key) };
        }
        if (Object.keys(fields).length > 0) changed.push({ id, name: rowA.name, fields });
    }
    return {
        added: [...right.values()].filter((row) => !left.has(row.id)).map(({ id, name }) => ({ id, name })),
        removed: [...left.values()].filter((row) => !right.has(row.id)).map(({ id, name }) => ({ id, name })),
        changed,
        firmsA: a.firms.length,
        firmsB: b.firms.length,
    };
}

// ---------------------------------------------------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------------------------------------------------

/** Spreadsheet formula injection guard plus CSV quoting. */
function csvCell(value: unknown): string {
    let text = value === null || value === undefined ? "" : Array.isArray(value) ? value.join("|") : typeof value === "object" ? JSON.stringify(value) : String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(columns: string[], rows: Record<string, unknown>[]): string {
    return [columns.join(","), ...rows.map((row) => columns.map((column) => csvCell(row[column])).join(","))].join("\r\n") + "\r\n";
}

export function writeOutputs(base: string, json: unknown, columns: string[], rows: Record<string, unknown>[]): string[] {
    const stem = base.replace(/\.(json|csv)$/i, "");
    fs.mkdirSync(path.dirname(path.resolve(stem)), { recursive: true });
    fs.writeFileSync(`${stem}.json`, JSON.stringify(json, null, 2));
    fs.writeFileSync(`${stem}.csv`, toCsv(columns, rows));
    return [`${stem}.json`, `${stem}.csv`];
}

const REPORT_COLUMNS: (keyof UsageRow)[] = [
    "id", "name", "tier", "templateKey", "migrated", "expiry", "invalidExpiry", "oldAccessState", "newAccessState", "modulesWithData", "modulesOn",
    "employees", "engineers", "products", "branches", "monthlyRequestsStored", "monthlyRequestsActual", "monthlyRequestsDifference",
    "usersTotal", "usersInactive", "inactiveUsersWhileExpired", "whatsappOn", "storageAccountedBytes", "storageEstimatedBytes",
];

// ---------------------------------------------------------------------------------------------------------------------
// Command line
// ---------------------------------------------------------------------------------------------------------------------

export interface CliArgs {
    db?: string;
    uri?: string;
    out?: string;
    yes: boolean;
    compare?: [string, string];
    assumedPdfKb?: number;
}

export function parseArgs(argv: string[]): CliArgs {
    const args: CliArgs = { yes: false };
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
        else if (arg === "--yes") args.yes = true;
        else if (arg === "--assumed-pdf-kb") args.assumedPdfKb = Number(value());
        else if (arg === "--compare") args.compare = [value(), value()];
        else throw new Error(`Unknown option ${arg}.`);
    }
    return args;
}

/** Host and database for the operator to check, without credentials. */
export function describeTarget(uri: string, db: string): string {
    const hosts = uri.replace(/^mongodb(\+srv)?:\/\//, "").replace(/^[^@/]*@/, "").split(/[/?]/)[0];
    return `host=${hosts} db=${db}`;
}

async function confirmTarget(target: string, db: string, yes: boolean): Promise<void> {
    console.log(`Target: ${target}`);
    if (yes) return;
    if (!process.stdin.isTTY) throw new Error("Confirmation needed: run in a terminal, or pass --yes.");
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question(`Type the database name (${db}) to continue: `);
    rl.close();
    if (answer.trim() !== db) throw new Error("Not confirmed. Nothing was read.");
}

export async function main(argv: string[]): Promise<number> {
    const args = parseArgs(argv);
    if (args.compare) {
        const [a, b] = args.compare.map((file) => JSON.parse(fs.readFileSync(file, "utf8")) as UsageReport);
        const diff = compareReports(a, b);
        console.log(`Firms: ${diff.firmsA} -> ${diff.firmsB}. Added ${diff.added.length}, removed ${diff.removed.length}, changed ${diff.changed.length}.`);
        for (const change of diff.changed) console.log(`  ${change.name} (${change.id}): ${Object.keys(change.fields).join(", ")}`);
        if (args.out) {
            const rows = diff.changed.flatMap((c) => Object.entries(c.fields).map(([field, v]) => ({ id: c.id, name: c.name, field, a: v.a, b: v.b })));
            console.log(`Wrote ${writeOutputs(args.out, diff, ["id", "name", "field", "a", "b"], rows).join(" and ")}`);
        }
        return diff.added.length + diff.removed.length + diff.changed.length === 0 ? 0 : 1;
    }
    if (!args.db) throw new Error("--db <database> is required (there is no default).");
    if (!args.out) throw new Error("--out <path> is required.");
    const uri = args.uri ?? process.env.MONGODB_URI;
    if (!uri) throw new Error("Give --uri or set MONGODB_URI.");
    await confirmTarget(describeTarget(uri, args.db), args.db, args.yes);

    // The resolver module reads these at import. Nothing in this script writes through them.
    process.env.MONGODB_URI = uri;
    process.env.MONGODB_DB = args.db;
    const client = await MongoClient.connect(uri);
    try {
        const report = await buildUsageReport(client.db(args.db), { assumedPdfKb: args.assumedPdfKb });
        console.log(`${report.firms.length} firms, ${report.skipped.serviceCenterOrganisations} service-center organisations skipped. Read only: nothing was written.`);
        const invalid = report.firms.filter((row) => row.invalidExpiry !== null).length;
        if (invalid > 0) console.warn(`Warning: ${invalid} firm(s) have an expiry date that is not a real date. They are reported with no expiry, as the app treats them; see the invalidExpiry column.`);
        console.log(`Wrote ${writeOutputs(args.out, report, REPORT_COLUMNS, report.firms as unknown as Record<string, unknown>[]).join(" and ")}`);
    } finally {
        await client.close();
    }
    return 0;
}

if (path.basename(process.argv[1] ?? "") === "usage-report.ts") {
    main(process.argv.slice(2)).then(
        (code) => process.exit(code),
        (error) => {
            console.error(`Refusing to run: ${error instanceof Error ? error.message : error}`);
            process.exit(2);
        },
    );
}
