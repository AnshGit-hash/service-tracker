// lib/services/tallyConnector.service.ts
// The receiving side of the Tally Connector (docs/TALLY_CONNECTOR.md): the program that runs on the Tally PC, reads TallyPrime
// (or its data files) and pushes what it reads over HTTPS. The connector is the one built for Quote Manager and is used
// unchanged; this file speaks its protocol and keeps only what Tally Billing needs, the sales bills with their serial numbers.
//
// Two stores. The main database keeps the connection of each firm (`tallyConnections`: the hashed token, the companies open in
// Tally, where each one's sync stands) and the recent runs (`tallySyncRuns`). The Tally database keeps the bills, one collection
// per Tally firm as before, so `accessibleTallyCollections` and the search work as they did.

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { ObjectId, type AnyBulkWriteOperation, type Collection, type Db, type Document } from "mongodb";
import { isSingleFirm } from "@/lib/edition";
import { readSettings, writeSections } from "@/lib/integrations/settings-store";
import { connectToDatabase } from "@/lib/mongodb";
import { HttpError } from "@/lib/security/validation";
import { recordAudit, type AuditContext } from "@/lib/services/entitlementAudit.service";
import {
    COLLECTION_NAME, assignKeys, compactDay, dashedDay, firmKeyOf, firmLabelOf, isKept, legacyMatchKey, nameKey, normalizeVoucher, num, olderYears,
    sameName, storedVoucher, str, suggestedCollection, waitingSince, yearTagOf, type IncomingVoucher,
} from "@/lib/tally/connector-map";
import { connectToTallyDatabase, listTallyCollectionNames } from "@/lib/tally-mongodb";

export const CONNECTIONS = "tallyConnections";
export const RUNS = "tallySyncRuns";

export const TOKEN_PREFIX = "tly_";
export const MAX_COMPANIES = 100;
export const MAX_RECORDS_PER_PUSH = 500;
export const MAX_PUSH_BYTES = 5 * 1024 * 1024;
/** The connector checks in every minute: one not heard from for this long is shown as offline. */
export const ONLINE_WITHIN_MS = 3 * 60_000;
/** Asked of the connector (1.26 and later): at a changes-only sync, also list the vouchers of these last days, to notice those deleted. */
export const RECENT_DELETIONS = { days: 120, everyMinutes: 30 };
const RUNS_KEPT_DAYS = 45;

/** Everything a full sync sends that this side has no use for. Taken and dropped, so the connector's sync goes on. */
const UNUSED_KINDS = new Set(["ledgers", "balances", "bills", "stockItems", "stockBalances", "godowns", "godownStock", "company", "partyBills"]);
const FULL_KINDS = ["ledgers", "bills", "voucherGuids", "stockItems"];

export interface TallyCompanyDoc {
    /** What the connector files this company under (handed out at check-in). */
    key: string;
    name: string;
    tallyGuid: string;
    booksFrom: string;
    startingFrom: string;
    lastVoucherDate: string;
    /** Listed at the connector's last check-in. */
    open: boolean;
    seenAt: Date | null;
    imported: boolean;
    /** The collection in the Tally database its bills go in. */
    collection: string;
    importRequestedAt: Date | null;
    refreshRequestedAt: Date | null;
    altMstId: number;
    altVchId: number;
    lastSyncAt: Date | null;
    lastFullSyncAt: Date | null;
    lastRunStartedAt: Date | null;
    lastFullRunStartedAt: Date | null;
    lastError: string;
    /** Sales bills held for this company (not cancelled ones removed: all that Tally has). */
    vouchers: number;
    /** The days the last full listing covered (`YYYYMMDD`): old imported bills of these days that Tally did not list are stale. */
    importedFrom: string;
    importedTo: string;
}

export interface TallyConnectionDoc {
    _id: ObjectId;
    firmId: ObjectId;
    tokenHash: string | null;
    tokenHint: string;
    tokenCreatedAt: Date | null;
    lastSeenAt: Date | null;
    connectorVersion: string;
    connectorMode: string;
    connectorMachine: string;
    tallyProblem: string;
    tallyProblemSince: Date | null;
    syncRequestedAt: Date | null;
    companies: TallyCompanyDoc[];
    createdAt: Date;
    updatedAt: Date;
}

export interface TallyRunDoc {
    _id: ObjectId;
    runId: string;
    connectionId: ObjectId;
    firmId: ObjectId;
    companyKey: string;
    companyName: string;
    collection: string;
    status: "running" | "completed" | "failed";
    full: string[];
    light: boolean;
    voucherRange: { from: string; to: string };
    recentRange: { from: string; to: string };
    connectorVersion: string;
    received: number;
    kept: number;
    removed: number;
    guidsListed: number;
    deleted: number;
    error: string;
    note: string;
    startedAt: Date;
    finishedAt: Date | null;
}

// ---- collections and indexes ----

let mainIndexes: Promise<void> | null = null;

async function mainDb(): Promise<Db> {
    const { db } = await connectToDatabase();
    mainIndexes ??= Promise.all([
        db.collection(CONNECTIONS).createIndex({ firmId: 1 }, { unique: true }),
        db.collection(CONNECTIONS).createIndex({ tokenHash: 1 }, { unique: true, partialFilterExpression: { tokenHash: { $type: "string" } } }),
        db.collection(RUNS).createIndex({ runId: 1 }, { unique: true }),
        db.collection(RUNS).createIndex({ connectionId: 1, startedAt: -1 }),
        db.collection(RUNS).createIndex({ startedAt: 1 }, { expireAfterSeconds: RUNS_KEPT_DAYS * 86_400 }),
    ]).then(() => undefined, () => {
        mainIndexes = null;
    });
    await mainIndexes;
    return db;
}

const connections = async () => (await mainDb()).collection<TallyConnectionDoc>(CONNECTIONS);
const runs = async () => (await mainDb()).collection<TallyRunDoc>(RUNS);

const indexedCollections = new Set<string>();

/** Test hook: forget which collections have their indexes (a test database is emptied and reused). */
export function resetTallyConnectorCaches(): void {
    indexedCollections.clear();
    firmsByCollection.clear();
    mainIndexes = null;
}

/**
 * The indexes a bills collection needs once the connector writes to it. The old importer's unique index on number, type and
 * year goes: Tally itself allows two bills with one number, and the connector tells bills apart by their GUID. The same
 * three fields stay indexed, not unique. No document is touched.
 */
async function ensureVoucherIndexes(collection: Collection<Document>): Promise<void> {
    const id = `${collection.dbName}.${collection.collectionName}`;
    if (indexedCollections.has(id)) return;
    const existing = await collection.indexes().catch(() => [] as Document[]);
    for (const index of existing) {
        const keys = Object.keys(index.key ?? {}).join(",");
        if (index.unique && keys === "voucher_number,voucher_type,financial_year") await collection.dropIndex(index.name as string);
    }
    // The same fields indexed under another name (the old importer made `items.serial_numbers_1`) would be refused: left as it is.
    const kept = (await collection.indexes().catch(() => [] as Document[])).map((index) => Object.keys(index.key ?? {}).join(","));
    const wanted: [Record<string, 1>, { name: string; unique?: boolean; partialFilterExpression?: Document }][] = [
        [{ company_key: 1, guid: 1 }, { unique: true, partialFilterExpression: { guid: { $type: "string" } }, name: "company_guid" }],
        [{ company_key: 1, date: 1 }, { name: "company_date" }],
        [{ voucher_number: 1 }, { name: "voucher_number" }],
        [{ "items.serial_numbers": 1 }, { name: "serial_numbers" }],
    ];
    await Promise.all(wanted.filter(([key]) => !kept.includes(Object.keys(key).join(","))).map(([key, options]) => collection.createIndex(key, options)));
    indexedCollections.add(id);
}

async function billsCollection(name: string): Promise<Collection<Document>> {
    const { db } = await connectToTallyDatabase();
    return db.collection(name);
}

// ---- the connector token ----

export function generateConnectorToken(): string {
    return `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
}

export function hashConnectorToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
}

/** The `tly_…` token of an `Authorization: Bearer` header, or '' when there is none that could be one. */
export function bearerConnectorToken(request: { headers: { get(name: string): string | null } }): string {
    const header = request.headers.get("authorization") ?? "";
    if (!header.startsWith(`Bearer ${TOKEN_PREFIX}`)) return "";
    const token = header.slice(7).trim();
    return token.length < 40 || token.length > 100 ? "" : token;
}

/** The connection a connector's token belongs to. Looked up by hash: the token itself is never stored or compared. */
export async function authenticateConnector(request: { headers: { get(name: string): string | null } }): Promise<TallyConnectionDoc | null> {
    const token = bearerConnectorToken(request);
    if (!token) return null;
    return (await connections()).findOne({ tokenHash: hashConnectorToken(token) });
}

/** The version in the user-agent every connector request carries (`tally-connector/1.26.0`); '' for any other. */
export function connectorVersionOf(request: { headers: { get(name: string): string | null } }): string {
    const match = /^tally-connector\/(\S+)/.exec(request.headers.get("user-agent") ?? "");
    return match ? str(match[1], 40) : "";
}

// ---- reading a connection ----

function firmOid(firmId: string | ObjectId): ObjectId {
    if (firmId instanceof ObjectId) return firmId;
    if (!ObjectId.isValid(firmId)) throw new HttpError("That firm id is not valid.", 400);
    return new ObjectId(firmId);
}

async function connectionOf(firmId: string | ObjectId): Promise<TallyConnectionDoc | null> {
    return (await connections()).findOne({ firmId: firmOid(firmId) });
}

async function requireConnection(firmId: string | ObjectId): Promise<TallyConnectionDoc> {
    const conn = await connectionOf(firmId);
    if (!conn) throw new HttpError("Tally is not connected yet. Generate a connector token first.", 409);
    return conn;
}

function companyOf(conn: TallyConnectionDoc, key: unknown): TallyCompanyDoc {
    const wanted = str(key, 300);
    const company = conn.companies.find((c) => c.key === wanted);
    if (!company) throw new HttpError("That Tally company is not known here. Is it open in Tally?", 404);
    return company;
}

/** The older years among the companies being imported: the latest imported year of a firm is its live one. */
function archivedKeys(conn: TallyConnectionDoc): Set<string> {
    return olderYears(conn.companies.filter((c) => c.imported));
}

const iso = (d: Date | null | undefined) => (d instanceof Date ? d.toISOString() : null);

// ---- what the admin sees ----

export interface TallyCompanyView {
    key: string;
    name: string;
    firm: string;
    year: string;
    olderYear: boolean;
    open: boolean;
    imported: boolean;
    collection: string;
    suggestedCollection: string;
    booksFrom: string;
    lastVoucherDate: string;
    lastSyncAt: string | null;
    lastFullSyncAt: string | null;
    lastError: string;
    /** `waiting`: chosen, its first import has not finished. `synced`: imported and kept in sync. */
    state: "not-imported" | "waiting" | "synced" | "error";
    vouchers: number;
    /** Old imported bills, of the days the connector has listed, that Tally does not have (any more). */
    staleOldBills: number;
}

export interface TallyConnectionView {
    configured: boolean;
    tokenHint: string;
    tokenCreatedAt: string | null;
    online: boolean;
    lastSeenAt: string | null;
    connectorVersion: string;
    connectorMode: string;
    connectorMachine: string;
    tallyProblem: string;
    syncRequested: boolean;
    companies: TallyCompanyView[];
    /** Collections already in the Tally database, to file a company with bills imported before. */
    collections: string[];
    runs: { company: string; status: string; full: boolean; received: number; kept: number; deleted: number; error: string; note: string; startedAt: string | null; finishedAt: string | null }[];
}

async function staleOldBills(company: TallyCompanyDoc): Promise<number> {
    if (!company.collection || !company.importedFrom || !company.importedTo) return 0;
    const bills = await billsCollection(company.collection);
    return bills.countDocuments({ guid: { $exists: false }, date: { $gte: company.importedFrom, $lte: company.importedTo } });
}

/**
 * A full refresh: the connector read every voucher of the range again and lists all their GUIDs (sync.js sends
 * `full: ['ledgers', 'bills', 'voucherGuids', 'stockItems']`). A changes-only run sends `['bills']`, a light pass `[]`.
 */
function isFullRun(full: string[]): boolean {
    return full.includes("voucherGuids") || full.includes("ledgers");
}

function stateOf(company: TallyCompanyDoc): TallyCompanyView["state"] {
    if (!company.imported) return "not-imported";
    if (company.lastError) return "error";
    return company.lastFullSyncAt && !waitingSince(company.importRequestedAt, company.lastFullRunStartedAt) ? "synced" : "waiting";
}

export async function getConnectionView(firmId: string | ObjectId, now: Date = new Date()): Promise<TallyConnectionView> {
    const conn = await connectionOf(firmId);
    const { db: tallyDb } = await connectToTallyDatabase();
    const collections = await listTallyCollectionNames(tallyDb);
    if (!conn) {
        return {
            configured: false, tokenHint: "", tokenCreatedAt: null, online: false, lastSeenAt: null, connectorVersion: "", connectorMode: "",
            connectorMachine: "", tallyProblem: "", syncRequested: false, companies: [], collections, runs: [],
        };
    }
    const older = archivedKeys(conn);
    const recent = await (await runs()).find({ connectionId: conn._id }).sort({ startedAt: -1 }).limit(15).toArray();
    const companies = await Promise.all(
        conn.companies.map(async (c): Promise<TallyCompanyView> => ({
            key: c.key,
            name: c.name,
            firm: firmLabelOf(c.name),
            year: yearTagOf(c.name),
            olderYear: older.has(c.key),
            open: c.open,
            imported: c.imported,
            collection: c.collection,
            suggestedCollection: c.collection || (c.imported ? "" : await defaultCollection(c.name, collections)),
            booksFrom: c.booksFrom,
            lastVoucherDate: c.lastVoucherDate,
            lastSyncAt: iso(c.lastSyncAt),
            lastFullSyncAt: iso(c.lastFullSyncAt),
            lastError: c.lastError,
            state: stateOf(c),
            vouchers: c.vouchers,
            staleOldBills: c.imported ? await staleOldBills(c) : 0,
        })),
    );
    companies.sort((a, b) => a.firm.localeCompare(b.firm) || b.year.localeCompare(a.year) || a.name.localeCompare(b.name));
    const live = conn.companies.filter((c) => c.imported && !older.has(c.key));
    return {
        configured: !!conn.tokenHash,
        tokenHint: conn.tokenHash ? conn.tokenHint : "",
        tokenCreatedAt: conn.tokenHash ? iso(conn.tokenCreatedAt) : null,
        online: !!conn.tokenHash && conn.lastSeenAt instanceof Date && now.getTime() - conn.lastSeenAt.getTime() < ONLINE_WITHIN_MS,
        lastSeenAt: iso(conn.lastSeenAt),
        connectorVersion: conn.connectorVersion,
        connectorMode: conn.connectorMode,
        connectorMachine: conn.connectorMachine,
        tallyProblem: conn.tallyProblem,
        syncRequested: live.some((c) => waitingSince(conn.syncRequestedAt, c.lastRunStartedAt)),
        companies,
        collections,
        runs: recent.map((r) => ({
            company: r.companyName, status: r.status, full: isFullRun(r.full), received: r.received, kept: r.kept, deleted: r.deleted,
            error: r.error, note: r.note, startedAt: iso(r.startedAt), finishedAt: iso(r.finishedAt),
        })),
    };
}

// ---- what the admin does ----

async function audit(context: AuditContext, firmId: ObjectId, before: unknown, after: unknown): Promise<void> {
    await recordAudit(context, [{ firmId, action: "settings.update", item: "tally.connection", before, after }]);
}

/**
 * A new connector token, shown once. The one before it stops working at once: a token belongs to one connector, and a new one
 * is how a lost or leaked token is replaced.
 */
export async function generateToken(firmId: string | ObjectId, context: AuditContext): Promise<{ token: string; tokenHint: string }> {
    const firm = firmOid(firmId);
    const { db } = await connectToDatabase();
    if (!(await db.collection("firms").findOne({ _id: firm }, { projection: { _id: 1 } }))) throw new HttpError("Firm not found.", 404);
    const before = await connectionOf(firm);
    const token = generateConnectorToken();
    const now = new Date();
    await (await connections()).updateOne(
        { firmId: firm },
        {
            $set: { tokenHash: hashConnectorToken(token), tokenHint: token.slice(-4), tokenCreatedAt: now, updatedAt: now },
            $setOnInsert: {
                firmId: firm, lastSeenAt: null, connectorVersion: "", connectorMode: "", connectorMachine: "", tallyProblem: "",
                tallyProblemSince: null, syncRequestedAt: null, companies: [], createdAt: now,
            },
        },
        { upsert: true },
    );
    await audit(context, firm, { token: before?.tokenHash ? `ending ${before.tokenHint}` : "none" }, { token: `ending ${token.slice(-4)}` });
    return { token, tokenHint: token.slice(-4) };
}

/** Disconnects the connector: its token stops working. What was imported stays. */
export async function revokeToken(firmId: string | ObjectId, context: AuditContext): Promise<void> {
    const conn = await requireConnection(firmId);
    if (!conn.tokenHash) return;
    await (await connections()).updateOne({ _id: conn._id }, { $set: { tokenHash: null, tokenHint: "", tokenCreatedAt: null, updatedAt: new Date() } });
    await audit(context, conn.firmId, { token: `ending ${conn.tokenHint}` }, { token: "none" });
}

const firmsByCollection = new Map<string, { at: number; firms: Set<string> }>();
const FIRMS_CACHE_MS = 10 * 60_000;

/** The firms whose bills a collection holds, by the company name the old importer and the connector both write on each bill. */
async function firmsIn(collection: string): Promise<Set<string>> {
    const cached = firmsByCollection.get(collection);
    if (cached && Date.now() - cached.at < FIRMS_CACHE_MS) return cached.firms;
    const names = await (await billsCollection(collection)).distinct("firm_name_from_file").catch(() => [] as unknown[]);
    const firms = new Set(names.map((name) => firmKeyOf(name)).filter(Boolean));
    firmsByCollection.set(collection, { at: Date.now(), firms });
    return firms;
}

/**
 * Where a company's bills go when the admin does not say: the collection that already holds bills of that firm (the
 * old importer's "rkdk" for "RKDK GROUP(2026-27)"), so its history and its new bills are one; else a name made from the firm's.
 */
async function defaultCollection(companyName: string, existing: string[]): Promise<string> {
    const firm = firmKeyOf(companyName);
    for (const name of existing) {
        if (COLLECTION_NAME.test(name) && (await firmsIn(name)).has(firm)) return name;
    }
    return suggestedCollection(companyName);
}

/** A collection that exists and holds something other than bills (the Tally database may be the app's own on a small install). */
async function holdsOtherData(name: string): Promise<boolean> {
    const sample = await (await billsCollection(name)).findOne({}, { projection: { voucher_number: 1 } });
    return !!sample && sample.voucher_number === undefined;
}

/** SaaS: a firm's connector never writes into a collection another firm's connector fills. */
async function usedByAnotherFirm(conn: TallyConnectionDoc, collection: string): Promise<boolean> {
    return !!(await (await connections()).findOne({ _id: { $ne: conn._id }, companies: { $elemMatch: { collection, imported: true } } }, { projection: { _id: 1 } }));
}

/**
 * The firm sees the collection in Tally Billing: its own list in SaaS, the owner's chosen list on a single-firm install.
 * Only for a collection that held no bills before: who reads one that exists was decided already (in SaaS two firms'
 * books can come through one connector, and neither should be shown the other's).
 */
async function allowCollection(firmId: ObjectId, collection: string): Promise<void> {
    if (isSingleFirm()) {
        const chosen = (await readSettings()).tally?.collections ?? "all";
        if (chosen !== "all" && !chosen.includes(collection)) await writeSections({ tally: { collections: [...chosen, collection] } });
        return;
    }
    const { db } = await connectToDatabase();
    await db.collection("firms").updateOne({ _id: firmId }, { $addToSet: { accessibleTallyCollections: collection } });
}

/**
 * Choose a company for import, into `collection` (the suggestion when none is given). The connector picks it up at its next
 * check-in, within a minute, and imports its whole books. Choosing one again that is imported asks for it to be imported again.
 */
export async function importCompany(firmId: string | ObjectId, input: { key?: unknown; collection?: unknown }, context: AuditContext): Promise<{ madeVisible: string }> {
    const conn = await requireConnection(firmId);
    const company = companyOf(conn, input.key);
    const { db: tallyDb } = await connectToTallyDatabase();
    const collection = str(input.collection, 80).toLowerCase() || company.collection || (await defaultCollection(company.name, await listTallyCollectionNames(tallyDb)));
    if (!COLLECTION_NAME.test(collection)) {
        throw new HttpError("A collection name is 2 to 60 small letters, digits, underscores or hyphens, for example ansh_corporation.", 400, { fields: { collection: "invalid" } });
    }
    if (company.collection && company.collection !== collection && company.vouchers > 0) {
        throw new HttpError(`${company.name} already has bills in ${company.collection}. Remove its data first to file it elsewhere.`, 409);
    }
    if (await holdsOtherData(collection)) throw new HttpError(`The name ${collection} is taken by something else. Choose another.`, 409);
    if (!isSingleFirm() && (await usedByAnotherFirm(conn, collection))) {
        throw new HttpError(`The collection ${collection} is filled by another firm's connector. Choose another name.`, 409);
    }
    const isNew = (await (await billsCollection(collection)).findOne({}, { projection: { _id: 1 } })) === null;
    const now = new Date();
    await (await connections()).updateOne(
        { _id: conn._id, "companies.key": company.key },
        { $set: { "companies.$.imported": true, "companies.$.collection": collection, "companies.$.importRequestedAt": now, "companies.$.lastError": "", updatedAt: now } },
    );
    if (isNew) await allowCollection(conn.firmId, collection);
    firmsByCollection.delete(collection);
    await audit(context, conn.firmId, { company: company.name, imported: company.imported, collection: company.collection || null }, { company: company.name, imported: true, collection });
    return { madeVisible: isNew ? collection : "" };
}

/** Stop syncing a company. Its bills stay searchable as they are. */
export async function stopCompany(firmId: string | ObjectId, key: unknown, context: AuditContext): Promise<void> {
    const conn = await requireConnection(firmId);
    const company = companyOf(conn, key);
    if (!company.imported) return;
    await (await connections()).updateOne({ _id: conn._id, "companies.key": company.key }, { $set: { "companies.$.imported": false, updatedAt: new Date() } });
    await audit(context, conn.firmId, { company: company.name, imported: true }, { company: company.name, imported: false });
}

/** Sync now: every live company's changes are read at the connector's next check-in, without waiting for a pause in the Tally work. */
export async function requestSync(firmId: string | ObjectId): Promise<void> {
    const conn = await requireConnection(firmId);
    await (await connections()).updateOne({ _id: conn._id }, { $set: { syncRequestedAt: new Date() } });
}

/**
 * Read one company again, every bill of it (an older year is never read again by itself). Asked for as an import:
 * the connector's own "refresh" reads only the vouchers altered since the last sync and lists the GUIDs of the rest
 * (sync.js step 8), which would not put right a bill this side got wrong.
 */
export async function requestRefresh(firmId: string | ObjectId, key: unknown): Promise<void> {
    const conn = await requireConnection(firmId);
    const company = companyOf(conn, key);
    if (!company.imported) throw new HttpError(`${company.name} is not imported.`, 409);
    await (await connections()).updateOne({ _id: conn._id, "companies.key": company.key }, { $set: { "companies.$.importRequestedAt": new Date() } });
}

/**
 * Removes the old imported bills (from the DayBook XML importer) that the connector did not find in Tally, in the days its last
 * full listing of this company covered. Bills the connector did find were taken over when they came, and are not touched.
 */
export async function removeStaleOldBills(firmId: string | ObjectId, key: unknown, context: AuditContext): Promise<{ removed: number }> {
    const conn = await requireConnection(firmId);
    const company = companyOf(conn, key);
    if (!company.imported || !company.lastFullSyncAt || !company.importedFrom || !company.importedTo) {
        throw new HttpError(`${company.name} has not been imported in full yet.`, 409);
    }
    const bills = await billsCollection(company.collection);
    const result = await bills.deleteMany({ guid: { $exists: false }, date: { $gte: company.importedFrom, $lte: company.importedTo } });
    await audit(context, conn.firmId, { company: company.name, staleOldBills: result.deletedCount }, { company: company.name, staleOldBills: 0 });
    return { removed: result.deletedCount };
}

/** Removes what the connector imported for a company and stops syncing it. Old imported bills (without a GUID) are not touched. */
export async function removeCompanyData(firmId: string | ObjectId, key: unknown, context: AuditContext): Promise<{ removed: number }> {
    const conn = await requireConnection(firmId);
    const company = companyOf(conn, key);
    let removed = 0;
    if (company.collection) {
        const bills = await billsCollection(company.collection);
        removed = (await bills.deleteMany({ company_key: company.key, guid: { $type: "string" } })).deletedCount;
    }
    await (await connections()).updateOne(
        { _id: conn._id, "companies.key": company.key },
        {
            $set: {
                "companies.$.imported": false, "companies.$.collection": "", "companies.$.altMstId": 0, "companies.$.altVchId": 0, "companies.$.lastSyncAt": null,
                "companies.$.lastFullSyncAt": null, "companies.$.lastRunStartedAt": null, "companies.$.lastFullRunStartedAt": null, "companies.$.importRequestedAt": null,
                "companies.$.refreshRequestedAt": null, "companies.$.lastError": "", "companies.$.vouchers": 0, "companies.$.importedFrom": "", "companies.$.importedTo": "",
                updatedAt: new Date(),
            },
        },
    );
    await audit(context, conn.firmId, { company: company.name, collection: company.collection || null, bills: removed }, { company: company.name, collection: null, bills: 0 });
    return { removed };
}

// ---- the connector's check-in ----

function statusBody(conn: TallyConnectionDoc) {
    const older = archivedKeys(conn);
    return {
        groups: [] as string[],
        firms: conn.companies.map((c) => {
            const archived = older.has(c.key);
            const refresh = c.imported && waitingSince(c.refreshRequestedAt, c.lastFullRunStartedAt);
            return {
                guid: c.key,
                name: c.name,
                altMstId: c.altMstId,
                altVchId: c.altVchId,
                lastSyncAt: iso(c.lastSyncAt),
                lastFullSyncAt: iso(c.lastFullSyncAt),
                syncRequested: c.imported && waitingSince(conn.syncRequestedAt, c.lastRunStartedAt),
                fullSyncRequested: !archived && refresh,
                refreshRequested: refresh,
                billsCheckRequested: false,
                billsCheckFrom: "",
                imported: c.imported,
                importRequested: c.imported && waitingSince(c.importRequestedAt, c.lastFullRunStartedAt),
                scanRequested: false,
                archived,
                firm: firmLabelOf(c.name),
                year: yearTagOf(c.name),
                importFrom: c.booksFrom,
            };
        }),
        instant: false,
        recentDeletions: RECENT_DELETIONS,
        lastSyncAt: iso(conn.companies.reduce<Date | null>((latest, c) => (c.lastSyncAt && (!latest || c.lastSyncAt > latest) ? c.lastSyncAt : latest), null)),
    };
}

/** A connector before 1.3, and the connector's own `test` command: the status alone. */
export async function connectorStatus(conn: TallyConnectionDoc, version: string) {
    await (await connections()).updateOne({ _id: conn._id }, { $set: { lastSeenAt: new Date(), ...(version ? { connectorVersion: version } : {}) } });
    return statusBody(conn);
}

function newCompany(key: string, name: string, guid: string): TallyCompanyDoc {
    return {
        key, name, tallyGuid: guid, booksFrom: "", startingFrom: "", lastVoucherDate: "", open: true, seenAt: null, imported: false, collection: "",
        importRequestedAt: null, refreshRequestedAt: null, altMstId: 0, altVchId: 0, lastSyncAt: null, lastFullSyncAt: null, lastRunStartedAt: null,
        lastFullRunStartedAt: null, lastError: "", vouchers: 0, importedFrom: "", importedTo: "",
    };
}

/**
 * The connector's check-in, about once a minute: `{ companies: [{name, guid, booksFrom, startingFrom, lastVoucherDate}], mode,
 * machine }`, every company open in Tally, or `tallyProblem` when it cannot read Tally. The answer says which companies to
 * import and keep syncing (`firms`) and the key to file each one under (`keys`).
 */
export async function checkIn(conn: TallyConnectionDoc, body: Record<string, unknown>, version: string) {
    const store = await connections();
    const now = new Date();
    const problem = str(body.tallyProblem, 300);
    const base = {
        lastSeenAt: now,
        connectorMode: ["tally", "files", "service"].includes(str(body.mode, 20)) ? str(body.mode, 20) : "",
        connectorMachine: str(body.machine, 64),
        ...(version ? { connectorVersion: version } : {}),
    };
    if (problem) {
        await store.updateOne({ _id: conn._id }, { $set: { ...base, tallyProblem: problem, tallyProblemSince: conn.tallyProblem ? conn.tallyProblemSince ?? now : now } });
        const fresh = (await store.findOne({ _id: conn._id })) ?? conn;
        return { ...statusBody(fresh), keys: [] as { name: string; key: string }[] };
    }

    const reported = (Array.isArray(body.companies) ? body.companies : [])
        .filter((c): c is Record<string, unknown> => !!c && typeof c === "object")
        .map((c) => ({ name: str(c.name, 200), guid: str(c.guid, 120), booksFrom: dashedDay(c.booksFrom), startingFrom: dashedDay(c.startingFrom), lastVoucherDate: dashedDay(c.lastVoucherDate) }))
        .filter((c) => c.name);
    const byName = new Map(reported.map((c) => [sameName(c.name), c]));
    const keyed = assignKeys(conn.companies, [...byName.values()]);
    const known = new Set(conn.companies.map((c) => c.key));
    const fresh = keyed.filter((k) => !known.has(k.key));
    if (conn.companies.length + fresh.length > MAX_COMPANIES) {
        throw new HttpError(`At most ${MAX_COMPANIES} Tally companies can be listed for one firm. Close the ones not needed in Tally.`, 409);
    }

    const ops: AnyBulkWriteOperation<TallyConnectionDoc>[] = [{ updateOne: { filter: { _id: conn._id }, update: { $set: { ...base, tallyProblem: "", tallyProblemSince: null } } } }];
    for (const k of keyed) {
        const r = byName.get(sameName(k.name))!;
        const seen = { name: r.name, tallyGuid: r.guid, booksFrom: r.booksFrom, startingFrom: r.startingFrom, lastVoucherDate: r.lastVoucherDate, open: true, seenAt: now };
        if (known.has(k.key)) {
            const set = Object.fromEntries(Object.entries(seen).map(([field, value]) => [`companies.$.${field}`, value]));
            ops.push({ updateOne: { filter: { _id: conn._id, "companies.key": k.key }, update: { $set: set } } });
        } else {
            ops.push({ updateOne: { filter: { _id: conn._id, "companies.key": { $ne: k.key } }, update: { $push: { companies: { ...newCompany(k.key, r.name, r.guid), ...seen } } } } });
        }
    }
    const openKeys = keyed.map((k) => k.key);
    ops.push({ updateOne: { filter: { _id: conn._id }, update: { $set: { "companies.$[c].open": false } }, arrayFilters: [{ "c.key": { $nin: openKeys } }] } });
    await store.bulkWrite(ops, { ordered: true });

    const after = (await store.findOne({ _id: conn._id })) ?? conn;
    return { ...statusBody(after), keys: keyed.map((k) => ({ name: k.name, key: k.key })) };
}

// ---- a sync run ----

/**
 * Begin a run for one Tally company: `{kind:'start', company:{name, guid}, full:[kinds], voucherRange, recentRange, light}`.
 * `guid` is the key handed out at check-in. A company that is not chosen for import here is refused, in words the connector logs.
 */
export async function startRun(conn: TallyConnectionDoc, body: Record<string, unknown>): Promise<TallyRunDoc> {
    const target = (body.company && typeof body.company === "object" ? body.company : {}) as Record<string, unknown>;
    const name = str(target.name, 200);
    if (!name) throw new HttpError("company.name is required", 400);
    const key = str(target.guid, 300) || nameKey(name);
    const company = conn.companies.find((c) => c.key === key) ?? conn.companies.find((c) => sameName(c.name) === sameName(name));
    if (!company || !company.imported || !company.collection) {
        throw new HttpError(`${name} is not chosen for import in SmartCare. Choose it there under Tally connection, or leave it out of this connector's own list (setup).`, 409);
    }
    const full = Array.isArray(body.full) ? body.full.filter((k): k is string => typeof k === "string" && FULL_KINDS.includes(k)) : [];
    const range = (body.voucherRange && typeof body.voucherRange === "object" ? body.voucherRange : {}) as Record<string, unknown>;
    const voucherRange = { from: compactDay(range.from), to: compactDay(range.to) };
    if (full.includes("voucherGuids") && (!voucherRange.from || !voucherRange.to)) throw new HttpError("voucherRange is required for a full voucher index", 400);
    const light = body.light === true && full.length === 0;
    const recent = (body.recentRange && typeof body.recentRange === "object" ? body.recentRange : {}) as Record<string, unknown>;
    const lists = !full.includes("voucherGuids") && !light;
    const recentRange = { from: lists ? compactDay(recent.from) : "", to: lists ? compactDay(recent.to) : "" };

    await ensureVoucherIndexes(await billsCollection(company.collection));
    const now = new Date();
    const version = str(body.connectorVersion, 40);
    await (await connections()).updateOne({ _id: conn._id }, { $set: { lastSeenAt: now, ...(version ? { connectorVersion: version } : {}) } });
    const run: TallyRunDoc = {
        _id: new ObjectId(), runId: randomUUID(), connectionId: conn._id, firmId: conn.firmId, companyKey: company.key, companyName: company.name,
        collection: company.collection, status: "running", full, light, voucherRange,
        recentRange: recentRange.from && recentRange.to && recentRange.from <= recentRange.to ? recentRange : { from: "", to: "" },
        connectorVersion: version, received: 0, kept: 0, removed: 0, guidsListed: 0, deleted: 0, error: "", note: "", startedAt: now, finishedAt: null,
    };
    await (await runs()).insertOne(run);
    return run;
}

export async function findRun(conn: TallyConnectionDoc, runId: unknown): Promise<TallyRunDoc> {
    const id = str(runId, 64);
    if (!id) throw new HttpError("runId is required", 400);
    const run = await (await runs()).findOne({ connectionId: conn._id, runId: id });
    if (!run) throw new HttpError("Unknown sync run", 404);
    if (run.status !== "running") throw new HttpError("This sync run is already finished", 409);
    return run;
}

export interface IngestCounts {
    created: number;
    updated: number;
    skipped: number;
}

/**
 * Sales bills of a batch are stored by their Tally GUID; an older copy (lower AlterID) never overwrites a newer one. A voucher
 * that is not a sales bill (any more) is not kept. A bill the old importer brought (same number, type and day, no GUID yet) is
 * taken over in place, so it never shows twice.
 */
async function ingestVouchers(run: TallyRunDoc, records: unknown[]): Promise<IngestCounts> {
    const parsed = records.map(normalizeVoucher).filter((v): v is IncomingVoucher => !!v);
    const counts: IngestCounts = { created: 0, updated: 0, skipped: records.length - parsed.length };
    const bills = await billsCollection(run.collection);
    const company = { key: run.companyKey, name: run.companyName };
    let removed = 0;
    if (parsed.length) {
        const existing = await bills
            .find({ company_key: company.key, guid: { $in: parsed.map((v) => v.guid) } }, { projection: { guid: 1, alter_id: 1 } })
            .toArray();
        const byGuid = new Map(existing.map((e) => [e.guid as string, e]));
        const fresh = parsed.filter((v) => isKept(v) && !byGuid.has(v.guid));
        const legacy = fresh.length
            ? await bills
                  .find({ guid: { $exists: false }, voucher_number: { $in: [...new Set(fresh.map((v) => v.voucherNumber))] } }, { projection: { voucher_number: 1, voucher_type: 1, date: 1 } })
                  .toArray()
            : [];
        const adoptable = new Map<string, ObjectId[]>();
        for (const doc of legacy) adoptable.set(legacyMatchKey(doc), [...(adoptable.get(legacyMatchKey(doc)) ?? []), doc._id]);

        const now = new Date();
        const ops: AnyBulkWriteOperation<Document>[] = [];
        const done = new Set<string>();
        for (const v of parsed) {
            // The same voucher twice in one batch: the first stands.
            if (done.has(v.guid)) {
                counts.skipped += 1;
                continue;
            }
            done.add(v.guid);
            const prev = byGuid.get(v.guid);
            if (!isKept(v)) {
                if (prev) {
                    ops.push({ deleteOne: { filter: { _id: prev._id } } });
                    removed += 1;
                }
                counts.skipped += 1;
                continue;
            }
            if (prev && num(prev.alter_id) > v.alterId) {
                ops.push({ updateOne: { filter: { _id: prev._id }, update: { $set: { seen_run: run.runId, deleted_in_tally: false } } } });
                counts.skipped += 1;
                continue;
            }
            const $set = { ...storedVoucher(v, company), seen_run: run.runId, synced_at: now };
            if (prev) {
                ops.push({ updateOne: { filter: { _id: prev._id }, update: { $set } } });
                counts.updated += 1;
                continue;
            }
            const old = adoptable.get(legacyMatchKey({ voucher_number: v.voucherNumber, voucher_type: v.voucherType, date: v.date }))?.shift();
            if (old) {
                ops.push({ updateOne: { filter: { _id: old, guid: { $exists: false } }, update: { $set } } });
                counts.updated += 1;
            } else {
                ops.push({ updateOne: { filter: { company_key: company.key, guid: v.guid }, update: { $set, $setOnInsert: { created_at: now } }, upsert: true } });
                counts.created += 1;
            }
        }
        if (ops.length) await bills.bulkWrite(ops, { ordered: false });
    }
    await (await runs()).updateOne({ _id: run._id }, { $inc: { received: records.length, kept: counts.created + counts.updated, removed } });
    return counts;
}

/** The GUID of every voucher Tally has in the run's days: those bills are still there (and one marked deleted is back). */
async function ingestVoucherGuids(run: TallyRunDoc, records: unknown[]): Promise<IngestCounts> {
    const guids = records.map((r) => (r && typeof r === "object" ? str((r as Record<string, unknown>).guid, 120) : str(r, 120))).filter(Boolean);
    if (guids.length) {
        const bills = await billsCollection(run.collection);
        await bills.updateMany({ company_key: run.companyKey, guid: { $in: guids } }, { $set: { seen_run: run.runId, deleted_in_tally: false } });
        await (await runs()).updateOne({ _id: run._id }, { $inc: { guidsListed: guids.length } });
    }
    return { created: 0, updated: 0, skipped: 0 };
}

/** One batch of a run. A kind this side does not know is refused the way the connector expects of a CRM not yet updated. */
export async function ingest(run: TallyRunDoc, kind: string, records: unknown[]): Promise<IngestCounts> {
    if (kind === "vouchers") return ingestVouchers(run, records);
    if (kind === "voucherGuids") return ingestVoucherGuids(run, records);
    if (UNUSED_KINDS.has(kind)) return { created: 0, updated: 0, skipped: records.length };
    throw new HttpError(`Unknown kind "${kind}"`, 400);
}

/**
 * Finish a run. A light run (the connector's bills check or instant pass) and a failed one change no counter, so the next
 * sync still reads everything that changed. Otherwise: the bills of the listed days that Tally no longer listed are marked
 * deleted (never removed, so a listing that came wrong is put right by the next), and the company's change counters are kept.
 */
export async function completeRun(conn: TallyConnectionDoc, run: TallyRunDoc, body: Record<string, unknown>): Promise<{ run: TallyRunDoc; deleted: number }> {
    const store = await connections();
    const runStore = await runs();
    const now = new Date();
    const error = str(body.error, 1000);
    const inCompany = { _id: conn._id, "companies.key": run.companyKey };
    const current = (await runStore.findOne({ _id: run._id })) ?? run;

    if (error || run.light) {
        const status = error ? "failed" : "completed";
        await runStore.updateOne({ _id: run._id }, { $set: { status, error, finishedAt: now } });
        await store.updateOne({ _id: conn._id }, { $set: { lastSeenAt: now } });
        if (error && !run.light) await store.updateOne(inCompany, { $set: { "companies.$.lastError": error } });
        return { run: { ...current, status, error, finishedAt: now }, deleted: 0 };
    }

    const bills = await billsCollection(run.collection);
    const fullListing = run.full.includes("voucherGuids");
    const listed = fullListing ? run.voucherRange : current.guidsListed > 0 ? run.recentRange : null;
    let deleted = 0;
    let note = "";
    if (listed?.from && listed?.to) {
        const gone = {
            company_key: run.companyKey, guid: { $type: "string" as const }, deleted_in_tally: { $ne: true }, seen_run: { $ne: run.runId },
            date: { $gte: listed.from, $lte: listed.to },
        };
        // A full listing that came empty for a company we hold bills of is far more likely a reading problem than every bill deleted.
        if (fullListing && current.guidsListed === 0 && (await bills.countDocuments(gone, { limit: 1 })) > 0) {
            note = "Tally listed no vouchers for these days, so no bill was marked deleted.";
        } else {
            deleted = (await bills.updateMany(gone, { $set: { deleted_in_tally: true, deleted_at: now } })).modifiedCount;
        }
    }

    const altMstId = num(body.altMstId);
    const altVchId = num(body.altVchId);
    const set: Record<string, unknown> = {
        "companies.$.lastSyncAt": now,
        "companies.$.lastRunStartedAt": run.startedAt,
        "companies.$.lastError": "",
        "companies.$.vouchers": await bills.countDocuments({ company_key: run.companyKey, guid: { $type: "string" }, deleted_in_tally: { $ne: true } }),
    };
    if (altMstId > 0) set["companies.$.altMstId"] = altMstId;
    if (altVchId > 0) set["companies.$.altVchId"] = altVchId;
    if (isFullRun(run.full)) {
        set["companies.$.lastFullSyncAt"] = now;
        set["companies.$.lastFullRunStartedAt"] = run.startedAt;
    }
    if (fullListing && !note) {
        set["companies.$.importedFrom"] = run.voucherRange.from;
        set["companies.$.importedTo"] = run.voucherRange.to;
    }
    await store.updateOne(inCompany, { $set: set });
    await store.updateOne({ _id: conn._id }, { $set: { lastSeenAt: now } });
    await runStore.updateOne({ _id: run._id }, { $set: { status: "completed", finishedAt: now, deleted, note } });
    return { run: { ...current, status: "completed", finishedAt: now, deleted, note }, deleted };
}

// ---- one entry for both admin routes (the owner's on a single-firm install, the master admin's in SaaS) ----

export const CONNECTION_ACTIONS = ["generate-token", "revoke-token", "import", "stop", "sync", "refresh", "remove-old-bills", "remove-data"] as const;
export type ConnectionAction = (typeof CONNECTION_ACTIONS)[number];

export interface ConnectionActionResult {
    connection: TallyConnectionView;
    /** Only after `generate-token`, and only this once. */
    token?: string;
    removed?: number;
    /** Only after `import`: the collection the firm can read from now on, when the import made it (a new collection). */
    madeVisible?: string;
}

export async function runConnectionAction(firmId: string, body: Record<string, unknown>, context: AuditContext): Promise<ConnectionActionResult> {
    const action = str(body.action, 40) as ConnectionAction;
    if (!CONNECTION_ACTIONS.includes(action)) throw new HttpError("Unknown action.", 400);
    const extra: { token?: string; removed?: number; madeVisible?: string } = {};
    if (action === "generate-token") extra.token = (await generateToken(firmId, context)).token;
    else if (action === "revoke-token") await revokeToken(firmId, context);
    else if (action === "import") extra.madeVisible = (await importCompany(firmId, { key: body.key, collection: body.collection }, context)).madeVisible || undefined;
    else if (action === "stop") await stopCompany(firmId, body.key, context);
    else if (action === "sync") await requestSync(firmId);
    else if (action === "refresh") await requestRefresh(firmId, body.key);
    else if (action === "remove-old-bills") extra.removed = (await removeStaleOldBills(firmId, body.key, context)).removed;
    else extra.removed = (await removeCompanyData(firmId, body.key, context)).removed;
    return { connection: await getConnectionView(firmId), ...extra };
}
