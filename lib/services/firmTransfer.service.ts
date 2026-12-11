// lib/services/firmTransfer.service.ts
// SaaS -> lifetime hand-over of one firm's data (docs/ARCHITECTURE.md P2.14, PRD US-019). Founder-run through
// scripts/lic/export-firm.ts and scripts/lic/import-firm.ts; the CLI only parses arguments and prints.
//
// Export (on the SaaS server) is strictly read-only: it gets the database through `readOnlyDb`, which refuses everything but
// find / findOne / countDocuments, and a storage handle that can only stat and read. It writes a directory:
//   manifest.json  per-collection counts, file counts, source storage bases, SHA-256 of every data file (written last)
//   firm.json      the firm document without secrets
//   data/<collection>.jsonl   canonical Extended JSON, one document per line (ObjectIds and dates keep their types)
//   files/<object name>       the stored files the data links to, files.json lists each with size, SHA-256 and the reason a file was left out
// What is carried (P2.14): the firm, every firm-scoped collection, staff users WITH their password hashes (so staff keep their
// logins), customer accounts the firm has a real tie to (its records reference the account by id, OR the firm has a repair record
// -- a service request, on-site ticket or pre-RMA -- for that phone; a phone only in its contacts list does not count). Only name,
// phone, email, role, status, createdAt travel; NO password, address or pincode (they reset the password). And the firm's counters.
// What is not: service-center accounts, notifications, audit, other firms' data, OTPs, tokens, API secrets, device tokens.
//
// Import (inside the new install, after wizard steps 1-4) keeps every `_id`, maps the exported firm id onto the wizard-created
// firm, copies the files to the new firm's folder in the install's storage, rewrites storage URLs to the install's own base and
// checks that the per-collection counts equal the manifest. It refuses anything that is not a fresh single-firm install, and
// undoes its own inserts when anything fails.

import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { chmod, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import { createInterface } from "node:readline";
import { Readable, Transform, Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { BSON, ObjectId, type Collection, type Db, type Document } from "mongodb";
import { edition as currentEdition } from "@/lib/edition";
import { INSTALL_ID } from "@/lib/license/source";
import { appVersion } from "@/lib/license/revocation";
import { COLLECTIONS, collectObjectNames, isFirmObject, ownIdentifiers, withoutSecrets } from "@/lib/services/dataExport.service";
import { getMinioClient } from "@/lib/storage/client";
import { getStorageConfig } from "@/lib/storage/config";

const { EJSON } = BSON;

export const TRANSFER_VERSION = 1;
const BATCH = 500;

/** Roles that are the firm's own staff. Customers are handled separately; service-center accounts and masters never travel. */
export const STAFF_ROLES = ["firmAdmin", "employee", "engineer", "branchManager"];

/** Firm-scoped collections that travel as they are: the in-app export's list, without users (special) and notifications (P2.14 skips them). */
export const DATA_COLLECTIONS = COLLECTIONS.map((c) => c.name).filter((name) => name !== "users" && name !== "notifications");

/** Order of the data files and of the import. Staff first, customers after the records that reference them. */
const ALL_COLLECTIONS = ["users", ...DATA_COLLECTIONS, "customers", "counters"];

const FIRM_FIELDS_NOT_CARRIED = /^(_id|type|createdAt)$|^(subscription|entitlement|plan|monthlyRequest|legacy|license)/i;

export class TransferRefused extends Error {
    constructor(public readonly problems: string[]) {
        super(problems.join("\n"));
    }
}

export class ObjectMissing extends Error {}

const cleanFailures = new WeakSet<object>();

/**
 * True when a failed import left nothing behind: it was refused before any write (`TransferRefused`), or it failed and its own
 * rollback finished. False for anything that may have left partial state (a failed rollback, a lost record, an unknown error).
 */
export function leftNothingBehind(error: unknown): boolean {
    return error instanceof TransferRefused || (typeof error === "object" && error !== null && cleanFailures.has(error));
}

// ---- storage ------------------------------------------------------------------------------------------------------------

export interface SourceStorage {
    stat(name: string): Promise<{ size: number; contentType?: string }>;
    read(name: string): Promise<Readable>;
}

export interface TargetStorage extends SourceStorage {
    write(name: string, body: Readable, size: number, contentType?: string): Promise<void>;
    /** Deletes a copied file (used by `--undo`). */
    remove?(name: string): Promise<void>;
}

/** This process's MinIO bucket (from its own environment). The client is created on first use, so a run with no files needs no keys. */
export function minioStorage(): TargetStorage {
    const { bucket } = getStorageConfig();
    return {
        async stat(name) {
            try {
                const info = await getMinioClient().statObject(bucket, name);
                return { size: info.size, contentType: info.metaData?.["content-type"] };
            } catch (error) {
                const code = (error as { code?: string })?.code;
                if (code === "NotFound" || code === "NoSuchKey") throw new ObjectMissing(name);
                throw error;
            }
        },
        async read(name) {
            return (await getMinioClient().getObject(bucket, name)) as Readable;
        },
        async write(name, body, size, contentType) {
            await getMinioClient().putObject(bucket, name, body, size, contentType ? { "Content-Type": contentType } : undefined);
        },
        async remove(name) {
            await getMinioClient().removeObject(bucket, name);
        },
    };
}

// ---- read-only database -------------------------------------------------------------------------------------------------

const READ_METHODS = new Set(["find", "findOne", "countDocuments"]);

function refuse(what: string): never {
    throw new Error(`Read-only export: ${what} is not allowed.`);
}

/** The database as the export sees it: collections can be read, nothing else is reachable (no insert, update, delete, drop, command). */
export function readOnlyDb(db: Db): Db {
    return new Proxy(db, {
        get(target, prop) {
            if (typeof prop === "symbol") return undefined;
            if (prop === "databaseName") return target.databaseName;
            if (prop === "collection") return (name: string) => readOnlyCollection(target.collection(name));
            return refuse(`db.${prop}`);
        },
    });
}

function readOnlyCollection(collection: Collection<Document>): Collection<Document> {
    return new Proxy(collection, {
        get(target, prop) {
            if (typeof prop === "symbol") return undefined;
            if (prop === "collectionName") return target.collectionName;
            if (READ_METHODS.has(prop)) return (target as unknown as Record<string, (...a: unknown[]) => unknown>)[prop].bind(target);
            return refuse(`collection.${prop}`);
        },
    });
}

// ---- small helpers ------------------------------------------------------------------------------------------------------

export interface TransferManifest {
    version: number;
    exportId: string;
    createdAt: string;
    appVersion: string;
    source: { firmId: string; firmName: string | null; database: string; storageBases: string[] };
    /** Document count per file, `users` = staff, `customers`, `counters` and the firm-scoped collections. */
    collections: Record<string, number>;
    /** Which customer accounts moved and why (counts only). Customers without a moved account sign up again with the same phone and their history reappears. */
    customers?: { moved: number; byReference: number; byRepairPhone: number; repairPhonesWithoutAccount: number };
    /** What was left out on purpose (counts only, no personal data). */
    skipped: { notifications: number; accountsByRole: Record<string, number> };
    files: { linked: number; included: number; notIncluded: number; bytes: number };
    /** SHA-256 of every data file (by collection name) and of `firm.json` and `files.json`. */
    sha256: Record<string, string>;
}

export interface FileRow {
    key: string;
    included: boolean;
    bytes?: number;
    sha256?: string;
    contentType?: string;
    /** An older SaaS object with no firm id in its path, attributed to the firm through one of its own records. */
    legacy?: boolean;
    reason?: string;
}

const isPlain = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(value));
const isObjectId = (value: unknown): value is ObjectId => !!value && typeof value === "object" && (value as { _bsontype?: string })._bsontype === "ObjectId";
const FIRM_ID = /^[a-f0-9]{24}$/i;
/** A firm id as 24 hex characters (any case), normalised to lower case; anything else (such as a 12-character string) is refused. */
export function parseFirmId(text: unknown): string {
    if (typeof text !== "string" || !FIRM_ID.test(text)) throw new Error("--firm must be a firm id (24 hexadecimal characters).");
    return text.toLowerCase();
}
const USER_REF_KEY = /user|customer/i;
/** Every ObjectId stored under a key that names a user or customer (`customerUserId`, `createdByUserId`, ...), at any depth. */
function collectUserRefs(value: unknown, found: Set<string>, key = ""): void {
    if (isObjectId(value)) {
        if (USER_REF_KEY.test(key)) found.add(value.toHexString());
    } else if (Array.isArray(value)) for (const item of value) collectUserRefs(item, found, key);
    else if (isPlain(value)) for (const [k, item] of Object.entries(value)) collectUserRefs(item, found, k);
}
/** What a carried customer account keeps: enough to sign in and reset the password. No password, address, area, pincode or device data. */
const CUSTOMER_FIELDS = ["_id", "name", "phone", "email", "role", "status", "createdAt"];
const customerAccount = (doc: Document): Document => ({ ...Object.fromEntries(CUSTOMER_FIELDS.filter((k) => doc[k] !== undefined).map((k) => [k, doc[k]])), firmId: null });
const digitsOf = (phone: unknown) => (typeof phone === "string" ? phone.replace(/\D/g, "").slice(-10) : "");

/** A path under `root` for a relative name taken from data: refuses anything that would leave it. */
function safeJoin(root: string, relative: string): string {
    const base = resolve(root);
    const full = resolve(base, relative);
    if (!full.startsWith(base + sep)) throw new Error(`Refusing an unsafe path: ${relative}`);
    return full;
}

function hashing() {
    const hash = createHash("sha256");
    let bytes = 0;
    let lines = 0;
    const tap = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
            hash.update(chunk);
            bytes += chunk.length;
            for (const byte of chunk) if (byte === 10) lines++;
            callback(null, chunk);
        },
    });
    return { tap, digest: () => hash.digest("hex"), bytes: () => bytes, lines: () => lines };
}

const discard = () => new Writable({ write: (_chunk, _encoding, callback) => callback() });

async function* mapAsync<T, R>(source: AsyncIterable<T>, fn: (item: T) => R): AsyncGenerator<R> {
    for await (const item of source) yield fn(item);
}

/** Writes documents as canonical Extended JSON lines. With no directory (dry run) it only counts and hashes. */
async function writeJsonl(outDir: string | null, relative: string, docs: AsyncIterable<Document>): Promise<{ count: number; sha256: string }> {
    const hash = createHash("sha256");
    let count = 0;
    async function* lines() {
        for await (const doc of docs) {
            const line = `${EJSON.stringify(doc, { relaxed: false })}\n`;
            count++;
            hash.update(line);
            yield line;
        }
    }
    if (outDir) {
        const path = safeJoin(outDir, relative);
        await mkdir(dirname(path), { recursive: true, mode: 0o700 });
        await pipeline(Readable.from(lines()), createWriteStream(path, { mode: 0o600 }));
    } else {
        await pipeline(Readable.from(lines()), discard());
    }
    return { count, sha256: hash.digest("hex") };
}

/** The output folder must not exist yet or be empty, so an export never mixes with something else. */
export async function assertFreshOutDir(outDir: string): Promise<void> {
    const entries = await readdir(outDir).catch((error: { code?: string }) => (error.code === "ENOENT" ? null : Promise.reject(error)));
    if (entries && entries.length > 0) throw new Error(`The output folder ${outDir} is not empty. Give a new or empty folder.`);
}

// ---- export -------------------------------------------------------------------------------------------------------------

export interface ExportInput {
    db: Db;
    storage: SourceStorage;
    firmId: string;
    /** `null` = dry run: everything is read and counted, nothing is written. */
    outDir: string | null;
    /** The bases a stored link may start with on this server (`getStorageConfig().acceptedBases`). */
    storageBases: string[];
    now?: Date;
}

/** Counts and writes what P2.14 lists. Reads only (see `readOnlyDb`). */
export async function exportFirm(input: ExportInput): Promise<{ manifest: TransferManifest; files: FileRow[] }> {
    const { outDir, storage } = input;
    const firmId = parseFirmId(input.firmId);
    const db = readOnlyDb(input.db);
    const firmOid = new ObjectId(firmId);
    const firm = await db.collection("firms").findOne({ _id: firmOid });
    if (!firm) throw new Error("There is no firm with that id in this database.");
    if (firm.type === "service-center") throw new Error("That is a service-center organisation, not a firm.");

    const objectNames = new Set<string>();
    const legacyOk = new Set<string>();
    const track = (doc: Document) => collectObjectNames(doc, objectNames, legacyOk, ownIdentifiers(doc));
    type Source = { collection: string; recordId: string };
    const userRefs = new Map<string, Source>(); // customer id -> the first record that references it
    const repairContacts = new Map<string, string>(); // contact id -> the service request that uses it
    const repairPhones = new Map<string, Source>(); // phone (last 10 digits) -> the first repair record for it
    const collections: Record<string, number> = {};

    const cleanFirm = withoutSecrets(firm);
    track(cleanFirm);
    const sha256: Record<string, string> = {};
    const writeMeta = async (name: string, text: string) => {
        sha256[name] = createHash("sha256").update(text).digest("hex");
        if (outDir) await writeFile(join(outDir, name), text, { mode: 0o600 });
    };
    if (outDir) {
        await mkdir(outDir, { recursive: true, mode: 0o700 });
        await chmod(outDir, 0o700);
    }
    await writeMeta("firm.json", EJSON.stringify(cleanFirm, { relaxed: false }, 2));

    const emit = async (name: string, docs: AsyncIterable<Document>) => {
        const { count, sha256: digest } = await writeJsonl(outDir, `data/${name}.jsonl`, docs);
        collections[name] = count;
        sha256[name] = digest;
    };
    const firmDocs = (name: string, fn: (doc: Document) => Document = withoutSecrets) =>
        mapAsync(db.collection(name).find({ firmId: firmOid }).sort({ _id: 1 }), (doc) => {
            const clean = fn(doc);
            track(clean);
            const refs = new Set<string>();
            collectUserRefs(clean, refs);
            for (const ref of refs) if (!userRefs.has(ref)) userRefs.set(ref, { collection: name, recordId: String(clean._id) });
            if (name === "serviceRequests" && isObjectId(clean.contactId) && !repairContacts.has(clean.contactId.toHexString())) repairContacts.set(clean.contactId.toHexString(), String(clean._id));
            // The primary phone only: an alternate phone is a free-text field and would let a record name someone else's number.
            const onSitePhone = name === "onSiteRequests" ? digitsOf(clean.customerDetails?.phone) : "";
            if (onSitePhone && !repairPhones.has(onSitePhone)) repairPhones.set(onSitePhone, { collection: "onSiteRequests", recordId: String(clean._id) });
            return clean;
        });

    // Staff keep their password hash (P2.14); every other secret, token and OTP is still removed.
    const staff = (doc: Document) => {
        const clean = withoutSecrets(doc);
        if (typeof doc.password === "string") clean.password = doc.password;
        return clean;
    };
    const staffCursor = mapAsync(db.collection("users").find({ firmId: firmOid, role: { $in: STAFF_ROLES } }).sort({ _id: 1 }), (doc) => {
        const clean = staff(doc);
        track(clean);
        return clean;
    });
    await emit("users", staffCursor);
    for (const name of DATA_COLLECTIONS) await emit(name, firmDocs(name));

    // Customers are SmartCare-wide accounts, not the firm's (Founder decision, review H1). An account moves only when the firm has a real
    // tie to it: (a) the firm's records reference it by id, or (b) the firm has a repair record for its phone (a service request through
    // its contact, an on-site ticket). A phone that is only in the contacts list does not qualify. Never a password.
    const qualified: { customerId: string; rule: string; collection: string; recordId: string }[] = [];
    const summary = { moved: 0, byReference: 0, byRepairPhone: 0, repairPhonesWithoutAccount: 0 };
    async function* customers() {
        const contactIds = [...repairContacts.keys()].map((id) => new ObjectId(id));
        for (let at = 0; at < contactIds.length; at += 1000) {
            for await (const contact of db.collection("contacts").find({ firmId: firmOid, _id: { $in: contactIds.slice(at, at + 1000) } }).project({ phone: 1 })) {
                const phone = digitsOf(contact.phone);
                if (phone && !repairPhones.has(phone)) repairPhones.set(phone, { collection: "serviceRequests", recordId: repairContacts.get(String(contact._id))! });
            }
        }
        const unmatched = new Set(repairPhones.keys());
        const found: Document[] = [];
        for await (const doc of db.collection("users").find({ role: "customer" }).sort({ _id: 1 })) {
            const reference = userRefs.get(String(doc._id));
            const byReference = !!reference;
            const phone = digitsOf(doc.phone);
            const byPhone = !!phone && repairPhones.has(phone);
            if (byPhone) unmatched.delete(phone);
            if (!byReference && !byPhone) continue;
            summary.moved++;
            if (byReference) summary.byReference++;
            else summary.byRepairPhone++;
            const via = reference ?? repairPhones.get(phone)!;
            qualified.push({ customerId: String(doc._id), rule: byReference ? "byReference" : "byRepairPhone", collection: via.collection, recordId: via.recordId });
            found.push(customerAccount(doc));
        }
        summary.repairPhonesWithoutAccount = unmatched.size;
        yield* found;
    }
    await emit("customers", customers());
    // Operator-only: which record qualified each moved account. Checksummed, never imported. Same private permissions as the rest.
    await writeMeta("customers-qualified.json", JSON.stringify(qualified, null, 2));
    await emit("counters", db.collection("counters").find({ _id: { $regex: `:${firmId}:` } as never }).sort({ _id: 1 }));

    const accountsByRole: Record<string, number> = {};
    for await (const { role } of db.collection("users").find({ firmId: firmOid, role: { $nin: STAFF_ROLES } }).project({ role: 1 })) accountsByRole[String(role)] = (accountsByRole[String(role)] ?? 0) + 1;
    const notifications = await db.collection("notifications").countDocuments({ firmId: firmOid });

    const files = await copyFiles(storage, outDir, firmId, objectNames, legacyOk);
    await writeMeta("files.json", JSON.stringify(files, null, 2));
    const included = files.filter((file) => file.included);
    const manifest: TransferManifest = {
        version: TRANSFER_VERSION,
        exportId: new ObjectId().toString(),
        createdAt: (input.now ?? new Date()).toISOString(),
        appVersion: appVersion(),
        source: { firmId, firmName: typeof firm.name === "string" ? firm.name : null, database: input.db.databaseName, storageBases: input.storageBases },
        collections,
        customers: summary,
        skipped: { notifications, accountsByRole },
        files: { linked: files.length, included: included.length, notIncluded: files.length - included.length, bytes: included.reduce((sum, file) => sum + (file.bytes ?? 0), 0) },
        sha256,
    };
    if (outDir) await writeFile(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2), { mode: 0o600 }); // last: a folder without it is an unfinished export
    return { manifest, files };
}

/** The firm's own files (and older firm-less objects its own records claim), read from storage and copied under `files/`. */
async function copyFiles(storage: SourceStorage, outDir: string | null, firmId: string, objectNames: Set<string>, legacyOk: Set<string>): Promise<FileRow[]> {
    const rows: FileRow[] = [];
    for (const key of [...objectNames].sort()) {
        const legacy = !isFirmObject(key, firmId) && legacyOk.has(key);
        if (!isFirmObject(key, firmId) && !legacy) {
            rows.push({ key, included: false, reason: "not stored under this firm and not attributable to one of its records" });
            continue;
        }
        let info: { size: number; contentType?: string };
        try {
            info = await storage.stat(key);
        } catch (error) {
            if (!(error instanceof ObjectMissing)) throw error; // a storage outage must stop the export, not silently drop files
            rows.push({ key, included: false, reason: "file not found in storage" });
            continue;
        }
        const row: FileRow = { key, included: true, bytes: info.size, ...(info.contentType ? { contentType: info.contentType } : {}), ...(legacy ? { legacy: true } : {}) };
        if (outDir) {
            const path = safeJoin(join(outDir, "files"), key);
            await mkdir(dirname(path), { recursive: true, mode: 0o700 });
            const tap = hashing();
            await pipeline(await storage.read(key), tap.tap, createWriteStream(path, { mode: 0o600 }));
            row.sha256 = tap.digest();
            row.bytes = tap.bytes();
        }
        rows.push(row);
    }
    return rows;
}

// ---- import -------------------------------------------------------------------------------------------------------------

/** Counted license limits that the import checks (`null` or missing = unlimited). Staff = employees + engineers. */
export type ImportLimits = Partial<Record<"employees" | "engineers" | "products" | "branches", number | null>>;

export interface ImportInput {
    db: Db;
    /** The database name the operator typed; the connection must be to exactly this one. */
    expectedDb: string;
    storage: TargetStorage;
    dir: string;
    /** This install's own public storage base (`getStorageConfig().publicBase`). */
    targetBase: string;
    execute: boolean;
    /** Allows an install that already holds data. It does NOT lift the single-firm check and never allows writing into the source's storage. */
    force?: boolean;
    edition?: string;
    /** The installed license's limits. When given, an import that would exceed one is refused. */
    limits?: ImportLimits;
    now?: Date;
}

export interface ImportRow {
    collection: string;
    manifest: number;
    imported: number;
    /** Count found in the database after the import (execute only). */
    found?: number;
    ok: boolean;
}

export interface ImportReport {
    executed: boolean;
    importId?: string;
    targetFirmId: string;
    rows: ImportRow[];
    files: { planned: number; copied: number };
    urls: { rewritten: number; leftAsIs: number };
    notIncludedFiles: number;
}

/** A running import stamps its record this often; `--undo` refuses a record stamped within the quiet time unless it is forced. */
export const HEARTBEAT_MS = 10_000;
export const UNDO_QUIET_MS = 2 * 60 * 1000;
const IMPORTS = "firmImports";
const IMPORT_LOG = "firmImportLog";

/** The message for a file that exists but cannot be read, or null for any other error. */
function unreadable(file: string, error: unknown): string | null {
    const code = (error as { code?: string })?.code;
    return code === "EACCES" || code === "EPERM" ? `Cannot read ${file}: permission denied. The export files must be readable by the user running import.` : null;
}

async function readManifest(dir: string): Promise<TransferManifest> {
    let manifest: TransferManifest;
    try {
        manifest = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8"));
    } catch (error) {
        throw new TransferRefused([unreadable(join(dir, "manifest.json"), error) ?? `${dir} has no readable manifest.json. It is not a finished export.`]);
    }
    if (manifest.version !== TRANSFER_VERSION) throw new TransferRefused([`Unsupported export version ${manifest.version}.`]);
    if (typeof manifest.source?.firmId !== "string" || manifest.source.firmId !== manifest.source.firmId.toLowerCase() || !FIRM_ID.test(manifest.source.firmId) || !Array.isArray(manifest.source.storageBases) || !manifest.sha256 || !manifest.collections) {
        throw new TransferRefused(["manifest.json is damaged."]);
    }
    return manifest;
}

/** `firm.json` or `files.json`, read only when it matches the manifest's checksum. */
async function readCheckedMeta(dir: string, name: "firm.json" | "files.json", manifest: TransferManifest): Promise<string> {
    let text: string;
    try {
        text = await readFile(join(dir, name), "utf8");
    } catch (error) {
        throw new TransferRefused([unreadable(join(dir, name), error) ?? `${dir} has no readable ${name}.`]);
    }
    if (createHash("sha256").update(text).digest("hex") !== manifest.sha256[name]) throw new TransferRefused([`${name} does not match the manifest checksum.`]);
    return text;
}

async function* readJsonl(path: string): AsyncGenerator<Document> {
    const lines = createInterface({ input: createReadStream(path), crlfDelay: Infinity });
    for await (const line of lines) if (line.trim()) yield EJSON.parse(line, { relaxed: false }) as Document;
}

/** Checks each data file against the manifest's SHA-256 and line count (a copied or edited export is caught before anything is written). */
async function verifyDataFiles(dir: string, manifest: TransferManifest, problems: string[]): Promise<void> {
    for (const name of ALL_COLLECTIONS) {
        const tap = hashing();
        try {
            await pipeline(createReadStream(safeJoin(dir, `data/${name}.jsonl`)), tap.tap, discard());
        } catch (error) {
            problems.push(unreadable(join(dir, "data", `${name}.jsonl`), error) ?? `data/${name}.jsonl is missing.`);
            continue;
        }
        if (tap.digest() !== manifest.sha256[name]) problems.push(`data/${name}.jsonl does not match the manifest checksum.`);
        else if (tap.lines() !== manifest.collections[name]) problems.push(`data/${name}.jsonl has ${tap.lines()} documents, the manifest says ${manifest.collections[name]}.`);
    }
}

/** The firm the setup wizard created (`installState.setup.firmId`). There is no fallback to some other firm. */
async function wizardFirmId(db: Db): Promise<ObjectId | null> {
    const state = await db.collection("installState").findOne({ _id: INSTALL_ID as never });
    return isObjectId(state?.setup?.firmId) ? state!.setup.firmId : null;
}

/** A key this export may legitimately name: the firm's own `<folder>/<firmId>/...`, or an older firm-less object flagged `legacy`. */
function allowedKey(file: FileRow, sourceFirm: string): boolean {
    if (typeof file.key !== "string") return false;
    if (isFirmObject(file.key, sourceFirm)) return true;
    const parts = file.key.split("/");
    return file.legacy === true && parts.length >= 2 && parts[0] !== "exports" && !parts.some((part) => part === "" || part === "." || part === ".." || /^[a-f0-9]{24}$/i.test(part));
}

async function preflight(input: ImportInput, manifest: TransferManifest, files: FileRow[], firmJson: string): Promise<ObjectId> {
    const problems: string[] = [];
    const { db, force } = input;
    if (db.databaseName !== input.expectedDb) problems.push(`Connected to "${db.databaseName}", not the target "${input.expectedDb}".`);
    if ((input.edition ?? currentEdition()) !== "single-firm") problems.push("This is not a single-firm install. Import only into a fresh lifetime install.");
    if (manifest.source.storageBases.includes(input.targetBase)) problems.push(`The target storage (${input.targetBase}) is the one the export came from. Files would be written into the source.`);
    const exportedFirm = EJSON.parse(firmJson, { relaxed: false }) as Document;
    if (!isObjectId(exportedFirm._id) || exportedFirm._id.toHexString() !== manifest.source.firmId) problems.push("firm.json is not the firm the manifest names (source.firmId).");
    for (const file of files) if (file.included && !allowedKey(file, manifest.source.firmId)) problems.push(`files.json names a file this export may not carry: ${String(file.key).slice(0, 120)}`);
    await verifyDataFiles(input.dir, manifest, problems);
    if (problems.length > 0) throw new TransferRefused(problems); // the later checks read the same files, so stop at the first unreadable or damaged one
    problems.push(...(await firmIdProblems(input.dir, manifest)));

    const targetFirm = await wizardFirmId(db);
    if (!targetFirm) problems.push("The install has no firm yet. Finish the setup wizard (steps 1-4) first.");
    else {
        problems.push(...(await unfinishedImportProblems(db)));
        if (!force) problems.push(...(await populatedProblems(db, targetFirm, manifest)));
        problems.push(...(await accountProblems(db, input.dir, input.limits, manifest)));
    }
    if (problems.length > 0 || !targetFirm) throw new TransferRefused(problems);
    return targetFirm;
}

/** Every firm-scoped file must carry the firm id the manifest names (BUG-R3-001). The first document of each is checked here, every document at insert. */
async function firmIdProblems(dir: string, manifest: TransferManifest): Promise<string[]> {
    const problems: string[] = [];
    for (const name of ["users", ...DATA_COLLECTIONS]) {
        for await (const doc of readJsonl(join(dir, "data", `${name}.jsonl`))) {
            if (!isObjectId(doc.firmId) || doc.firmId.toHexString() !== manifest.source.firmId) problems.push(`data/${name}.jsonl holds documents of a different firm than the manifest's source.firmId.`);
            break;
        }
    }
    return problems;
}

async function unfinishedImportProblems(db: Db): Promise<string[]> {
    const running = await db.collection(IMPORTS).find({ status: "running" }).toArray();
    return running.map((doc) => `An earlier import (${String(doc._id)}) did not finish. Undo it first: import-firm.ts --undo ${String(doc._id)} --db ${db.databaseName} --execute`);
}

/** A fresh install holds the wizard's firm and owner, and nothing else. */
async function populatedProblems(db: Db, targetFirm: ObjectId, manifest: TransferManifest): Promise<string[]> {
    const problems: string[] = [];
    const others = await db.collection("firms").countDocuments({ _id: { $ne: targetFirm } });
    if (others > 0) problems.push(`The install already has ${others} other firm record(s).`);
    const users = await db.collection("users").countDocuments({ role: { $ne: "owner" } });
    if (users > 0) problems.push(`The install already has ${users} user(s) besides the owner.`);
    for (const name of DATA_COLLECTIONS) {
        const count = await db.collection(name).countDocuments({}, { limit: 1 });
        if (count > 0) problems.push(`The install already has data in "${name}".`);
    }
    const counters = await db.collection("counters").countDocuments({ _id: { $regex: `:(${targetFirm.toString()}|${manifest.source.firmId}):` } as never }, { limit: 1 });
    if (counters > 0) problems.push("The install already has numbering counters for this firm.");
    return problems.length > 0 ? [...problems, "The install is not empty. Import only into a fresh install (--force overrides this check only)."] : [];
}

/**
 * The owner (and anyone already there) must not share an id, email or phone with an imported account (only ids are reported), and the
 * imported staff, products and branches must fit the installed license (L8).
 */
async function accountProblems(db: Db, dir: string, limits: ImportLimits | undefined, manifest: TransferManifest): Promise<string[]> {
    const existing = await db.collection("users").find({}).project({ email: 1, phone: 1 }).toArray();
    const emails = new Set(existing.map((u) => String(u.email ?? "").toLowerCase()).filter(Boolean));
    const phones = new Set(existing.map((u) => digitsOf(u.phone)).filter(Boolean));
    const ids = new Set(existing.map((u) => String(u._id)));
    const problems: string[] = [];
    const roles = { employees: 0, engineers: 0 };
    for (const name of ["users", "customers"]) {
        for await (const doc of readJsonl(join(dir, "data", `${name}.jsonl`))) {
            const clash = ids.has(String(doc._id)) ? "id" : emails.has(String(doc.email ?? "").toLowerCase()) ? "email" : phones.has(digitsOf(doc.phone)) ? "phone" : null;
            if (clash) problems.push(`Imported ${name} account ${String(doc._id)} has the same ${clash} as an account already on this install. Change one of them and try again.`);
            if (name === "users" && doc.role === "employee" && doc.status !== "rejected") roles.employees++;
            if (name === "users" && doc.role === "engineer") roles.engineers++;
        }
    }
    if (limits) {
        const wanted: [keyof ImportLimits, number, string][] = [["employees", roles.employees, "employees"], ["engineers", roles.engineers, "engineers"], ["products", manifest.collections.products ?? 0, "products"], ["branches", manifest.collections.onSiteBranches ?? 0, "branches"]];
        for (const [key, count, label] of wanted) {
            const limit = limits[key];
            if (typeof limit === "number" && count > limit) problems.push(`The license allows ${limit} ${label} but the export has ${count}. Ask the provider for a bigger license, or pass --over-limits to import anyway.`);
        }
    }
    return problems;
}

interface Rewriter {
    oldFirm: ObjectId;
    newFirm: ObjectId;
    sourceBases: string[];
    targetBase: string;
    keyMap: Map<string, string>;
    stats: { rewritten: number; leftAsIs: number };
}

function rewriteString(text: string, rw: Rewriter): string {
    if (text === rw.oldFirm.toString()) return rw.newFirm.toString();
    const base = rw.sourceBases.find((candidate) => text.startsWith(`${candidate}/`));
    if (!base) return text;
    const raw = text.slice(base.length + 1);
    const cut = raw.indexOf("?");
    const path = cut < 0 ? raw : raw.slice(0, cut);
    const query = cut < 0 ? "" : raw.slice(cut);
    let decoded = path;
    try {
        decoded = decodeURIComponent(path);
    } catch {
        // a stray "%": compare as written
    }
    const mapped = rw.keyMap.get(decoded);
    if (!mapped) {
        rw.stats.leftAsIs++;
        return text;
    }
    rw.stats.rewritten++;
    return `${rw.targetBase}/${decoded === path ? mapped : mapped.split("/").map(encodeURIComponent).join("/")}${query}`;
}

/** Firm id -> the wizard firm's id (as ObjectId and as exact text), storage links -> this install's storage. */
function rewriteValue(value: unknown, rw: Rewriter): unknown {
    if (typeof value === "string") return rewriteString(value, rw);
    if (isObjectId(value)) return value.equals(rw.oldFirm) ? rw.newFirm : value;
    if (Array.isArray(value)) return value.map((item) => rewriteValue(item, rw));
    if (isPlain(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rewriteValue(item, rw)]));
    return value;
}

/** `<folder>/<oldFirm>/<file>` -> `<folder>/<newFirm>/<file>`; an older firm-less `<folder>/<file>` gains the firm folder. */
export function targetKey(key: string, oldFirm: string, newFirm: string): string {
    const parts = key.split("/");
    if (parts[1] === oldFirm) parts[1] = newFirm;
    else parts.splice(1, 0, newFirm);
    return parts.join("/");
}

const targetCollection = (name: string) => (name === "customers" ? "users" : name);

type Ids = (ObjectId | string)[];

/** How many of the documents this run inserted are in the target now (so documents that were there before, under --force, are not counted). */
async function foundCount(db: Db, name: string, ids: Ids): Promise<number> {
    let found = 0;
    for (let at = 0; at < ids.length; at += 1000) found += await db.collection(targetCollection(name)).countDocuments({ _id: { $in: ids.slice(at, at + 1000) as never[] } });
    return found;
}

/** Write-ahead log of what this import is about to insert or copy, so `--undo` can remove exactly that (collection `$files` = copied object keys). */
async function logAhead(db: Db, importId: ObjectId, collection: string, ids: Ids): Promise<void> {
    await db.collection(IMPORT_LOG).insertOne({ importId, collection, ids });
}

/** Dry run prints the plan; execute copies the files, inserts the documents, checks the counts and undoes everything on a failure. */
export async function importFirm(input: ImportInput): Promise<ImportReport> {
    const manifest = await readManifest(input.dir);
    const firmJson = await readCheckedMeta(input.dir, "firm.json", manifest);
    const files = JSON.parse(await readCheckedMeta(input.dir, "files.json", manifest)) as FileRow[];
    const newFirm = await preflight(input, manifest, files, firmJson);
    const oldFirm = new ObjectId(manifest.source.firmId);
    const included = files.filter((file) => file.included);
    const keyMap = new Map(included.map((file) => [file.key, targetKey(file.key, manifest.source.firmId, newFirm.toString())]));
    const rw: Rewriter = { oldFirm, newFirm, sourceBases: manifest.source.storageBases, targetBase: input.targetBase, keyMap, stats: { rewritten: 0, leftAsIs: 0 } };
    const rows: ImportRow[] = ALL_COLLECTIONS.map((collection) => ({ collection, manifest: manifest.collections[collection] ?? 0, imported: 0, ok: false }));
    const report: ImportReport = { executed: input.execute, targetFirmId: newFirm.toString(), rows, files: { planned: included.length, copied: 0 }, urls: rw.stats, notIncludedFiles: files.length - included.length };
    if (!input.execute) {
        for (const row of rows) Object.assign(row, { imported: row.manifest, ok: true });
        return report;
    }

    const importId = new ObjectId();
    report.importId = importId.toString();
    const inserted = new Map<string, Ids>();
    const firmBefore = await input.db.collection("firms").findOne({ _id: newFirm });
    // At most one import can run: the unique index on {status: "running"} is taken before any other write, so a second one is refused
    // here, cleanly, and its rollback below can never touch the first one's ids. The record stays visible if the run is killed.
    await input.db.collection(IMPORTS).createIndex({ status: 1 }, { unique: true, partialFilterExpression: { status: "running" }, name: "one_running_import" });
    const startedAt = input.now ?? new Date();
    await input.db.collection(IMPORTS).insertOne({ _id: importId, status: "running", startedAt, heartbeatAt: new Date(), exportId: manifest.exportId, source: manifest.source, targetFirmId: newFirm, firmSet: {} }).catch((error: unknown) => {
        if ((error as { code?: number }).code !== 11000) throw error;
        throw new TransferRefused(["Another import is running on this install (or an earlier one did not finish). Nothing was written. Wait for it, or undo it: import-firm.ts --undo <importId> --db <name> --execute"]);
    });
    const live = { lost: false };
    const beat = setInterval(() => {
        input.db.collection(IMPORTS).updateOne({ _id: importId, status: "running" }, { $set: { heartbeatAt: new Date() } }).then(
            (result) => { if (result.matchedCount === 0) live.lost = true; },
            () => undefined, // a missed beat is harmless; a lost record shows at the next one
        );
    }, HEARTBEAT_MS);
    beat.unref();
    try {
        await copyToTarget(input, importId, included, keyMap, report, live);
        for (const row of rows) row.imported = await insertCollection(input, importId, row.collection, rw, inserted, live);
        await patchFirm(input, importId, firmJson, rw, firmBefore ?? {});
        for (const row of rows) {
            row.found = await foundCount(input.db, row.collection, inserted.get(row.collection) ?? []);
            row.ok = row.imported === row.manifest && row.found === row.manifest;
        }
        const bad = rows.filter((row) => !row.ok);
        if (bad.length > 0) throw new TransferRefused(bad.map((row) => `Count mismatch in ${row.collection}: manifest ${row.manifest}, imported ${row.imported}, found ${row.found}.`));
        await input.db.collection(IMPORT_LOG).deleteMany({ importId });
        const finished = await input.db.collection(IMPORTS).updateOne({ _id: importId, status: "running" }, { $set: { status: "done", finishedAt: new Date(), counts: manifest.collections, files: report.files, urls: report.urls }, $unset: { heartbeatAt: "" } });
        if (finished.matchedCount === 0) throw new Error("The import record disappeared while the import ran (an --undo was forced). The import is not complete.");
    } catch (error) {
        clearInterval(beat);
        if (live.lost) throw error; // the record is gone: someone undid this run, and a rollback of ours would only touch what they left
        try {
            await undoRecorded(input.db, input.storage, importId, newFirm);
        } catch (rollbackError) {
            const reason = rollbackError instanceof Error ? rollbackError.message : String(rollbackError);
            const original = error instanceof Error ? error.message : String(error);
            throw new Error(`${original}\nThe rollback did not finish (${reason}). Run: import-firm.ts --undo ${importId} --db ${input.expectedDb} --execute`, { cause: error });
        }
        if (typeof error === "object" && error !== null) cleanFailures.add(error); // rolled back: the install is as it was
        throw error;
    } finally {
        clearInterval(beat);
    }
    return report;
}

async function copyToTarget(input: ImportInput, importId: ObjectId, included: FileRow[], keyMap: Map<string, string>, report: ImportReport, live: { lost: boolean }): Promise<void> {
    for (const file of included) {
        if (live.lost) throw new Error("The import record was removed while the import ran. Stopping.");
        const path = safeJoin(join(input.dir, "files"), file.key);
        const tap = hashing();
        await pipeline(createReadStream(path), tap.tap, discard()); // checked before the upload, so a damaged file never reaches storage
        if (tap.digest() !== file.sha256) throw new TransferRefused([`files/${file.key} does not match its checksum. Nothing was written to the database.`]);
        const key = keyMap.get(file.key)!;
        await logAhead(input.db, importId, "$files", [key]);
        await input.storage.write(key, createReadStream(path), tap.bytes(), file.contentType);
        report.files.copied++;
    }
}

/** Inserts one data file in batches. Documents must not exist yet (under --force too); each batch is logged before it is written. */
async function insertCollection(input: ImportInput, importId: ObjectId, name: string, rw: Rewriter, inserted: Map<string, Ids>, live: { lost: boolean }): Promise<number> {
    const target = input.db.collection(targetCollection(name));
    const ids: Ids = inserted.get(name) ?? [];
    inserted.set(name, ids);
    let total = 0;
    let batch: Document[] = [];
    const flush = async () => {
        if (batch.length === 0) return;
        if (live.lost) throw new Error("The import record was removed while the import ran. Stopping.");
        const batchIds = batch.map((doc) => doc._id as ObjectId);
        if (await target.countDocuments({ _id: { $in: batchIds } }, { limit: 1 })) throw new TransferRefused([`A document of "${name}" already exists in the target with the same _id. Nothing of it was overwritten.`]);
        await logAhead(input.db, importId, targetCollection(name), batchIds);
        ids.push(...batchIds);
        await target.insertMany(batch);
        total += batch.length;
        batch = [];
    };
    const firmScoped = name !== "customers" && name !== "counters";
    for await (const raw of readJsonl(join(input.dir, "data", `${name}.jsonl`))) {
        if (firmScoped && !(isObjectId(raw.firmId) && raw.firmId.equals(rw.oldFirm))) throw new TransferRefused([`A document of "${name}" belongs to a different firm than the manifest's source.firmId.`]);
        const doc = rewriteValue(raw, rw) as Document;
        if (name === "counters") doc._id = String(raw._id).replaceAll(rw.oldFirm.toString(), rw.newFirm.toString());
        batch.push(doc);
        if (batch.length >= BATCH) await flush();
    }
    await flush();
    return total;
}

/** Fills the wizard firm with what the exported firm had and the wizard did not set (name, logo and contact entered in the wizard win). */
async function patchFirm(input: ImportInput, importId: ObjectId, firmJson: string, rw: Rewriter, before: Document): Promise<void> {
    const exported = rewriteValue(EJSON.parse(firmJson, { relaxed: false }), rw) as Document;
    const set: Document = {};
    for (const [key, value] of Object.entries(exported)) if (!FIRM_FIELDS_NOT_CARRIED.test(key) && before[key] === undefined) set[key] = value;
    if (Object.keys(set).length === 0) return;
    await input.db.collection(IMPORTS).updateOne({ _id: importId }, { $set: { firmSet: set } }); // before the patch, so an undo knows what was written
    await input.db.collection("firms").updateOne({ _id: rw.newFirm }, { $set: set });
}

/** Removes exactly what the logged import wrote (documents by `_id`, copied files, the firm fields it filled), then its records. */
async function undoRecorded(db: Db, storage: TargetStorage | null, importId: ObjectId, newFirm: ObjectId): Promise<{ documents: number; files: number }> {
    const counts = { documents: 0, files: 0 };
    for await (const chunk of db.collection(IMPORT_LOG).find({ importId })) {
        if (chunk.collection === "$files") {
            for (const key of chunk.ids as string[]) {
                if (!storage?.remove) continue;
                await storage.remove(key);
                counts.files++;
            }
        } else {
            counts.documents += (await db.collection(chunk.collection).deleteMany({ _id: { $in: chunk.ids } })).deletedCount;
        }
    }
    const record = await db.collection(IMPORTS).findOne({ _id: importId });
    // A field is restored only while it still holds exactly what the import wrote; one the owner has edited since is left alone.
    const written = (record?.firmSet as Document | undefined) ?? {};
    const current: Document = (await db.collection("firms").findOne({ _id: newFirm })) ?? {};
    const untouched = Object.keys(written).filter((key) => EJSON.stringify(current[key], { relaxed: false }) === EJSON.stringify(written[key], { relaxed: false }));
    if (untouched.length > 0) await db.collection("firms").updateOne({ _id: newFirm }, { $unset: Object.fromEntries(untouched.map((key) => [key, ""])) });
    await db.collection(IMPORT_LOG).deleteMany({ importId });
    await db.collection(IMPORTS).deleteOne({ _id: importId });
    return counts;
}

export interface UndoInput {
    db: Db;
    expectedDb: string;
    storage: TargetStorage;
    importId: string;
    execute: boolean;
    /** Undo a record whose heartbeat is recent (the import may still be running). Only for a run known to be dead. */
    forceUndo?: boolean;
    now?: Date;
}

export interface UndoReport {
    executed: boolean;
    importId: string;
    documents: number;
    files: number;
}

/** `--undo <importId>`: removes what an interrupted or failed import wrote. A finished import is refused (that is live data). */
export async function undoImport(input: UndoInput): Promise<UndoReport> {
    const { db } = input;
    if (db.databaseName !== input.expectedDb) throw new TransferRefused([`Connected to "${db.databaseName}", not the target "${input.expectedDb}".`]);
    if (!/^[a-f0-9]{24}$/i.test(input.importId)) throw new TransferRefused(["The import id is 24 hexadecimal characters."]);
    const importId = new ObjectId(input.importId);
    const record = await db.collection(IMPORTS).findOne({ _id: importId });
    if (!record) throw new TransferRefused([`There is no import ${input.importId} on this install.`]);
    if (record.status !== "running") throw new TransferRefused([`Import ${input.importId} finished (status ${String(record.status)}). Only an unfinished import can be undone.`]);
    const quietFor = (input.now ?? new Date()).getTime() - (record.heartbeatAt instanceof Date ? record.heartbeatAt.getTime() : 0);
    if (quietFor < UNDO_QUIET_MS && !input.forceUndo) {
        throw new TransferRefused([`Import ${input.importId} was active ${Math.round(quietFor / 1000)} seconds ago, so it may still be running. Wait ${Math.ceil((UNDO_QUIET_MS - quietFor) / 1000)} more seconds with no activity, or pass --force-undo if you know it is dead.`]);
    }
    if (!input.execute) {
        let documents = 0;
        let files = 0;
        for await (const chunk of db.collection(IMPORT_LOG).find({ importId })) {
            if (chunk.collection === "$files") files += chunk.ids.length;
            else documents += chunk.ids.length;
        }
        return { executed: false, importId: input.importId, documents, files };
    }
    const done = await undoRecorded(db, input.storage, importId, record.targetFirmId as ObjectId);
    return { executed: true, importId: input.importId, ...done };
}
