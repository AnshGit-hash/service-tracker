/**
 * Backfill of the serial purchase-date anchors (milestone WS) from the jobs already in the database.
 *
 *   MONGODB_URI=... MONGODB_DB=smart-care npx tsx scripts/backfill-serial-anchors.ts --confirm=smart-care
 *       dry run (default): replays the history into a scratch database on the same server, writes the report, drops the scratch.
 *       The database being read is never written, and no customer name or phone number is copied into the scratch database
 *       (phones are replaced by a one-way hash, names are left empty).
 *   ... --confirm=<db> --apply                  writes the anchors (source "backfill", tagged with the run id)
 *   ... --confirm=<db> --rollback=<runId>       shows what rolling a run back would delete; add --apply to delete it
 *
 * Options: --run-id=<id> (letters, digits, - and _, at most 32)  --out=<dir> (default .tmp/anchor-backfill/<runId>)
 *          --firm=<firmId>  --exclude-firms=<id,id>  --allow-remote
 * Firms left out: those listed in --exclude-firms and those whose own setting firms.serialAnchorMode is "off" (the per-firm
 * kill switch: anchoring never applies to them). The environment default SERIAL_ANCHOR_MODE is not consulted, because a
 * backfill runs before anchoring is switched on. The report shows them only as counts (firmsExcluded, firmsOff), never by id.
 * Safety: --confirm must name the database exactly; a host that is not local is refused unless --allow-remote.
 * The report (version 2) holds counts, serials, dates, job codes and each job's kind (rma, on_site, direct_bill) and status
 * (the job's own status value, plus open true/false) only: no customer names, phones or addresses. Serials can still be free
 * text that staff typed, so keep the report local. A job is open unless it is closed (RMA), closed or cancelled (on-site), or a
 * direct bill (a finished sale, status "billed").
 *
 * The replay uses the same service functions as run time (first registration wins, undated roots are dated by a later job,
 * latest replacement event wins, loops refused), in business-time order. After the replay, a grandfathering pass (D18) lets a
 * root keep the date that gave the most cover when the first-registration date would cut 3 or more whole months of it.
 * Replacement units are never grandfathered: they follow their root. The run is idempotent: a second run changes nothing.
 * Anchors created at run time (not by a backfill) are never overwritten; the report lists the serials that would be skipped.
 */
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { MongoClient, ObjectId, type Db } from "mongodb";

type Args = { confirm?: string; apply: boolean; rollback?: string; runId: string; out?: string; firm?: string; excludeFirms: string[]; allowRemote: boolean };

const RUN_ID = /^[A-Za-z0-9_-]{1,32}$/;
const SCRATCH_INFIX = "__anchor_dryrun_";
const MAX_DB_NAME = 40;
const ASSUMED_MONTHS = 12;
const DAY_MS = 86_400_000;

function parseArgs(argv: string[]): Args {
    const get = (name: string) => argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
    return {
        confirm: get("confirm"),
        apply: argv.includes("--apply"),
        rollback: get("rollback"),
        runId: get("run-id") ?? `bf-${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12)}-${randomBytes(2).toString("hex")}`,
        out: get("out"),
        firm: get("firm"),
        excludeFirms: (get("exclude-firms") ?? "").split(",").map((id) => id.trim()).filter(Boolean),
        allowRemote: argv.includes("--allow-remote"),
    };
}

function fail(message: string): never {
    console.error(`Refusing to run: ${message}`);
    process.exit(2);
}

const TERMINAL_ITEM = ["closed", "rejected_for_service", "same_day_replacement"];

type Owner = { contactId?: ObjectId | null; phoneDigits?: string; name: string };
type JobKind = "rma" | "on_site";
/** What the report says about a job: its kind, its own status value, and whether it is still open (so staff can split fix-now from wait). */
type JobRef = { code: string; kind: JobKind | "direct_bill"; status: string; open: boolean };
type Reg = {
    kind: JobKind;
    code: string;
    id: string;
    open: boolean;
    /** The typed date when it is valid (parses, 2000 or later, not after the day the job was created), else null. */
    typed: Date | null;
    raw: string | null;
    at: Date;
    serial: string;
    companyId?: ObjectId | null;
    months: number | null;
};
type Ev =
    | { type: "reg"; at: Date; firmId: ObjectId; serial: string; typed: unknown; job: { kind: JobKind; id: string; code: string }; owner: Owner; companyId?: ObjectId | null; companyName?: string; productId?: ObjectId | null; productName?: string }
    | { type: "sale"; at: Date; firmId: ObjectId; serial: string; billDate: Date; billId: string; code: string; owner: Owner; productName?: string }
    | { type: "link"; at: Date; firmId: ObjectId; oldSerial: string; newSerial: string; kind: "rma_same_day" | "rma_service_center" | "onsite_doa"; ref: string; id: string; code: string; owner: Owner; oldItem?: { purchaseDate: Date | null; job: { kind: JobKind; id: string; code: string }; companyId?: ObjectId | null; companyName?: string; productId?: ObjectId | null; productName?: string }; viaCycle?: boolean };

const ORDER = { reg: 0, sale: 1, link: 2 } as const;

type Entry = { firmId: string; serial: string; jobCodes: string[]; jobs?: JobRef[]; detail: string; typedDates?: { jobCode: string; createdAt: string; date: string | null; valid: boolean }[] };

type Row = {
    firmId: string;
    serial: string;
    kind: string;
    rootSerial: string;
    rootDate: string | null;
    source: string;
    chain: string;
    jobs: number;
    categories: string[];
    spreadDays: number;
    warrantyMonths: number | null;
    monthsAssumed: boolean;
    oldEndLatestJob: string | null;
    oldEndMax: string | null;
    newEnd: string | null;
    endShiftDays: number | null;
    direction: "shrinks" | "extends" | "same" | "unknown";
    monthsLost: number | null;
    grandfathered: "yes" | "no";
    firstRegistrationDate: string | null;
    keptDate: string | null;
    firstJobCode: string;
    keptJobCode: string;
    jobList: string;
    malformed: string | null;
    jobKinds: string;
    openJobs: number;
    closedJobs: number;
    jobStates: string;
};

async function main() {
    const args = parseArgs(process.argv.slice(2));
    const uri = process.env.MONGODB_URI;
    const dbName = process.env.MONGODB_DB;
    if (!uri || !dbName) fail("set MONGODB_URI and MONGODB_DB in the environment.");
    if (!args.confirm) fail(`add --confirm=${dbName} to confirm which database this is run against.`);
    if (args.confirm !== dbName) fail(`--confirm=${args.confirm} does not match the database in MONGODB_DB.`);
    const hosts = (uri.match(/^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)/)?.[1] ?? "").split(",");
    const local = hosts.length > 0 && hosts.every((h) => /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(h));
    if (!local && !args.allowRemote) fail("the MongoDB host is not local; pass --allow-remote if this is intended.");
    if (args.firm && !ObjectId.isValid(args.firm)) fail("--firm must be a firm id.");
    if (args.excludeFirms.some((id) => !ObjectId.isValid(id))) fail("--exclude-firms must be a comma-separated list of firm ids.");
    if (!RUN_ID.test(args.runId)) fail("--run-id may only contain letters, digits, - and _ (at most 32 characters).");
    if (args.rollback && !RUN_ID.test(args.rollback)) fail("--rollback must be a run id (letters, digits, - and _).");
    if (dbName.length > MAX_DB_NAME) fail(`the database name is longer than ${MAX_DB_NAME} characters, so a safe scratch database name cannot be built.`);
    const scratchName = `${dbName}${SCRATCH_INFIX}${args.runId}`;
    if (scratchName.length > 63 || scratchName === dbName || !scratchName.includes(SCRATCH_INFIX)) fail("the scratch database name would be invalid; use a shorter --run-id.");

    const { connectToDatabase } = await import("../lib/mongodb");
    const svc = await import("../lib/services/serialAnchor.service");
    const { SERIAL_ANCHOR_COLLECTION } = await import("../lib/models/serialPurchaseAnchor.model");
    const { dayString, isPlaceholderSerial, serialKeyOf, toUtcDay } = await import("../lib/utils/serial-key");
    const { addMonthsUtc } = await import("../lib/utils/on-site-warranty");
    const { localPhoneDigits } = await import("../lib/utils/phone");
    const { isLiveUpdate } = await import("../lib/utils/service-charges");
    const { client, db } = await connectToDatabase();

    if (args.rollback) {
        await rollback(db, args.rollback, args.apply, SERIAL_ANCHOR_COLLECTION);
        await client.close();
        return;
    }

    const startedAt = new Date();
    const outDir = args.out ?? path.join(".tmp", "anchor-backfill", args.runId);
    fs.mkdirSync(outDir, { recursive: true });
    const mode: "dry-run" | "apply" = args.apply ? "apply" : "dry-run";
    console.log(`Serial anchor backfill ${mode}, run ${args.runId}, database ${dbName}`);

    // ---- the store the replay writes to: the real database (apply) or a scratch database (dry run)
    const store = args.apply ? { client, db } : { client, db: client.db(scratchName) };
    const dropScratch = async () => {
        if (!args.apply && store.db.databaseName === scratchName && scratchName !== dbName) await store.db.dropDatabase();
    };
    if (!args.apply) {
        // A stopped run must not leave customer data behind on the server.
        const stop = (signal: string) => () => {
            dropScratch()
                .catch(() => undefined)
                .finally(() => process.exit(signal === "SIGINT" ? 130 : 143));
        };
        process.on("SIGINT", stop("SIGINT"));
        process.on("SIGTERM", stop("SIGTERM"));
    }
    const firmFilter = args.firm ? { _id: new ObjectId(args.firm) } : {};
    const excluded = new Set(args.excludeFirms);
    const candidates = await db.collection("firms").find(firmFilter, { projection: { anchorPlaceholderSerials: 1, serialAnchorMode: 1 } }).toArray();
    const firmsExcluded = candidates.filter((f) => excluded.has(f._id.toString())).length;
    const firmsOff = candidates.filter((f) => !excluded.has(f._id.toString()) && svc.parseMode(f.serialAnchorMode) === "off").length;
    const firms = candidates.filter((f) => !excluded.has(f._id.toString()) && svc.parseMode(f.serialAnchorMode) !== "off");
    if (!args.apply) {
        await store.db.collection("firms").deleteMany({});
        if (firms.length) await store.db.collection("firms").insertMany(firms.map((f) => ({ _id: f._id, anchorPlaceholderSerials: f.anchorPlaceholderSerials ?? [] })));
    }
    /** Dry run: a phone becomes a one-way hash (enough to tell two customers apart), a name is dropped. */
    const hashPhone = (digits: string) => (digits ? createHash("sha256").update(`${args.runId}:${digits}`).digest("hex").slice(0, 12) : "");

    try {
        const counts = { firms: firms.length, firmsExcluded, firmsOff, rmaJobs: 0, onSiteJobs: 0, bills: 0, registrations: 0, links: 0, sales: 0 };
        const rows: Row[] = [];
        const lists: Record<string, Entry[]> = {};
        const jobInfo = new Map<string, JobRef[]>();
        const noteJob = (fid: string, ref: JobRef) => {
            const k = `${fid}|${ref.code}`;
            const list = jobInfo.get(k) ?? [];
            if (!list.some((j) => j.kind === ref.kind)) jobInfo.set(k, [...list, ref]);
        };
        const refsOf = (fid: string, codes: string[]): JobRef[] => [...new Set(codes)].flatMap((c) => jobInfo.get(`${fid}|${c}`) ?? []);
        const bump = (cat: string, entry: Entry) => (lists[cat] ??= []).push({ ...entry, jobs: refsOf(entry.firmId, entry.jobCodes) });
        let skippedRuntime = 0;
        const reissues: Record<string, unknown>[] = [];
        const topPlaceholders: Record<string, { value: string; count: number }[]> = {};
        const grandfatherSummary = { applied: 0, alreadyFlagged: 0 };

        for (const firm of firms) {
            const firmId = firm._id as ObjectId;
            const fid = firmId.toString();
            const contacts = new Map<string, { phone: string; name: string }>();
            for (const c of await db.collection("contacts").find({ firmId }, { projection: { name: 1, phone: 1 } }).toArray()) {
                contacts.set(c._id.toString(), { phone: localPhoneDigits(c.phone), name: args.apply ? String(c.name ?? "") : "" });
            }
            const ownerFor = (phoneDigits: string, name: string, contactId?: ObjectId | null): Owner =>
                args.apply ? { contactId, phoneDigits, name } : { contactId, phoneDigits: hashPhone(phoneDigits), name: "" };
            const ownerOfContact = (id: ObjectId): Owner => {
                const c = contacts.get(id.toString());
                return ownerFor(c?.phone ?? "", c?.name ?? "", id);
            };
            const productMonths = new Map<string, number>();
            for (const p of await db.collection("products").find({ firmId }, { projection: { warranty: 1 } }).toArray()) {
                const m = Number(p.warranty);
                if (Number.isInteger(m) && m >= 0) productMonths.set(p._id.toString(), m);
            }
            const placeholders: string[] = Array.isArray(firm.anchorPlaceholderSerials) ? firm.anchorPlaceholderSerials : [];
            const evs: Ev[] = [];
            const billCodes = new Map<string, string[]>();
            const regsBySerial = new Map<string, Reg[]>();
            const variants = new Map<string, Set<string>>();
            const seenVariant = (serial: string) => {
                const k = serialKeyOf(serial);
                if (!variants.has(k)) variants.set(k, new Set());
                variants.get(k)!.add(String(serial).trim());
            };
            const placeholderCounts = new Map<string, number>();
            const placeholderSerials = new Set<string>();
            const notePlaceholder = (serial: string) => {
                const k = serialKeyOf(serial);
                placeholderSerials.add(k);
                placeholderCounts.set(k, (placeholderCounts.get(k) ?? 0) + 1);
            };
            const linkedAsOld = new Set<string>();
            const linkedAsNew = new Set<string>();
            const addReg = (r: Reg) => {
                const k = serialKeyOf(r.serial);
                if (!regsBySerial.has(k)) regsBySerial.set(k, []);
                regsBySerial.get(k)!.push(r);
            };
            /** A job's typed date judged on the day the job was created (the same rule as run time: parseTypedDate). */
            const judge = (value: unknown, createdAt: Date, serial: string, code: string): { typed: Date | null; raw: string | null } => {
                const typed = svc.parseTypedDate(value, false, createdAt);
                if (value === undefined || value === null || value === "") return { typed: null, raw: null };
                const raw = value instanceof Date ? (Number.isNaN(value.getTime()) ? "Invalid Date" : value.toISOString().slice(0, 10)) : String(value).slice(0, 40);
                if (!typed) {
                    const day = toUtcDay(value);
                    const reason = !day ? "not a date" : day.getTime() < Date.UTC(2000, 0, 1) ? "before 2000" : "after the day the job was created";
                    bump("invalid_date", { firmId: fid, serial, jobCodes: [code], detail: `${raw} (${reason})` });
                }
                return { typed, raw };
            };
            const replacedCycles: { serial: string; code: string; linked: boolean }[] = [];

            // RMAs
            const rmas = await db.collection("serviceRequests").find({ firmId }).toArray();
            const rmaById = new Map(rmas.map((r) => [r._id.toString(), r]));
            const linkKeys = new Set<string>();
            for (const rma of rmas) {
                counts.rmaJobs++;
                const owner = ownerOfContact(rma.contactId);
                const job = { kind: "rma" as const, id: rma._id.toString(), code: String(rma.rmaCode) };
                noteJob(fid, { code: job.code, kind: "rma", status: String(rma.status ?? ""), open: rma.status !== "closed" });
                for (const p of rma.servicedProducts ?? []) {
                    for (const item of p.items ?? []) {
                        const serial = String(item.serialNumber ?? "").trim();
                        if (!serial) continue;
                        seenVariant(serial);
                        if (isPlaceholderSerial(serial, placeholders)) {
                            notePlaceholder(serial);
                            continue;
                        }
                        const open = rma.status !== "closed" && !TERMINAL_ITEM.includes(item.status);
                        const createdAt = new Date(rma.createdAt);
                        const { typed, raw } = judge(item.purchaseDate, createdAt, serialKeyOf(serial), job.code);
                        evs.push({ type: "reg", at: createdAt, firmId, serial, typed: item.purchaseDate ?? null, job, owner, companyId: p.companyId, companyName: p.companyName, productId: p.productId, productName: p.productName });
                        addReg({ kind: "rma", code: job.code, id: job.id, open, typed, raw, at: createdAt, serial, companyId: p.companyId, months: p.productId ? productMonths.get(String(p.productId)) ?? null : null });
                    }
                }
                for (const u of rma.statusUpdates ?? []) {
                    // A replacement that was undone or reopened never stood: it links nothing.
                    if (!isLiveUpdate(u)) continue;
                    const list = Array.isArray(u.details?.replacements) ? u.details.replacements : [];
                    for (const r of list) {
                        const oldSerial = String(r?.oldSerial || u.details?.item || "").trim();
                        const newSerial = String(r?.newSerial ?? "").trim();
                        if (!oldSerial || !newSerial) continue;
                        seenVariant(oldSerial);
                        seenVariant(newSerial);
                        linkedAsOld.add(serialKeyOf(oldSerial));
                        linkedAsNew.add(serialKeyOf(newSerial));
                        const ref = `rma:${u._id}:${serialKeyOf(newSerial)}`;
                        linkKeys.add(`${rma._id}|${serialKeyOf(oldSerial)}|${serialKeyOf(newSerial)}`);
                        evs.push({ type: "link", at: new Date(u.updatedAt), firmId, oldSerial, newSerial, kind: "rma_same_day", ref, id: job.id, code: job.code, owner, oldItem: oldItemOf(rma, oldSerial, job) });
                    }
                }
            }
            // stock units used on an RMA (only when the RMA's own trail lacks the replacement)
            for (const s of await db.collection("replacementStock").find({ firmId, status: "used", serviceRequestId: { $ne: null }, originalSerialNumber: { $nin: [null, ""] } }).toArray()) {
                const rma = rmaById.get(String(s.serviceRequestId));
                if (!rma) continue;
                const oldSerial = String(s.originalSerialNumber).trim();
                const newSerial = String(s.serialNumber ?? "").trim();
                if (!newSerial || linkKeys.has(`${rma._id}|${serialKeyOf(oldSerial)}|${serialKeyOf(newSerial)}`)) continue;
                seenVariant(newSerial);
                linkedAsOld.add(serialKeyOf(oldSerial));
                linkedAsNew.add(serialKeyOf(newSerial));
                const job = { kind: "rma" as const, id: rma._id.toString(), code: String(rma.rmaCode) };
                evs.push({ type: "link", at: new Date(s.usedAt ?? rma.updatedAt), firmId, oldSerial, newSerial, kind: "rma_same_day", ref: `stock:${s._id}:${serialKeyOf(newSerial)}`, id: job.id, code: job.code, owner: ownerOfContact(rma.contactId), oldItem: oldItemOf(rma, oldSerial, job) });
            }
            // service centre swaps of a live RMA item
            for (const c of await db.collection("repairCycles").find({ firmId, action: "replaced", serviceRequestId: { $ne: null }, resultingSerialNumber: { $nin: [null, ""] }, reversed: { $ne: true } }).toArray()) {
                const rma = rmaById.get(String(c.serviceRequestId));
                const oldSerial = String(c.originalSerialNumber ?? "").trim();
                const newSerial = String(c.resultingSerialNumber).trim();
                if (!rma || !oldSerial) continue;
                const live = (rma.statusUpdates ?? []).some((u: any) => u.status === "back_from_service" && !u.details?.reversed && u.details?.serviceCenterAction === "replaced" && String(u.details?.challanNumber) === String(c.challanNumber) && serialKeyOf(u.details?.item) === serialKeyOf(oldSerial));
                if (!live) {
                    replacedCycles.push({ serial: newSerial, code: String(rma.rmaCode), linked: false });
                    continue;
                }
                seenVariant(newSerial);
                linkedAsOld.add(serialKeyOf(oldSerial));
                linkedAsNew.add(serialKeyOf(newSerial));
                const job = { kind: "rma" as const, id: rma._id.toString(), code: String(rma.rmaCode) };
                replacedCycles.push({ serial: newSerial, code: job.code, linked: true });
                evs.push({ type: "link", at: new Date(c.receivedAt ?? c.updatedAt), firmId, oldSerial, newSerial, kind: "rma_service_center", ref: `sc:${c.challanId}:${serialKeyOf(newSerial)}`, id: job.id, code: job.code, owner: ownerOfContact(rma.contactId), oldItem: oldItemOf(rma, oldSerial, job), viaCycle: true });
            }
            // on-site tickets and DOA hand-overs
            for (const t of await db.collection("onSiteRequests").find({ firmId }).toArray()) {
                counts.onSiteJobs++;
                const owner = ownerFor(localPhoneDigits(t.customerDetails?.phone), String(t.customerDetails?.name ?? ""));
                const job = { kind: "on_site" as const, id: t._id.toString(), code: String(t.ticketId) };
                noteJob(fid, { code: job.code, kind: "on_site", status: String(t.status ?? ""), open: !["closed", "cancelled"].includes(t.status) });
                const serial = String(t.productDetails?.serialNumber ?? "").trim();
                const date = t.warranty?.saleDate ?? t.billingDetails?.billingDate ?? null;
                if (serial) {
                    seenVariant(serial);
                    if (isPlaceholderSerial(serial, placeholders)) notePlaceholder(serial);
                    else {
                        const createdAt = new Date(t.createdAt);
                        const { typed, raw } = judge(date, createdAt, serialKeyOf(serial), job.code);
                        const monthsRaw = t.warranty?.warrantyMonths ?? t.billingDetails?.warrantyMonths;
                        const months = Number.isInteger(Number(monthsRaw)) && monthsRaw !== null && monthsRaw !== undefined && monthsRaw !== "" ? Number(monthsRaw) : null;
                        evs.push({ type: "reg", at: createdAt, firmId, serial, typed: date, job, owner, productName: t.productDetails?.name });
                        addReg({ kind: "on_site", code: job.code, id: job.id, open: !["closed", "cancelled"].includes(t.status), typed, raw, at: createdAt, serial, months });
                    }
                }
                for (const d of t.doaRequests ?? []) {
                    if (d.status !== "delivered" || !d.deliveredAt || !d.replacement?.serialNumber || !d.faultySerialNumber) continue;
                    seenVariant(d.replacement.serialNumber);
                    linkedAsOld.add(serialKeyOf(d.faultySerialNumber));
                    linkedAsNew.add(serialKeyOf(d.replacement.serialNumber));
                    evs.push({ type: "link", at: new Date(d.deliveredAt), firmId, oldSerial: String(d.faultySerialNumber).trim(), newSerial: String(d.replacement.serialNumber).trim(), kind: "onsite_doa", ref: `doa:${d._id}`, id: job.id, code: job.code, owner, oldItem: { purchaseDate: svc.parseTypedDate(date, false, new Date(d.deliveredAt)), job, productName: d.productName } });
                }
            }
            // direct sales
            for (const b of await db.collection("directStockBills").find({ firmId }).toArray()) {
                counts.bills++;
                noteJob(fid, { code: String(b.billNumber), kind: "direct_bill", status: "billed", open: false });
                const serial = String(b.serialNumber ?? "").trim();
                if (!serial) continue;
                if (isPlaceholderSerial(serial, placeholders)) {
                    notePlaceholder(serial);
                    continue;
                }
                if (!b.billing?.billDate) continue;
                billCodes.set(serialKeyOf(serial), [...(billCodes.get(serialKeyOf(serial)) ?? []), String(b.billNumber)]);
                seenVariant(serial);
                evs.push({ type: "sale", at: new Date(b.createdAt), firmId, serial, billDate: new Date(b.billing.billDate), billId: b._id.toString(), code: String(b.billNumber), owner: ownerFor(localPhoneDigits(b.customer?.phone), String(b.customer?.name ?? "")), productName: b.productName });
            }

            // ---- serials already anchored at run time are left alone (read from the real database, also in a dry run)
            const store_col = store.db.collection(SERIAL_ANCHOR_COLLECTION);
            const runtimeKeys = new Set<string>();
            for (const a of await db.collection(SERIAL_ANCHOR_COLLECTION).find({ firmId, $or: [{ backfillRunId: { $exists: false } }, { backfillRunId: null }] }, { projection: { serialKey: 1 } }).toArray()) runtimeKeys.add(String(a.serialKey));
            const skippedKeys = new Map<string, Set<string>>();

            evs.sort((a, b) => a.at.getTime() - b.at.getTime() || ORDER[a.type] - ORDER[b.type]);
            const ctxBase = { mode: "on" as const, backfill: { runId: args.runId }, store };
            const linkResults: { oldKey: string; newKey: string; code: string; reason?: string; reissued?: boolean; linked: boolean; oldDate: Date | null }[] = [];
            const collisions: { key: string; code: string }[] = [];

            for (const ev of evs) {
                const keys = ev.type === "link" ? [serialKeyOf(ev.oldSerial), serialKeyOf(ev.newSerial)] : [serialKeyOf(ev.serial)];
                const hit = keys.find((k) => runtimeKeys.has(k));
                if (hit) {
                    skippedRuntime++;
                    const code = ev.type === "reg" ? ev.job.code : ev.type === "sale" ? ev.code : ev.code;
                    if (!skippedKeys.has(hit)) skippedKeys.set(hit, new Set());
                    skippedKeys.get(hit)!.add(code);
                    continue;
                }
                const ctx = { ...ctxBase, eventAt: ev.at, userId: null, owner: ev.owner };
                if (ev.type === "reg") {
                    counts.registrations++;
                    const r = await svc.resolveForRegistration({ firmId: fid, serial: ev.serial, typedDate: ev.typed, job: ev.job, ctx: { ...ctx, companyId: ev.companyId, companyName: ev.companyName, productId: ev.productId, productName: ev.productName } });
                    if (r.status === "collision") collisions.push({ key: serialKeyOf(ev.serial), code: ev.job.code });
                } else if (ev.type === "sale") {
                    counts.sales++;
                    await svc.markNewSale({ firmId: fid, serial: ev.serial, billDate: ev.billDate, ref: { kind: "manual", ref: `bill:${ev.billId}`, id: ev.billId, code: ev.code }, eventAt: ev.at, ctx: { ...ctx, productName: ev.productName } });
                } else {
                    counts.links++;
                    const res = await svc.linkReplacement({ firmId: fid, oldSerial: ev.oldSerial, newSerial: ev.newSerial, ref: { kind: ev.kind, ref: ev.ref, id: ev.id, code: ev.code }, eventAt: ev.at, oldItem: ev.oldItem ? { ...ev.oldItem } : undefined, ctx });
                    linkResults.push({ oldKey: serialKeyOf(ev.oldSerial), newKey: serialKeyOf(ev.newSerial), code: ev.code, reason: res.reason, reissued: res.reissued, linked: res.linked, oldDate: toUtcDay(ev.oldItem?.purchaseDate ?? null) });
                }
            }
            for (const [key, codes] of skippedKeys) bump("skipped_runtime_anchor", { firmId: fid, serial: key, jobCodes: [...codes], detail: "anchor created at run time; the apply would leave it alone" });

            // ---- grandfathering pass (D18): roots only, never replacements
            const read = async () => {
                const list = (await store_col.find({ firmId }).toArray()) as any[];
                return { list, byKey: new Map(list.map((a) => [String(a.serialKey), a])) };
            };
            let { list: anchors, byKey } = await read();
            const regsOf = (key: string) => (regsBySerial.get(key) ?? []).slice().sort((a, b) => a.at.getTime() - b.at.getTime());
            const monthsOf = (key: string, a?: any): number | null => regsOf(key).find((r) => r.months !== null)?.months ?? (a?.productId ? productMonths.get(String(a.productId)) ?? null : null);
            const endOf = (date: Date, months: number | null) => addMonthsUtc(date, months ?? ASSUMED_MONTHS);

            type Loss = { cand: Reg[]; first: Reg; kept: Reg; firstEnd: Date; keptEnd: Date; monthsLost: number; daysLost: number; months: number | null };
            const lossOf = (a: any): Loss | null => {
                const key = String(a.serialKey);
                const since = new Date(a.firstRegistration?.at ?? 0).getTime();
                const cand = regsOf(key).filter((r) => r.typed && r.at.getTime() >= since && r.at.getTime() < startedAt.getTime() && !(a.companyId && r.companyId && String(r.companyId) !== String(a.companyId)));
                if (cand.length < 2) return null;
                const fallback = monthsOf(key, a);
                const endFor = (r: Reg) => endOf(r.typed!, r.months ?? fallback);
                const first = cand[0];
                const firstEnd = endFor(first);
                let kept = first;
                let keptEnd = firstEnd;
                for (const r of cand) {
                    const e = endFor(r);
                    if (e.getTime() > keptEnd.getTime()) {
                        kept = r;
                        keptEnd = e;
                    }
                }
                let monthsLost = 0;
                while (monthsLost < 600 && addMonthsUtc(firstEnd, monthsLost + 1).getTime() <= keptEnd.getTime()) monthsLost++;
                return { cand, first, kept, firstEnd, keptEnd, monthsLost, daysLost: Math.round((keptEnd.getTime() - firstEnd.getTime()) / DAY_MS), months: kept.months ?? fallback };
            };
            const jobOf = (r: Reg) => ({ kind: r.kind, id: r.id, code: r.code, at: r.at });
            const flaggedKeys = new Set<string>();
            for (const a of anchors) {
                const key = String(a.serialKey);
                if (a.kind !== "root" || runtimeKeys.has(key)) continue;
                const loss = lossOf(a);
                if (!loss) continue;
                const entry = { firmId: fid, serial: a.serial, jobCodes: loss.cand.map((r) => r.code) };
                const detail = `first ${dayString(loss.first.typed)} (${loss.first.code}) vs most cover ${dayString(loss.kept.typed)} (${loss.kept.code}): ${loss.monthsLost} months ${loss.daysLost} days`;
                if (loss.monthsLost >= 3) {
                    if (a.source === "direct_sale" || a.source === "staff_correction") {
                        bump("grandfather_skipped", { ...entry, detail: `${a.source}: ${detail}` });
                        continue;
                    }
                    const res = await svc.applyGrandfathering(
                        fid,
                        a.serial,
                        {
                            firstRegistrationDate: loss.first.typed!,
                            firstRegistrationJob: jobOf(loss.first),
                            keptDate: loss.kept.typed!,
                            keptFromJob: jobOf(loss.kept),
                            warrantyMonths: loss.months,
                            firstCoveredThrough: loss.firstEnd,
                            keptCoveredThrough: loss.keptEnd,
                            monthsLost: loss.monthsLost,
                            daysLost: loss.daysLost,
                            runId: args.runId,
                        },
                        { ...ctxBase, userId: null, eventAt: loss.kept.at }
                    );
                    if (res.applied) grandfatherSummary.applied++;
                    if (res.applied || res.reason === "already") {
                        if (!res.applied) grandfatherSummary.alreadyFlagged++;
                        flaggedKeys.add(key);
                        bump("grandfathered", { ...entry, detail });
                    }
                } else if (loss.daysLost > 0) {
                    bump("shrinks_under_3_months", { ...entry, detail });
                }
            }
            // roots that were re-issued while other units still point at them: never grandfathered, listed when they would have been
            const detached = new Set<string>(anchors.filter((a) => a.detachedRoot?.serialKey).map((a) => String(a.detachedRoot.serialKey)));
            for (const key of detached) {
                const formerRoot = byKey.get(key);
                const loss = formerRoot ? lossOf(formerRoot) : null;
                if (formerRoot && loss && loss.monthsLost >= 3) {
                    bump("grandfather_skipped", { firmId: fid, serial: formerRoot.serial, jobCodes: loss.cand.map((r) => r.code), detail: `detached_root: ${loss.monthsLost} months of cover would have been kept` });
                }
            }
            ({ list: anchors, byKey } = await read());

            // ---- classify, from the anchors as they stand now
            const rootOf = (a: any) => (a.kind === "root" ? a : a.detachedRoot ? { serial: a.detachedRoot.serial, serialKey: a.detachedRoot.serialKey, purchaseDate: a.detachedRoot.purchaseDate } : byKey.get(String(a.rootKey)) ?? { serial: a.rootKey, serialKey: a.rootKey, purchaseDate: a.effectivePurchaseDate });
            const pathOf = (a: any) => {
                const p = [a.serial];
                let cur = a;
                for (let i = 0; i < 50 && cur.replacedFromKey; i++) {
                    cur = byKey.get(String(cur.replacedFromKey));
                    if (!cur) break;
                    p.unshift(cur.serial);
                }
                return p;
            };
            const lengthGroups = new Map<string, number[]>();
            for (const a of anchors) {
                const g = String(a.serialKey).slice(0, 6);
                if (!lengthGroups.has(g)) lengthGroups.set(g, []);
                lengthGroups.get(g)!.push(String(a.serialKey).length);
            }
            const malformedReason = (key: string): string | null => {
                if (/\s|:|S\/N/i.test(key)) return "contains a space, ':' or 'S/N' (looks like a note)";
                const group = lengthGroups.get(key.slice(0, 6)) ?? [];
                if (group.length >= 5) {
                    const tally = new Map<number, number>();
                    for (const len of group) tally.set(len, (tally.get(len) ?? 0) + 1);
                    const [dominant, n] = [...tally.entries()].sort((x, y) => y[1] - x[1])[0];
                    const diff = Math.abs(key.length - dominant);
                    // A length that two or more serials of the same prefix share is a label format, not a typo
                    // (ZAC5PD... and ZL082UFG... run one character longer than their siblings); only a lone outlier is suspect.
                    const sameLength = group.filter((len) => len === key.length).length;
                    if (n / group.length >= 0.8 && diff >= 1 && diff <= 2 && sameLength < 2) return `length ${key.length} but most serials starting ${key.slice(0, 6)} have ${dominant}`;
                }
                if (!regsBySerial.has(key) && linkedAsOld.has(key) && !linkedAsNew.has(key)) return "appears only as the replaced serial of a link and was never registered (possible typo)";
                return null;
            };
            const jobCodesOf = (regs: Reg[]) => regs.map((r) => r.code);
            for (const a of anchors) {
                const key = String(a.serialKey);
                const regs = regsOf(key);
                const root = rootOf(a);
                const eff = toUtcDay(root.purchaseDate);
                const cats = new Set<string>();
                const typedDates = regs.map((r) => r.typed).filter((d): d is Date => !!d);
                const spread = typedDates.length ? Math.round((Math.max(...typedDates.map((d) => d.getTime())) - Math.min(...typedDates.map((d) => d.getTime()))) / DAY_MS) : 0;
                const details: Partial<Record<string, string>> = {};
                if (a.kind === "root" && eff) {
                    if (typedDates.some((d) => d.getTime() !== eff.getTime())) cats.add("conflicting_dates");
                    if (typedDates.some((d) => d.getTime() < eff.getTime())) cats.add("first_vs_earliest");
                }
                const wouldChange = eff ? regs.filter((r) => r.open && r.typed && r.typed.getTime() !== eff.getTime()) : [];
                if (wouldChange.length) cats.add("would_change_open_job");
                if (!eff) cats.add("undated_chain");
                if ((variants.get(key)?.size ?? 0) > 1) cats.add("case_mismatch");
                if (regs.some((r) => a.companyId && r.companyId && String(r.companyId) !== String(a.companyId))) cats.add("brand_collision");
                if (a.kind === "replacement") {
                    const lr = linkResults.filter((l) => l.newKey === key && (l.linked || l.reason === "already_linked"));
                    const last = lr[lr.length - 1];
                    if (last?.oldDate && eff && last.oldDate.getTime() !== eff.getTime()) cats.add("inherit_changes");
                }
                const malformed = malformedReason(key);
                if (malformed) cats.add("malformed_serial");
                for (const h of a.history ?? []) {
                    const po = h.before?.currentOwner;
                    const no = h.after?.currentOwner;
                    if (h.action !== "reissued" || !po || !no) continue;
                    const same = (po.contactId && no.contactId && String(po.contactId) === String(no.contactId)) || (po.phoneDigits && po.phoneDigits === no.phoneDigits);
                    if (same) continue;
                    cats.add("reissued_to_other_customer");
                    const fromRootKey = h.before.kind === "root" ? key : String(h.before.rootKey);
                    const fromRoot = h.before.kind === "root" ? a : byKey.get(fromRootKey);
                    const prevDate = toUtcDay(h.before.kind === "root" ? h.before.purchaseDate : h.before.detachedRoot?.purchaseDate ?? fromRoot?.purchaseDate);
                    const newRoot = byKey.get(String(h.after.rootKey));
                    const newDate = toUtcDay(newRoot?.purchaseDate ?? eff);
                    const shift = prevDate && newDate ? Math.round((newDate.getTime() - prevDate.getTime()) / DAY_MS) : null;
                    const own = regs[0];
                    const jobRef = (code: string | null | undefined) => (code ? refsOf(fid, [code])[0] ?? null : null);
                    reissues.push({
                        serial: key,
                        firmId: fid,
                        fromRoot: fromRoot?.serial ?? fromRootKey,
                        fromDate: dayString(prevDate),
                        toRoot: String(h.after.rootKey),
                        toDate: dayString(newDate),
                        ownRegistration: own ? { jobKind: own.kind, jobCode: own.code, jobStatus: jobRef(own.code)?.status ?? null, jobOpen: jobRef(own.code)?.open ?? null, createdAt: own.at.toISOString(), typedDate: dayString(own.typed) } : null,
                        previous: {
                            rootSerial: fromRoot?.serial ?? fromRootKey,
                            rootDate: dayString(prevDate),
                            issuedAt: h.before.issuedAt ? new Date(h.before.issuedAt).toISOString() : null,
                            issueJobCode: h.before.issueRef?.code ?? null,
                            issueKind: h.before.issueRef?.kind ?? null,
                            job: jobRef(h.before.issueRef?.code),
                        },
                        event: {
                            issueKind: h.after.issueRef?.kind ?? null,
                            jobCode: h.after.issueRef?.code ?? null,
                            job: jobRef(h.after.issueRef?.code),
                            eventAt: h.eventAt ? new Date(h.eventAt).toISOString() : null,
                            replacedSerial: byKey.get(String(h.after.replacedFromKey))?.serial ?? h.after.replacedFromKey ?? null,
                            rootSerial: newRoot?.serial ?? String(h.after.rootKey),
                            rootDate: dayString(newDate),
                        },
                        dateShiftDays: shift,
                        direction: shift === null ? "unknown" : shift < 0 ? "earlier" : shift > 0 ? "later" : "same",
                        bigShift: shift !== null && Math.abs(shift) > 365,
                        closeDates: shift !== null && Math.abs(shift) <= 14,
                        malformed,
                    });
                }
                if (cats.size === 0) cats.add("ok");

                // old and new end dates (R18): what staff see today versus what the anchor gives
                const rootMonths = monthsOf(String(root.serialKey ?? key), byKey.get(String(root.serialKey ?? key))) ?? monthsOf(key, a);
                const episode = regs.filter((r) => r.typed && r.at.getTime() >= new Date(a.firstRegistration?.at ?? 0).getTime());
                const endFor = (r: Reg) => endOf(r.typed!, r.months ?? rootMonths);
                const latest = regs[regs.length - 1];
                const oldEndLatest = latest?.typed ? endFor(latest) : null;
                const oldEndMax = episode.length ? new Date(Math.max(...episode.map((r) => endFor(r).getTime()))) : null;
                const gfRoot = a.kind === "root" ? a : byKey.get(String(root.serialKey));
                const flag = gfRoot?.grandfathered ?? null;
                const newEnd = flag ? new Date(flag.keptCoveredThrough) : eff ? endOf(eff, rootMonths) : null;
                const shiftDays = newEnd && oldEndMax ? Math.round((newEnd.getTime() - oldEndMax.getTime()) / DAY_MS) : null;

                const row: Row = {
                    firmId: fid,
                    serial: a.serial,
                    kind: a.kind,
                    rootSerial: root.serial,
                    rootDate: dayString(eff),
                    source: a.source,
                    chain: pathOf(a).join(" > "),
                    jobs: regs.length,
                    categories: [...cats],
                    spreadDays: spread,
                    warrantyMonths: rootMonths,
                    monthsAssumed: rootMonths === null,
                    oldEndLatestJob: dayString(oldEndLatest),
                    oldEndMax: dayString(oldEndMax),
                    newEnd: dayString(newEnd),
                    endShiftDays: shiftDays,
                    direction: shiftDays === null ? "unknown" : shiftDays < 0 ? "shrinks" : shiftDays > 0 ? "extends" : "same",
                    monthsLost: flag ? flag.monthsLost : null,
                    grandfathered: flaggedKeys.has(key) || (a.kind === "root" && !!a.grandfathered) ? "yes" : "no",
                    firstRegistrationDate: flag ? dayString(flag.firstRegistrationDate) : null,
                    keptDate: flag ? dayString(flag.keptDate) : null,
                    firstJobCode: flag ? flag.firstRegistrationJob?.code ?? "" : regs.find((r) => r.typed)?.code ?? "",
                    keptJobCode: flag ? flag.keptFromJob?.code ?? "" : "",
                    jobList: regs.map((r) => `${r.code}@${r.raw ?? ""}`).join(" "),
                    malformed,
                    ...jobColumns(refsOf(fid, [...jobCodesOf(regs), ...(billCodes.get(key) ?? [])])),
                };
                rows.push(row);
                const base = { firmId: fid, serial: a.serial, jobCodes: jobCodesOf(regs) };
                for (const c of cats) {
                    if (c === "ok") continue;
                    const entry: Entry = { ...base, detail: details[c] ?? "" };
                    if (c === "conflicting_dates") entry.typedDates = regs.map((r) => ({ jobCode: r.code, createdAt: r.at.toISOString(), date: r.raw, valid: !!r.typed }));
                    if (c === "would_change_open_job") {
                        entry.jobCodes = wouldChange.map((r) => r.code);
                        entry.detail = `anchor ${dayString(eff)}; open jobs typed ${wouldChange.map((r) => `${r.code}@${dayString(r.typed)}`).join(" ")}`;
                    }
                    if (c === "malformed_serial") entry.detail = malformed ?? "";
                    bump(c, entry);
                }
            }
            for (const l of linkResults.filter((x) => !x.linked && x.reason === "cycle")) {
                bump("cycle", { firmId: fid, serial: l.oldKey, jobCodes: [l.code], detail: `${l.oldKey} > ${l.newKey}` });
                bump("unlinked_sc_swap_refused", { firmId: fid, serial: l.newKey, jobCodes: [l.code], detail: "" });
            }
            for (const l of linkResults.filter((x) => !x.linked && (x.reason === "out_of_order" || x.reason === "same_serial"))) bump(`link_${l.reason}`, { firmId: fid, serial: l.oldKey, jobCodes: [l.code], detail: `${l.oldKey} > ${l.newKey}` });
            for (const c of replacedCycles.filter((x) => !x.linked)) bump("unlinked_sc_swap", { firmId: fid, serial: serialKeyOf(c.serial), jobCodes: [c.code], detail: "" });
            for (const c of collisions) bump("brand_collision", { firmId: fid, serial: c.key, jobCodes: [c.code], detail: "registered under another brand" });
            for (const k of placeholderSerials) bump("placeholder", { firmId: fid, serial: k, jobCodes: [], detail: `${placeholderCounts.get(k) ?? 0} jobs` });
            topPlaceholders[fid] = [...placeholderCounts.entries()].sort((x, y) => y[1] - x[1]).slice(0, 50).map(([value, count]) => ({ value, count }));
        }

        const categories: Record<string, number> = {};
        for (const [k, v] of Object.entries(lists)) categories[k] = new Set(v.map((e) => `${e.firmId}|${e.serial}|${e.detail}`)).size;
        const rootsN = rows.filter((r) => r.kind === "root").length;
        const summary = {
            reportVersion: 2,
            runId: args.runId,
            mode,
            database: dbName,
            startedAt: startedAt.toISOString(),
            finishedAt: new Date().toISOString(),
            counts: { ...counts, anchors: rows.length, roots: rootsN, replacements: rows.length - rootsN, skippedRuntimeAnchorEvents: skippedRuntime, grandfatheredApplied: grandfatherSummary.applied, grandfatheredAlreadyFlagged: grandfatherSummary.alreadyFlagged },
            categories,
        };
        const dedupe = (list: Entry[]) => [...new Map(list.map((e) => [`${e.firmId}|${e.serial}|${e.detail}`, e])).values()];
        const sampleChains = rows.filter((r) => r.kind === "replacement").slice(0, 20).map((r) => ({ firmId: r.firmId, chain: r.chain, rootDate: r.rootDate, categories: r.categories }));
        const exceptions = Object.fromEntries(Object.entries(lists).filter(([k]) => k !== "ok").map(([k, v]) => [k, dedupe(v)]));
        fs.writeFileSync(path.join(outDir, "report.json"), JSON.stringify({ summary, sampleChains, reissues, exceptions, topPlaceholders, rows }, null, 2));
        const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
        const columns: (keyof Row)[] = ["firmId", "serial", "kind", "rootSerial", "rootDate", "source", "chain", "jobs", "categories", "spreadDays", "warrantyMonths", "monthsAssumed", "oldEndLatestJob", "oldEndMax", "newEnd", "endShiftDays", "direction", "monthsLost", "grandfathered", "firstRegistrationDate", "keptDate", "firstJobCode", "keptJobCode", "jobList", "malformed", "jobKinds", "openJobs", "closedJobs", "jobStates"];
        fs.writeFileSync(
            path.join(outDir, "report.csv"),
            [columns.join(","), ...rows.map((r) => columns.map((c) => esc(c === "categories" ? r.categories.join("|") : r[c])).join(","))].join("\n")
        );
        if (args.apply) {
            await db.collection("serialAnchorBackfillRuns").updateOne({ runId: args.runId }, { $set: { ...summary, finishedAt: new Date() } }, { upsert: true });
        }
        console.log(JSON.stringify(summary, null, 2));
        console.log(`Report written to ${outDir}`);
    } finally {
        await dropScratch();
        await client.close();
    }
}

/** The per-row job columns: kinds present, open and closed counts, and "code:kind:status:open|closed" for each job. */
function jobColumns(refs: JobRef[]) {
    return {
        jobKinds: [...new Set(refs.map((j) => j.kind))].join("|"),
        openJobs: refs.filter((j) => j.open).length,
        closedJobs: refs.filter((j) => !j.open).length,
        jobStates: refs.map((j) => `${j.code}:${j.kind}:${j.status}:${j.open ? "open" : "closed"}`).join(" "),
    };
}

function oldItemOf(rma: any, oldSerial: string, job: { kind: "rma"; id: string; code: string }) {
    const key = String(oldSerial).trim().toUpperCase();
    for (const p of rma.servicedProducts ?? []) {
        for (const i of p.items ?? []) {
            if (String(i.serialNumber ?? "").trim().toUpperCase() === key) {
                return { purchaseDate: i.purchaseDate ? new Date(i.purchaseDate) : null, job, companyId: p.companyId, companyName: p.companyName, productId: p.productId, productName: p.productName };
            }
        }
    }
    return { purchaseDate: null, job };
}

async function rollback(db: Db, runId: string, apply: boolean, collection: string) {
    const col = db.collection(collection);
    const mine = await col.find({ backfillRunId: runId }).toArray();
    const edited = mine.filter((a: any) => (a.history ?? []).some((h: any) => h.byUserId));
    const deletable = mine.filter((a: any) => !edited.includes(a));
    console.log(`Run ${runId}: ${mine.length} anchors, ${deletable.length} can be rolled back, ${edited.length} kept because staff changed them since.`);
    if (!apply) {
        console.log("Dry run: nothing deleted. Add --apply to delete them.");
        return;
    }
    const res = await col.deleteMany({ _id: { $in: deletable.map((a: any) => a._id) } });
    await db.collection("serialAnchorBackfillRuns").updateOne({ runId }, { $set: { rolledBackAt: new Date(), rolledBackCount: res.deletedCount, keptEdited: edited.length } }, { upsert: true });
    console.log(`Deleted ${res.deletedCount} anchors.`);
}

main().catch((error) => {
    console.error(error);
    process.exit(1);
});
