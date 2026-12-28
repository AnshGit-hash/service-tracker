// lib/services/dataExport.service.ts
// Full data export of one firm (docs/ARCHITECTURE.md P2.11.6, PRD Q11, US-008). Both editions. It reads only, so it works in
// read-only access. One zip per export: `data/<collection>.jsonl` for every firm-scoped collection, a `csv/<collection>.csv`
// for each main list, `files.csv` (every stored file the data links to) and the files themselves while the total stays under
// 2 GB, `firm.json` and `manifest.json` with the row counts. The zip is stored under `exports/<firmId>/` in a PRIVATE bucket (never the public one) and the download link
// (this app's own route, never a storage URL) expires after 7 days. Every query is filtered by the firm id, and a stored file is included only when its object name sits
// under that firm's id (`<folder>/<firmId>/...`), so nothing of another firm can reach the archive.

import { ZipArchive } from "archiver";
import { randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm, stat, statfs } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { ObjectId, type Collection, type Document } from "mongodb";
import { appVersion } from "@/lib/license/revocation";
import { connectToDatabase } from "@/lib/mongodb";
import { HttpError } from "@/lib/security/validation";
import { getMinioClient } from "@/lib/storage/client";
import { getStorageConfig, objectNameFromUrl } from "@/lib/storage/config";
import { isSaas } from "@/lib/edition";

/** Files above this many entries are listed in `files.csv` only. */
const MAX_FILE_ENTRIES = 60_000;
export const EXPORT_LINK_TTL_SECONDS = 7 * 24 * 60 * 60;
/** Stored files are added to the zip only while their total stays under this (P2.11.6). The rest are listed in `files.csv`. */
export const EXPORT_FILES_MAX_BYTES = 2 * 1024 * 1024 * 1024;
const STALE_AFTER_MS = 30 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const SWEEP_EVERY_MS = 60 * 60 * 1000;
/** Per firm and 24 hours. Override with EXPORT_MAX_PER_DAY. */
const DEFAULT_MAX_EXPORTS_PER_DAY = 3;
/** The finished zip may not be bigger than this (the stored files alone are capped at 2 GB). Override with EXPORT_ZIP_MAX_BYTES. */
const DEFAULT_ZIP_MAX_BYTES = 3 * 1024 * 1024 * 1024;

const positiveNumber = (raw: string | undefined, fallback: number) => (Number.isFinite(Number(raw)) && Number(raw) > 0 ? Number(raw) : fallback);
const maxExportsPerDay = () => positiveNumber(process.env.EXPORT_MAX_PER_DAY, DEFAULT_MAX_EXPORTS_PER_DAY);
const zipMaxBytes = () => positiveNumber(process.env.EXPORT_ZIP_MAX_BYTES, DEFAULT_ZIP_MAX_BYTES);

/** The bucket exports live in: not the public one, so no anonymous-read policy can ever expose a zip. STORAGE_PRIVATE_BUCKET overrides. */
export function exportBucket(): string {
    return process.env.STORAGE_PRIVATE_BUCKET?.trim() || `${getStorageConfig().bucket}-private`;
}

const checkedBuckets = new Set<string>();

/** True when a bucket policy lets anyone (`Principal: "*"`) read. */
function grantsPublicRead(policy: string): boolean {
    try {
        const statements = [(JSON.parse(policy) as { Statement?: unknown }).Statement ?? []].flat() as { Effect?: string; Principal?: unknown }[];
        return statements.some((st) => st.Effect === "Allow" && (st.Principal === "*" || JSON.stringify(st.Principal ?? "").includes('"*"')));
    } catch {
        return true; // a policy we cannot read is not proof of privacy
    }
}

/**
 * The private export bucket: created when it is missing (no policy is set), and refused when it has a public policy. Checked once
 * per process and logged either way, so a deploy that exposed it shows up in the log and no zip is ever written there.
 */
async function ensureExportBucket(bucket: string): Promise<void> {
    if (checkedBuckets.has(bucket)) return;
    const client = getMinioClient();
    if (!(await client.bucketExists(bucket))) {
        await client.makeBucket(bucket);
        console.info(`[export] created the private export bucket "${bucket}" with no public policy`);
    }
    let policy = "";
    try {
        policy = await client.getBucketPolicy(bucket);
    } catch (error) {
        if ((error as { code?: string })?.code !== "NoSuchBucketPolicy") {
            // The policy cannot be read (for example the key may not read policies): do not block exports, but say so.
            console.warn(`[export] could not read the policy of the export bucket "${bucket}"; check it is private with: mc anonymous get <alias>/${bucket}`);
            return;
        }
    }
    if (policy && grantsPublicRead(policy)) {
        console.error(`[export] the export bucket "${bucket}" has a public policy. Refusing to store exports there. Remove it with: mc anonymous set none <alias>/${bucket}`);
        throw new Error("The export bucket is not private");
    }
    checkedBuckets.add(bucket);
    console.info(`[export] the export bucket "${bucket}" is private`);
}

/** Test hook: forget which buckets were already checked. */
export function resetExportBucketChecks(): void {
    checkedBuckets.clear();
}

class ExportTooLarge extends Error {}

const GB = 1024 * 1024 * 1024;
/** Whatever else the server does, an export needs room to stage its files and the zip: at least this much free. */
const MIN_FREE_BYTES = 5 * GB;

/** Free space (bytes) where the export is staged. */
async function stagingFreeBytes(): Promise<number> {
    const info = await statfs(tmpdir());
    return Number(info.bavail) * Number(info.bsize);
}

/**
 * 503 `EXPORT_DISK_LOW` when the staging folder is short of space: the files (up to 2 GB) and the zip are both on disk at once,
 * so twice the biggest possible set, and never less than 5 GB. Better a clear refusal now than a full disk for every firm.
 */
async function assertStagingSpace(): Promise<void> {
    const needed = Math.max(2 * EXPORT_FILES_MAX_BYTES, MIN_FREE_BYTES);
    let free: number;
    try {
        free = await stagingFreeBytes();
    } catch (error) {
        console.error(`[export] could not read the free disk space: ${error instanceof Error ? error.message : "unknown error"}`);
        return; // cannot measure: do not block exports on that
    }
    if (free < needed) {
        console.error(`[export] refused: ${Math.round(free / GB * 10) / 10} GB free in the staging folder, ${Math.round(needed / GB * 10) / 10} GB needed`);
        throw new HttpError("The server does not have enough free disk space to build an export right now. Try again later or contact support.", 503, { code: "EXPORT_DISK_LOW" });
    }
}
const COLLECTION = "dataExports";

export type ExportStatus = "queued" | "running" | "ready" | "failed" | "expired";

interface ExportDocument {
    _id: ObjectId;
    firmId: ObjectId;
    status: ExportStatus;
    /** True while queued or running. A partial unique index on it allows one active export per firm. */
    active: boolean;
    requestedBy: { id: string; name: string; role: string };
    createdAt: Date;
    startedAt?: Date;
    heartbeatAt?: Date;
    finishedAt?: Date;
    objectName?: string;
    /** The bucket the zip is in. Missing on zips made before exports moved to a private bucket (they are in the public one). */
    bucket?: string;
    bytes?: number;
    expiresAt?: Date;
    counts?: Record<string, number>;
    error?: string;
}

/** Firm-scoped collections: all keyed by `firmId` (ObjectId). `csv` marks the main lists that also get a CSV. */
export const COLLECTIONS: { name: string; csv?: boolean }[] = [
    { name: "users", csv: true },
    { name: "contacts", csv: true },
    { name: "companies", csv: true },
    { name: "products", csv: true },
    { name: "serviceRequests", csv: true },
    { name: "deletedServiceRequests" },
    { name: "preServiceRequests" },
    { name: "repairCycles" },
    { name: "serialPurchaseAnchors" },
    { name: "replacementStock", csv: true },
    { name: "directStockBills", csv: true },
    { name: "transportChallans", csv: true },
    { name: "service_contacts", csv: true },
    { name: "installations", csv: true },
    { name: "onSiteRequests", csv: true },
    { name: "onSiteBranches" },
    { name: "branchUnits" },
    { name: "branchParts" },
    { name: "branchTransfers" },
    { name: "branchStockMovements" },
    { name: "warrantyBrands", csv: true },
    { name: "warrantyProducts", csv: true },
    { name: "warrantyBatches" },
    { name: "warrantySerials", csv: true },
    { name: "warrantyMisses" },
    { name: "notifications" },
    { name: "transactions" },
];

/** Never exported, in any collection or at any depth: credentials, secrets and one-time codes (`pendingOtp`, `closureOtpUsed`, `otp`). */
const SECRET_KEY = /^(password|passwordHash|apiKey)$|^otp|Otp|secret|token/i;

export function withoutSecrets<T>(value: T): T {
    if (Array.isArray(value)) return value.map(withoutSecrets) as T;
    if (value && typeof value === "object" && !(value instanceof ObjectId) && !(value instanceof Date) && !Buffer.isBuffer(value)) {
        return Object.fromEntries(Object.entries(value).filter(([key]) => !SECRET_KEY.test(key)).map(([key, item]) => [key, withoutSecrets(item)])) as T;
    }
    return value;
}

async function exportsCollection() {
    startExportSweep();
    const { db } = await connectToDatabase();
    const collection = db.collection<ExportDocument>(COLLECTION);
    await collection.createIndex({ firmId: 1 }, { unique: true, partialFilterExpression: { active: true }, name: "one_active_export_per_firm" });
    await collection.createIndex({ firmId: 1, createdAt: -1 });
    return collection;
}

/** Deletes every firm's zips whose 7 days are over. Safe to run at any time and from several processes. */
export async function sweepExpiredExports(now: Date = new Date()): Promise<number> {
    const collection = await exportsCollection();
    const old = await collection.find({ status: "ready", expiresAt: { $lte: now } }).toArray();
    for (const doc of old) {
        await deleteExportObject(doc);
        await collection.updateOne({ _id: doc._id }, { $set: { status: "expired" } });
    }
    return old.length;
}

const SWEEP_KEY = Symbol.for("smartcare.export.sweep");

/** Starts the hourly expiry sweep once per process (lazily, the first time exports are touched). It never keeps the process alive. */
export function startExportSweep(): void {
    const holder = globalThis as Record<symbol, unknown>;
    if (holder[SWEEP_KEY]) return;
    const timer = setInterval(() => void sweepExpiredExports().catch((error) => console.error(`[export] sweep failed: ${error instanceof Error ? error.message : "unknown error"}`)), SWEEP_EVERY_MS);
    timer.unref();
    holder[SWEEP_KEY] = timer;
}

/** The zip, streamed to disk with `archiver`: entries are added one at a time and each is deflated as it streams. */
export class ExportArchive {
    private readonly archive = new ZipArchive({ zlib: { level: 6 } });
    private readonly closed: Promise<void>;
    private readonly failed: Promise<never>;
    private entries = 0;

    constructor(path: string) {
        const out = createWriteStream(path);
        this.closed = new Promise<void>((resolve, reject) => {
            out.on("close", resolve);
            out.on("error", reject);
            this.archive.on("error", reject);
        });
        this.failed = new Promise<never>((_resolve, reject) => {
            out.on("error", reject);
            this.archive.on("error", reject);
        });
        this.failed.catch(() => undefined); // surfaced through the awaits below, never as an unhandled rejection
        this.archive.pipe(out);
    }

    get entryCount(): number {
        return this.entries;
    }

    /** Appends one entry and resolves when it has been fully read and written (so the next one starts only then). */
    async addStream(name: string, source: AsyncIterable<Buffer | Uint8Array | string> | Readable): Promise<void> {
        const done = new Promise<void>((resolve) => {
            const onEntry = (entry: { name?: string }) => {
                if (entry.name !== name) return;
                this.archive.off("entry", onEntry);
                resolve();
            };
            this.archive.on("entry", onEntry);
        });
        this.archive.append(source instanceof Readable ? source : Readable.from(source), { name });
        await Promise.race([done, this.failed]);
        this.entries++;
    }

    addText(name: string, text: string): Promise<void> {
        return this.addStream(name, (async function* () { yield text; })());
    }

    async finish(): Promise<void> {
        await this.archive.finalize();
        await Promise.race([this.closed, this.failed]);
    }

    abort(): void {
        this.archive.abort();
    }
}

// ---- starting and reading ------------------------------------------------------------------------------------------------

export interface ExportActor {
    id: string;
    name: string;
    role: string;
}

/**
 * Queues an export and starts it in the background. Returns at once with the id and a `done` promise (used by tests; the route
 * ignores it). 409 `EXPORT_RUNNING` when this firm already has one queued or running; 429 `EXPORT_LIMIT` after the daily number; 503 `EXPORT_DISK_LOW` when the staging disk is short of space.
 */
export async function startExport(firmId: string, actor: ExportActor): Promise<{ id: string; status: "queued"; done: Promise<void> }> {
    if (!ObjectId.isValid(firmId)) throw new HttpError("No firm.", 403);
    const collection = await exportsCollection();
    const firmOid = new ObjectId(firmId);
    await expireOldExports(firmOid);
    // A job that died with the server must not block the firm for ever.
    await collection.updateMany({ firmId: firmOid, active: true, heartbeatAt: { $lt: new Date(Date.now() - STALE_AFTER_MS) } }, { $set: { status: "failed", active: false, error: "The export was interrupted.", finishedAt: new Date() } });
    const recent = await collection.countDocuments({ firmId: firmOid, createdAt: { $gte: new Date(Date.now() - DAY_MS) } });
    if (recent >= maxExportsPerDay()) {
        throw new HttpError(`You can start ${maxExportsPerDay()} exports per day. Try again tomorrow.`, 429, { code: "EXPORT_LIMIT", retryAfterSeconds: Math.ceil(DAY_MS / 1000) });
    }
    await assertStagingSpace();
    const doc: ExportDocument = { _id: new ObjectId(), firmId: firmOid, status: "queued", active: true, requestedBy: { id: actor.id, name: actor.name, role: actor.role }, createdAt: new Date(), heartbeatAt: new Date() };
    try {
        await collection.insertOne(doc);
    } catch (error) {
        if ((error as { code?: number }).code === 11000) {
            const running = await collection.findOne({ firmId: firmOid, active: true });
            throw new HttpError("An export is already running for this firm.", 409, { code: "EXPORT_RUNNING", ...(running ? { id: running._id.toString() } : {}) });
        }
        throw error;
    }
    const done = new Promise<void>((resolve) => setImmediate(() => void runExport(doc._id).finally(resolve)));
    return { id: doc._id.toString(), status: "queued", done };
}

/** Turns a stored export into the API view, expiring it (and deleting its zip) when its 7 days are over. */
async function viewOf(doc: ExportDocument, now: Date) {
    const collection = await exportsCollection();
    let status = doc.status;
    if (status === "ready" && doc.expiresAt && doc.expiresAt.getTime() <= now.getTime()) {
        status = "expired";
        await deleteExportObject(doc);
        await collection.updateOne({ _id: doc._id }, { $set: { status: "expired" } });
    }
    const id = doc._id.toString();
    const base = { id, status, createdAt: doc.createdAt.toISOString(), ...(doc.counts ? { counts: doc.counts } : {}), ...(doc.error ? { error: doc.error } : {}) };
    if (status !== "ready" || !doc.objectName || !doc.expiresAt) return base;
    return { ...base, bytes: doc.bytes, downloadUrl: `/api/firm-admin/exports/${id}/download`, expiresAt: doc.expiresAt.toISOString() };
}

/**
 * API.md: `{ id, status, createdAt, bytes?, downloadUrl?, expiresAt?, counts?, error? }`; `downloadUrl` is the app's own
 * download route. Only the firm's own exports are visible (404 otherwise).
 */
export async function getExport(firmId: string, id: string, now: Date = new Date()) {
    if (!ObjectId.isValid(id) || !ObjectId.isValid(firmId)) throw new HttpError("Export not found.", 404);
    const doc = await (await exportsCollection()).findOne({ _id: new ObjectId(id), firmId: new ObjectId(firmId) });
    if (!doc) throw new HttpError("Export not found.", 404);
    return viewOf(doc, now);
}

/** The firm's latest 10 exports, newest first. Always filtered by the caller's firm. */
export async function listExports(firmId: string, now: Date = new Date()) {
    if (!ObjectId.isValid(firmId)) throw new HttpError("No firm.", 403);
    const docs = await (await exportsCollection()).find({ firmId: new ObjectId(firmId) }).sort({ createdAt: -1, _id: -1 }).limit(10).toArray();
    return { exports: await Promise.all(docs.map((doc) => viewOf(doc, now))) };
}

/**
 * The zip of a ready export, streamed from storage (no storage URL is ever handed out). 404 for another firm's export, one that
 * is not ready, or one past its 7 days (which is also deleted).
 */
export async function openExportDownload(firmId: string, id: string, now: Date = new Date()): Promise<{ stream: Readable; bytes: number; filename: string }> {
    const view = await getExport(firmId, id, now); // 404 for another firm; marks and deletes an expired one
    if (view.status !== "ready") throw new HttpError("Export not found.", 404);
    const doc = (await (await exportsCollection()).findOne({ _id: new ObjectId(id), firmId: new ObjectId(firmId) }))!;
    const stream = (await getMinioClient().getObject(doc.bucket ?? getStorageConfig().bucket, doc.objectName!)) as Readable;
    return { stream, bytes: doc.bytes ?? 0, filename: `smartcare-export-${doc.createdAt.toISOString().slice(0, 10)}.zip` };
}

async function deleteExportObject(doc: ExportDocument): Promise<void> {
    if (!doc.objectName) return;
    try {
        await getMinioClient().removeObject(doc.bucket ?? getStorageConfig().bucket, doc.objectName);
    } catch (error) {
        console.error(`[export] could not remove ${doc.objectName}: ${error instanceof Error ? error.message : "unknown error"}`);
    }
}

/** Removes the stored zips of this firm whose links have expired. */
async function expireOldExports(firmOid: ObjectId): Promise<void> {
    const collection = await exportsCollection();
    const old = await collection.find({ firmId: firmOid, status: "ready", expiresAt: { $lte: new Date() } }).toArray();
    for (const doc of old) {
        await deleteExportObject(doc);
        await collection.updateOne({ _id: doc._id }, { $set: { status: "expired" } });
    }
}

// ---- the job -------------------------------------------------------------------------------------------------------------

function csvCell(value: unknown): string {
    let text = value === null || value === undefined ? "" : typeof value === "string" ? value : value instanceof Date ? value.toISOString() : typeof value === "object" ? JSON.stringify(value) : String(value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`; // spreadsheet formula guard
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** The ids a record carries for itself: what an older object's file name may be (`slips/<rmaNumber>.pdf`). */
export function ownIdentifiers(doc: Document): Set<string> {
    return new Set([doc._id, doc.rmaNumber, doc.ticket, doc.ticketNumber].filter((v) => typeof v === "string" || v instanceof ObjectId).map(String));
}

/** The file name without folders and extension: `slips/RMA-9.pdf` -> `RMA-9`. */
const baseName = (objectName: string) => (objectName.split("/").pop() ?? "").replace(/\.[^.]*$/, "");

/**
 * Every string anywhere in the document that is a link into this install's storage. `legacyOk` receives the older, firm-less names
 * (`slips/<rma>.pdf`) that this very record may claim: the link must be exactly `<storage>/<key>` (no query), and the key's file name
 * must be this record's own id or number. Another firm's file can only be reached by guessing its record's number AND storing it as
 * one's own, which the exact-name rule rules out.
 */
export function collectObjectNames(value: unknown, found: Set<string>, legacyOk: Set<string>, own: Set<string>): void {
    if (typeof value === "string") {
        const name = objectNameFromUrl(value);
        if (!name) return;
        try {
            const key = decodeURIComponent(name.split("?")[0]);
            found.add(key);
            if (name === key && isLegacyObject(key) && own.has(baseName(key))) legacyOk.add(key);
        } catch {
            // a stray "%" in a stored string: not a link we can follow, skip it
        }
    } else if (Array.isArray(value)) {
        for (const item of value) collectObjectNames(item, found, legacyOk, own);
    } else if (value && typeof value === "object" && !(value instanceof ObjectId) && !(value instanceof Date)) {
        for (const item of Object.values(value)) collectObjectNames(item, found, legacyOk, own);
    }
}

/** `<folder>/<firmId>/<file>`: the only shape of object this install writes for a firm. Anything else is not the firm's. */
export function isFirmObject(objectName: string, firmId: string): boolean {
    const parts = objectName.split("/");
    return parts.length >= 3 && parts[1] === firmId && !parts.includes("..") && !parts.includes("");
}

async function* jsonLines(docs: AsyncIterable<Document>, counter: { count: number }, files: Set<string>, legacyOk: Set<string>): AsyncGenerator<string> {
    for await (const doc of docs) {
        counter.count++;
        collectObjectNames(doc, files, legacyOk, ownIdentifiers(doc));
        yield JSON.stringify(doc) + "\n";
    }
}

async function runExport(id: ObjectId): Promise<void> {
    const collection = await exportsCollection();
    const doc = await collection.findOne({ _id: id });
    if (!doc) return;
    const workDir = await mkdtemp(join(tmpdir(), "smartcare-export-"));
    const zipPath = join(workDir, "export.zip");
    const zip = new ExportArchive(zipPath);
    const beat = () => collection.updateOne({ _id: id }, { $set: { heartbeatAt: new Date() } });
    try {
        await collection.updateOne({ _id: id }, { $set: { status: "running", startedAt: new Date(), heartbeatAt: new Date() } });
        const firmId = doc.firmId.toString();
        const { db } = await connectToDatabase();
        const counts: Record<string, number> = {};
        const objectNames = new Set<string>();
        const legacyOk = new Set<string>();
        const startedAt = new Date();

        const firm = await db.collection("firms").findOne({ _id: doc.firmId });
        await zip.addText("firm.json", JSON.stringify(firm ? withoutSecrets(firm) : null, null, 2));

        for (const { name, csv } of COLLECTIONS) {
            const filter = { firmId: doc.firmId };
            const project = (d: Document) => withoutSecrets(d);
            const counter = { count: 0 };
            const cursor = db.collection(name).find(filter).sort({ _id: 1 });
            await zip.addStream(`data/${name}.jsonl`, jsonLines(mapAsync(cursor, project), counter, objectNames, legacyOk));
            counts[name] = counter.count;
            if (csv && counter.count > 0) await addCsv(zip, db.collection(name), filter, name, project);
            await beat();
        }

        const files = await addFiles(zip, firmId, objectNames, legacyOk, beat);
        await zip.addText("files.csv", ["objectName,bytes,included,reason", ...files.map((f) => [f.objectName, f.bytes ?? "", f.included ? "yes" : "no", f.reason ?? ""].map(csvCell).join(","))].join("\r\n") + "\r\n");
        await zip.addText(
            "manifest.json",
            JSON.stringify(
                { version: 1, exportId: id.toString(), firmId, firmName: firm?.name ?? null, appVersion: appVersion(), createdAt: startedAt.toISOString(), collections: counts, files: { linked: files.length, included: files.filter((f) => f.included).length, bytesIncluded: files.filter((f) => f.included).reduce((sum, f) => sum + (f.bytes ?? 0), 0) } },
                null,
                2,
            ),
        );
        await zip.finish();

        const bucket = exportBucket();
        const objectName = `exports/${firmId}/${id.toString()}-${randomBytes(8).toString("hex")}.zip`;
        const bytes = (await stat(zipPath)).size;
        if (bytes > zipMaxBytes()) throw new ExportTooLarge();
        await ensureExportBucket(bucket);
        await getMinioClient().fPutObject(bucket, objectName, zipPath, { "Content-Type": "application/zip" });
        const finishedAt = new Date();
        await collection.updateOne(
            { _id: id },
            { $set: { status: "ready", active: false, finishedAt, objectName, bucket, bytes, counts, expiresAt: new Date(finishedAt.getTime() + EXPORT_LINK_TTL_SECONDS * 1000) } },
        );
        await removePreviousZips(doc.firmId, id);
    } catch (error_) {
        zip.abort();
        console.error(`[export] export ${id.toString()} failed: ${error_ instanceof Error ? error_.message : "unknown error"}`);
        const error = error_ instanceof ExportTooLarge ? "The export is too large to build in one go. Contact support." : "The export could not be completed. Try again, or contact support.";
        await collection.updateOne({ _id: id }, { $set: { status: "failed", active: false, finishedAt: new Date(), error } });
    } finally {
        await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
}

/** A new zip replaces the firm's older ones, so a firm never holds more than one at a time. */
async function removePreviousZips(firmOid: ObjectId, keep: ObjectId): Promise<void> {
    const collection = await exportsCollection();
    for (const old of await collection.find({ firmId: firmOid, status: "ready", _id: { $ne: keep } }).toArray()) {
        await deleteExportObject(old);
        await collection.updateOne({ _id: old._id }, { $set: { status: "expired" } });
    }
}

async function* mapAsync<T, R>(source: AsyncIterable<T>, fn: (item: T) => R): AsyncGenerator<R> {
    for await (const item of source) yield fn(item);
}

/** CSV of a main list: top-level fields, nested values as JSON. Two passes keep memory flat (columns first, then rows). */
async function addCsv(zip: ExportArchive, source: Collection<Document>, filter: Document, name: string, project: (d: Document) => Document): Promise<void> {
    const columns = new Set<string>();
    for await (const raw of source.find(filter).sort({ _id: 1 })) for (const key of Object.keys(project(raw))) columns.add(key);
    const header = [...columns];
    await zip.addStream(
        `csv/${name}.csv`,
        (async function* () {
            yield header.map(csvCell).join(",") + "\r\n";
            for await (const raw of source.find(filter).sort({ _id: 1 })) {
                const doc = project(raw);
                yield header.map((key) => csvCell(doc[key])).join(",") + "\r\n";
            }
        })(),
    );
}

/**
 * Objects written by the SaaS server before files were kept under `<folder>/<firmId>/` (for example `slips/<rma>.pdf`). They carry
 * no firm id, so they are attributed through the exporting firm's own records (see `collectObjectNames`: the record's own number must
 * be the file name). Anything with an id in its path, anything under `exports/` and anything odd is refused. Only SaaS has such objects.
 */
export function isLegacyObject(objectName: string): boolean {
    if (!isSaas()) return false;
    const parts = objectName.split("/");
    const hasId = parts.some((part) => /^[a-f0-9]{24}$/i.test(part));
    return parts.length >= 2 && !hasId && parts[0] !== "exports" && !parts.includes("..") && !parts.includes("") && !parts.includes(".");
}

interface FileRow {
    objectName: string;
    bytes?: number;
    included: boolean;
    reason?: string;
}

/** Adds the firm's stored files while the total is under 2 GB. Others are listed with the reason they are not in the zip. */
async function addFiles(zip: ExportArchive, firmId: string, objectNames: Set<string>, legacyOk: Set<string>, beat: () => Promise<unknown>): Promise<FileRow[]> {
    const { bucket } = getStorageConfig();
    const client = getMinioClient();
    const rows: FileRow[] = [];
    let total = 0;
    for (const objectName of [...objectNames].sort()) {
        const legacy = !isFirmObject(objectName, firmId) && legacyOk.has(objectName);
        if (!isFirmObject(objectName, firmId) && !legacy) {
            rows.push({ objectName, included: false, reason: "not stored under this firm or not attributable to one of its records" });
            continue;
        }
        await beat();
        try {
            const { size } = await client.statObject(bucket, objectName);
            if (total + size > EXPORT_FILES_MAX_BYTES) rows.push({ objectName, bytes: size, included: false, reason: "over the 2 GB size cap" });
            else if (zip.entryCount >= MAX_FILE_ENTRIES) rows.push({ objectName, bytes: size, included: false, reason: "too many files for one archive" });
            else {
                await zip.addStream(`files/${objectName}`, await client.getObject(bucket, objectName));
                total += size;
                rows.push({ objectName, bytes: size, included: true, ...(legacy ? { reason: "older path, attributed by this firm's own record" } : {}) });
            }
        } catch {
            rows.push({ objectName, included: false, reason: "file not found in storage" });
        }
    }
    return rows;
}
