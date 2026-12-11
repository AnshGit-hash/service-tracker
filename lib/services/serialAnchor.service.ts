// lib/services/serialAnchor.service.ts
//
// The per-serial purchase-date anchor (milestone WS, docs/WARRANTY_ARCHITECTURE.md section 16 in the Trace repo).
// One document per (firm, serial) remembers the date typed on the serial's first registration; later visits read it,
// replacements point at the root of their chain, and only a firm admin correction (with a reason) moves it.
//
// Modes (SERIAL_ANCHOR_MODE, per-firm override firms.serialAnchorMode):
//   off     nothing is read or written; every flow keeps today's behaviour.
//   shadow  anchors and links are written, the view is returned, jobs keep the typed date; differences are logged.
//   on      enforced: the anchored date is the job's date, the field is locked, a missing date is a 400.

import { moduleAllowsSideEffect } from "@/lib/entitlements/firm-checks";
import { ObjectId, type ClientSession, type Collection, type Db, type Filter, type MongoClient } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import { HttpError } from "@/lib/security/validation";
import {
    SERIAL_ANCHOR_COLLECTION,
    type AnchorAction,
    type AnchorFirstRegistration,
    type AnchorHistoryEntry,
    type AnchorJobKind,
    type AnchorOwner,
    type AnchorSource,
    type AnchorState,
    type Grandfathered,
    type IssueRef,
    type SerialAnchorMode,
    type SerialPurchaseAnchor,
} from "@/lib/models/serialPurchaseAnchor.model";
import { dayString, isPlaceholderSerial, istDay, PLACEHOLDER_WORDS, sameDay, serialKeyOf, toUtcDay } from "@/lib/utils/serial-key";
import { isFirmAdminRole } from "@/lib/auth/roles";

export const MIN_ANCHOR_DATE = new Date(Date.UTC(2000, 0, 1));
const MAX_CHAIN_WALK = 50;

export type Store = { client: MongoClient; db: Db };

export interface AnchorCtx {
    userId?: string | ObjectId | null;
    /** Skips the mode lookup (the caller already knows it). */
    mode?: SerialAnchorMode;
    session?: ClientSession;
    /** Business time of the event; defaults to now. Backfill passes the job's own time. */
    eventAt?: Date;
    companyId?: ObjectId | string | null;
    companyName?: string;
    productId?: ObjectId | string | null;
    productName?: string;
    owner?: { contactId?: ObjectId | string | null; phoneDigits?: string; name: string };
    /** Backfill: a missing date is allowed (the root stays undated) and new anchors carry the run id. */
    backfill?: { runId: string };
    /** Scratch store for a backfill dry run. */
    store?: Store;
}

export interface JobRef {
    kind: AnchorJobKind;
    id: string;
    code: string;
}

type PurchaseDateSource = "first_registration" | "anchor" | "inherited" | "dated_later" | "typed";

export interface RegistrationResult {
    status: "off" | "placeholder" | "collision" | "created" | "existing" | "dated_later";
    anchorKey: string | null;
    /** The anchor's effective date, or null when there is none (yet). */
    anchorDate: Date | null;
    typedDate: Date | null;
    /** The date the job must store. */
    jobDate: Date | null;
    purchaseDateSource: PurchaseDateSource;
    /** True when the anchored date replaced what was typed (mode on). */
    locked: boolean;
    /** The typed date differs from the anchored one, or (shadow) it was not a usable date. */
    differs: boolean;
    /** Shadow: a date was typed but is not a valid date (the job keeps it as typed; the difference is recorded). */
    typedInvalid?: boolean;
    /** Shadow: the typed value as received, kept in the difference record when it is not a valid date. */
    typedRaw?: string;
    /** The serial is the root of its chain or a replacement of it. */
    kind: "root" | "replacement" | null;
    mode: SerialAnchorMode;
}

export interface LinkResult {
    linked: boolean;
    reason?: "off" | "placeholder" | "same_serial" | "cycle" | "already_linked" | "out_of_order";
    reissued?: boolean;
    rootKey?: string;
    rootSerial?: string;
    effectiveDate?: Date | null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Plumbing
// ---------------------------------------------------------------------------------------------------------------------

async function getStore(ctx?: AnchorCtx): Promise<Store> {
    return ctx?.store ?? (await connectToDatabase());
}

const indexesReady = new Map<string, Promise<void>>();

/** Cheap and idempotent; created once per process per database. */
export async function ensureAnchorIndexes(db: Db) {
    const key = db.databaseName;
    if (!indexesReady.has(key)) {
        const col = db.collection(SERIAL_ANCHOR_COLLECTION);
        indexesReady.set(
            key,
            (async () => {
                await col.createIndex({ firmId: 1, serialKey: 1 }, { unique: true });
                await col.createIndex({ firmId: 1, rootKey: 1 }, { sparse: true });
                await col.createIndex({ firmId: 1, updatedAt: 1 });
                await col.createIndex({ firmId: 1, "firstRegistration.id": 1 });
                await col.createIndex({ backfillRunId: 1 }, { sparse: true });
                await col.createIndex({ firmId: 1, "grandfathered.at": 1 }, { partialFilterExpression: { grandfathered: { $type: "object" } } });
                await ensureJobSerialIndexes(db);
            })().catch((err) => {
                indexesReady.delete(key);
                throw err;
            })
        );
    }
    await indexesReady.get(key);
}

/** Case-insensitive equality (no regex), so the serial lookups below can use these indexes. */
const CI = { locale: "en", strength: 2 } as const;

/**
 * Indexes on the job collections for the "does any other job mention this serial" checks. Keyed on the stored normalised
 * key (anchorKey, written by shadow/on) and, for jobs saved before anchoring, on the serial as typed (case-insensitive).
 */
async function ensureJobSerialIndexes(db: Db) {
    const make = (collection: string, spec: Record<string, 1>, name: string, ci: boolean) =>
        db.collection(collection).createIndex(spec, { name, ...(ci ? { collation: CI } : {}) });
    await Promise.all([
        make("serviceRequests", { firmId: 1, "servicedProducts.items.anchorKey": 1 }, "ws_firm_item_anchorKey", true),
        make("serviceRequests", { firmId: 1, "servicedProducts.items.serialNumber": 1 }, "ws_firm_item_serial_ci", true),
        make("onSiteRequests", { firmId: 1, "billingDetails.anchorKey": 1 }, "ws_firm_ticket_anchorKey", true),
        make("onSiteRequests", { firmId: 1, "productDetails.serialNumber": 1 }, "ws_firm_ticket_serial_ci", true),
        make("directStockBills", { firmId: 1, serialNumber: 1 }, "ws_firm_bill_serial_ci", true),
    ]);
}

/** Forget the cached index check (tests that drop the database call this). */
export function resetAnchorIndexCache() {
    indexesReady.clear();
}

async function anchors(ctx?: AnchorCtx): Promise<{ col: Collection<SerialPurchaseAnchor>; db: Db; client: MongoClient }> {
    const { client, db } = await getStore(ctx);
    await ensureAnchorIndexes(db);
    return { col: db.collection<SerialPurchaseAnchor>(SERIAL_ANCHOR_COLLECTION), db, client };
}

function oid(value: ObjectId | string | null | undefined): ObjectId | null {
    if (!value) return null;
    return value instanceof ObjectId ? value : ObjectId.isValid(value) ? new ObjectId(value) : null;
}

/** Runs [fn] in the caller's session, or in a new transaction of its own. */
async function inTransaction<T>(ctx: AnchorCtx | undefined, fn: (session: ClientSession) => Promise<T>): Promise<T> {
    if (ctx?.session) return fn(ctx.session);
    const { client } = await getStore(ctx);
    const session = client.startSession();
    try {
        let out!: T;
        await session.withTransaction(async () => {
            out = await fn(session);
        });
        return out;
    } finally {
        await session.endSession();
    }
}

export function parseMode(value: unknown): SerialAnchorMode | null {
    const v = String(value ?? "").trim().toLowerCase();
    return v === "off" || v === "shadow" || v === "on" ? v : null;
}

/** The mode for a firm: its own override when set (off|shadow|on), else SERIAL_ANCHOR_MODE, else off. */
export async function getAnchorMode(firmId: string, ctx?: AnchorCtx): Promise<SerialAnchorMode> {
    if (ctx?.mode) return ctx.mode;
    // Serial Purchase-Date Tracking switched off for the firm: the existing off path (P2.1.4). Shadow only logs it.
    if (!(await moduleAllowsSideEffect(firmId, "serial-anchors", "serial-anchor"))) return "off";
    const { db } = await getStore(ctx);
    const firm = await db.collection("firms").findOne({ _id: new ObjectId(firmId) }, { projection: { serialAnchorMode: 1 } });
    return parseMode(firm?.serialAnchorMode) ?? parseMode(process.env.SERIAL_ANCHOR_MODE) ?? "off";
}

const PLACEHOLDER_CACHE_MS = 60_000;
const placeholderCache = new Map<string, { at: number; values: string[] }>();

/** Drops the cached per-firm placeholder lists (the PUT endpoint and tests call this). */
export function clearPlaceholderCache() {
    placeholderCache.clear();
}

/** The firm's own placeholder entries (upper-cased keys), cached for 60 seconds per process. */
async function firmPlaceholders(db: Db, firmId: string): Promise<string[]> {
    const cacheKey = `${db.databaseName}:${firmId}`;
    const hit = placeholderCache.get(cacheKey);
    if (hit && Date.now() - hit.at < PLACEHOLDER_CACHE_MS) return hit.values;
    const firm = await db.collection("firms").findOne({ _id: new ObjectId(firmId) }, { projection: { anchorPlaceholderSerials: 1 } });
    const values = Array.isArray(firm?.anchorPlaceholderSerials) ? firm.anchorPlaceholderSerials.map(serialKeyOf) : [];
    placeholderCache.set(cacheKey, { at: Date.now(), values });
    return values;
}

/** Whether [serial] can carry an anchor at all (placeholders such as "000" or "NA" never do). */
export async function isAnchorable(firmId: string, serial: unknown, ctx?: AnchorCtx): Promise<boolean> {
    const { db } = await getStore(ctx);
    return !isPlaceholderSerial(serial, await firmPlaceholders(db, firmId));
}

const MAX_PLACEHOLDERS = 500;
const MAX_PLACEHOLDER_LENGTH = 64;

/** Validates and normalises a submitted list: strings of 1-64 characters, upper-cased, de-duplicated, at most 500. */
export function cleanPlaceholderValues(values: unknown): string[] {
    const bad = (message: string) => new HttpError(message, 400, { code: "PLACEHOLDER_LIST_INVALID" });
    if (!Array.isArray(values)) throw bad("values must be a list of text entries.");
    if (values.length > MAX_PLACEHOLDERS) throw bad(`A firm can have at most ${MAX_PLACEHOLDERS} entries.`);
    const out = new Set<string>();
    for (const v of values) {
        if (typeof v !== "string") throw bad("Every entry must be text.");
        const key = serialKeyOf(v);
        if (key.length < 1 || key.length > MAX_PLACEHOLDER_LENGTH) throw bad(`Every entry must be 1 to ${MAX_PLACEHOLDER_LENGTH} characters.`);
        out.add(key);
    }
    return [...out];
}

export async function getPlaceholderList(firmId: string, ctx?: AnchorCtx): Promise<{ values: string[]; builtIn: string[] }> {
    const { db } = await getStore(ctx);
    const firm = await db.collection("firms").findOne({ _id: new ObjectId(firmId) }, { projection: { anchorPlaceholderSerials: 1 } });
    if (!firm) throw new HttpError("Firm not found.", 404, { code: "FIRM_NOT_FOUND" });
    const values = Array.isArray(firm.anchorPlaceholderSerials) ? firm.anchorPlaceholderSerials.map(serialKeyOf) : [];
    return { values, builtIn: [...PLACEHOLDER_WORDS] };
}

/**
 * Replaces the firm's own placeholder list and audits the change (the last 200 changes are kept on the firm).
 * Existing anchors for listed serials stay in the database but are inert from now on; the count is returned.
 */
export async function setPlaceholderList(input: { firmId: string; values: unknown; actorId: string; ctx?: AnchorCtx }): Promise<{ values: string[]; inertAnchors: number }> {
    const values = cleanPlaceholderValues(input.values);
    const { client, db } = await getStore(input.ctx);
    const fid = new ObjectId(input.firmId);
    const session = client.startSession();
    try {
        await session.withTransaction(async () => {
            const before = await db.collection("firms").findOne({ _id: fid }, { projection: { anchorPlaceholderSerials: 1 }, session });
            if (!before) throw new HttpError("Firm not found.", 404, { code: "FIRM_NOT_FOUND" });
            const old = new Set<string>((Array.isArray(before.anchorPlaceholderSerials) ? before.anchorPlaceholderSerials : []).map(serialKeyOf));
            const next = new Set(values);
            const added = values.filter((v) => !old.has(v));
            const removed = [...old].filter((v) => !next.has(v));
            const update: Record<string, unknown> = { $set: { anchorPlaceholderSerials: values } };
            if (added.length || removed.length) {
                update.$push = { anchorPlaceholderAudit: { $each: [{ at: new Date(), byUserId: oid(input.actorId), added, removed }], $slice: -200 } };
            }
            await db.collection("firms").updateOne({ _id: fid }, update as any, { session });
        });
    } finally {
        await session.endSession();
    }
    clearPlaceholderCache();
    const { col } = await anchors(input.ctx);
    const inertAnchors = values.length ? await col.countDocuments({ firmId: fid, serialKey: { $in: values } }) : 0;
    console.log(`[serial-anchor] placeholder list of firm ${input.firmId} changed by ${input.actorId}: ${values.length} entries, ${inertAnchors} anchors inert`);
    return { values, inertAnchors };
}

/**
 * A purchase date typed by staff. Strict (mode on) rejects an invalid, future or pre-2000 date with a 400; lenient
 * keeps the flows of shadow/off unblocked by treating such a value as "not usable". Only "YYYY-MM-DD" (or an ISO date-time)
 * is a date: "2026-02-30" and "05/02/2026" are not. "Future" is judged against the IST day of [at] (default now; the backfill
 * passes the job's creation time).
 */
export function parseTypedDate(value: unknown, strict: boolean, at = new Date()): Date | null {
    if (value === undefined || value === null || value === "") return null;
    const day = toUtcDay(value);
    const bad = !day || day.getTime() < MIN_ANCHOR_DATE.getTime() || day.getTime() > istDay(at).getTime();
    if (bad) {
        if (strict) throw new HttpError("The purchase date is not valid. Use a real date (YYYY-MM-DD) that is not in the future.", 400, { code: "PURCHASE_DATE_INVALID" });
        return null;
    }
    return day;
}

const hasValue = (v: unknown) => v !== undefined && v !== null && v !== "";

function required(serial: string): HttpError {
    return new HttpError(`The purchase date is required for serial ${serial}.`, 400, { code: "PURCHASE_DATE_REQUIRED", serial });
}

function snapshot(doc: AnchorState): AnchorState {
    return {
        kind: doc.kind,
        purchaseDate: doc.purchaseDate ?? null,
        source: doc.source,
        rootKey: doc.rootKey ?? null,
        replacedFromKey: doc.replacedFromKey ?? null,
        depth: doc.depth ?? 0,
        issuedAt: doc.issuedAt ?? null,
        issueRef: doc.issueRef ?? null,
        currentOwner: doc.currentOwner ?? null,
        stateAt: doc.stateAt,
        detachedRoot: doc.detachedRoot ?? null,
        grandfathered: doc.grandfathered ?? null,
    };
}

/** Whether the event [ref] is currently applied to the history: applied by one of [actions] and not unlinked since. */
function appliedByRef(history: AnchorHistoryEntry[], ref: string, actions: AnchorAction[]): boolean {
    let applied = false;
    for (const h of history) {
        if (h.ref !== ref || h.outOfOrder) continue;
        if (actions.includes(h.action)) applied = true;
        else if (h.action === "unlinked") applied = false;
    }
    return applied;
}

function ownerOf(ctx: AnchorCtx, since: Date, ref?: string): AnchorOwner | null {
    if (!ctx.owner) return null;
    return {
        contactId: oid(ctx.owner.contactId),
        phoneDigits: ctx.owner.phoneDigits,
        name: ctx.owner.name,
        since,
        ref,
    };
}

function historyEntry(ctx: AnchorCtx, action: AnchorAction, before: AnchorState | null, after: AnchorState | null, extra: Partial<AnchorHistoryEntry> = {}): AnchorHistoryEntry {
    return { at: new Date(), eventAt: ctx.eventAt, byUserId: oid(ctx.userId), action, before, after, ...extra };
}

async function load(col: Collection<SerialPurchaseAnchor>, firmId: ObjectId, key: string, session?: ClientSession) {
    return col.findOne({ firmId, serialKey: key }, { session });
}

type RootInfo = { serialKey: string; serial: string; purchaseDate: Date | null; source: AnchorSource; doc: SerialPurchaseAnchor | null };

/** The root a document reads its date from: itself, its detached snapshot, or the root document it points at. */
async function rootOf(col: Collection<SerialPurchaseAnchor>, doc: SerialPurchaseAnchor, session?: ClientSession): Promise<RootInfo> {
    if (doc.kind === "root") return { serialKey: doc.serialKey, serial: doc.serial, purchaseDate: doc.purchaseDate ?? null, source: doc.source, doc };
    if (doc.detachedRoot) {
        const d = doc.detachedRoot;
        return { serialKey: d.serialKey, serial: d.serial, purchaseDate: d.purchaseDate ?? null, source: d.source, doc: null };
    }
    let current: SerialPurchaseAnchor | null = doc.rootKey ? await load(col, doc.firmId, doc.rootKey, session) : null;
    for (let hop = 0; current && current.kind !== "root" && hop < 5; hop++) {
        current = current.rootKey && !current.detachedRoot ? await load(col, doc.firmId, current.rootKey, session) : null;
    }
    if (!current || current.kind !== "root") {
        return { serialKey: doc.rootKey ?? doc.serialKey, serial: doc.rootKey ?? doc.serial, purchaseDate: doc.effectivePurchaseDate ?? null, source: "inherited", doc: null };
    }
    return { serialKey: current.serialKey, serial: current.serial, purchaseDate: current.purchaseDate ?? null, source: current.source, doc: current };
}

const MEMBERS = (firmId: ObjectId, rootKey: string): Filter<SerialPurchaseAnchor> => ({
    firmId,
    rootKey,
    serialKey: { $ne: rootKey },
    detachedRoot: null,
});

/**
 * Whether any job other than [exclude] mentions the serial as the unit being registered or sold. Index lookups, no regex:
 * the stored normalised key (anchorKey) for jobs saved under the anchor, and a case-insensitive equality on the serial as
 * typed for jobs saved before it (both have collation indexes, see ensureJobSerialIndexes).
 */
async function hasOtherJobs(db: Db, firmId: ObjectId, serial: string, exclude?: { kind: AnchorJobKind; id: string }, session?: ClientSession): Promise<boolean> {
    const key = serialKeyOf(serial);
    const ex = (kind: AnchorJobKind) => (exclude && exclude.kind === kind && ObjectId.isValid(exclude.id) ? { _id: { $ne: new ObjectId(exclude.id) } } : {});
    const opts = { projection: { _id: 1 }, session, collation: CI };
    const [rma, onSite, bill] = await Promise.all([
        db.collection("serviceRequests").findOne({ firmId, $or: [{ "servicedProducts.items.anchorKey": key }, { "servicedProducts.items.serialNumber": key }], ...ex("rma") }, opts),
        db.collection("onSiteRequests").findOne({ firmId, $or: [{ "billingDetails.anchorKey": key }, { "productDetails.serialNumber": key }], ...ex("on_site") }, opts),
        db.collection("directStockBills").findOne({ firmId, serialNumber: key, ...ex("direct_bill") }, opts),
    ]);
    return !!(rma || onSite || bill);
}

async function refreshMembers(col: Collection<SerialPurchaseAnchor>, firmId: ObjectId, rootKey: string, date: Date | null, session?: ClientSession) {
    await col.updateMany(MEMBERS(firmId, rootKey), { $set: { effectivePurchaseDate: date, updatedAt: new Date() }, $inc: { version: 1 } }, { session });
}

function brandCollides(doc: SerialPurchaseAnchor, ctx: AnchorCtx): boolean {
    const a = doc.companyId?.toString();
    const b = oid(ctx.companyId)?.toString();
    return !!a && !!b && a !== b;
}

// ---------------------------------------------------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------------------------------------------------

export async function getAnchor(firmId: string, serial: unknown, ctx?: AnchorCtx): Promise<SerialPurchaseAnchor | null> {
    const key = serialKeyOf(serial);
    if (!key) return null;
    const { col, db } = await anchors(ctx);
    if (isPlaceholderSerial(key, await firmPlaceholders(db, firmId))) return null;
    return load(col, new ObjectId(firmId), key, ctx?.session);
}

/** The date a serial counts from: its own for a root, the chain root's for a replacement. */
export async function resolveEffectiveDate(
    firmId: string,
    serial: unknown,
    ctx?: AnchorCtx
): Promise<{ anchor: SerialPurchaseAnchor | null; date: Date | null; root: RootInfo | null }> {
    const { col, db } = await anchors(ctx);
    if (isPlaceholderSerial(serial, await firmPlaceholders(db, firmId))) return { anchor: null, date: null, root: null };
    const anchor = await load(col, new ObjectId(firmId), serialKeyOf(serial), ctx?.session);
    if (!anchor) return { anchor: null, date: null, root: null };
    const root = await rootOf(col, anchor, ctx?.session);
    return { anchor, date: root.purchaseDate, root };
}

/** The serials from the chain root down to [serial], and the units later issued as its replacement. */
export async function getChain(firmId: string, serial: unknown, ctx?: AnchorCtx) {
    const { col } = await anchors(ctx);
    const fid = new ObjectId(firmId);
    const doc = await load(col, fid, serialKeyOf(serial), ctx?.session);
    if (!doc) return null;
    const path: SerialPurchaseAnchor[] = [doc];
    let cursor = doc;
    for (let hop = 0; cursor.replacedFromKey && hop < MAX_CHAIN_WALK; hop++) {
        const parent = await load(col, fid, cursor.replacedFromKey, ctx?.session);
        if (!parent) break;
        path.unshift(parent);
        cursor = parent;
    }
    const replacedBy = await col.find({ firmId: fid, replacedFromKey: doc.serialKey }, { projection: { serial: 1, serialKey: 1 }, session: ctx?.session }).toArray();
    return { path, replacedBy };
}

// ---------------------------------------------------------------------------------------------------------------------
// First registration and later visits
// ---------------------------------------------------------------------------------------------------------------------

function passthrough(mode: SerialAnchorMode, status: RegistrationResult["status"], typed: Date | null, key: string | null): RegistrationResult {
    return {
        status,
        anchorKey: key,
        anchorDate: null,
        typedDate: typed,
        jobDate: typed,
        purchaseDateSource: "typed",
        locked: false,
        differs: false,
        kind: null,
        mode,
    };
}

/**
 * Throws the 400 a registration would get (mode on, real serial, no date typed and none anchored) without writing.
 * Lets a flow with several items refuse the whole request before it saves any of them.
 */
export async function assertRegistrationPossible(firmId: string, serial: unknown, typedDate: unknown, ctx: AnchorCtx = {}): Promise<void> {
    const mode = await getAnchorMode(firmId, ctx);
    if (mode !== "on" || ctx.backfill) return;
    const { db, col } = await anchors(ctx);
    if (isPlaceholderSerial(serial, await firmPlaceholders(db, firmId))) return;
    if (parseTypedDate(typedDate, true)) return;
    const doc = await load(col, new ObjectId(firmId), serialKeyOf(serial));
    const known = doc && !brandCollides(doc, ctx) ? (await rootOf(col, doc)).purchaseDate : null;
    if (!known) throw required(String(serial));
}

/**
 * A job registers [serial] (RMA item, on-site ticket). Creates the anchor on the first registration, dates an undated one,
 * and tells the caller which date the job must use. Written before the job itself, so two simultaneous first
 * registrations cannot both win: the loser gets the winner's date.
 */
export async function resolveForRegistration(input: { firmId: string; serial: unknown; typedDate: unknown; job: JobRef; ctx?: AnchorCtx }): Promise<RegistrationResult> {
    const ctx = input.ctx ?? {};
    const mode = await getAnchorMode(input.firmId, ctx);
    const key = serialKeyOf(input.serial);
    if (mode === "off") return passthrough(mode, "off", toUtcDay(input.typedDate), null);

    const { col, db } = await anchors(ctx);
    const at = ctx.backfill && ctx.eventAt ? ctx.eventAt : new Date();
    if (isPlaceholderSerial(input.serial, await firmPlaceholders(db, input.firmId))) return passthrough(mode, "placeholder", parseTypedDate(input.typedDate, false, at), null);
    const strict = mode === "on" && !ctx.backfill;
    const typed = parseTypedDate(input.typedDate, strict, at);
    const invalid = mode === "shadow" && hasValue(input.typedDate) && !typed ? { typedInvalid: true, typedRaw: String(input.typedDate).slice(0, 40) } : {};

    const fid = new ObjectId(input.firmId);
    const now = new Date();
    const eventAt = ctx.eventAt ?? now;
    let doc = await load(col, fid, key, ctx.session);

    if (!doc) {
        if (strict && !typed) throw required(String(input.serial).trim());
        const created = await createRoot(col, fid, key, String(input.serial).trim(), typed, "first_registration", input.job, ctx, eventAt);
        if (created.inserted) {
            return {
                status: "created",
                anchorKey: key,
                anchorDate: typed,
                typedDate: typed,
                jobDate: typed,
                purchaseDateSource: "first_registration",
                locked: false,
                differs: !!invalid.typedInvalid,
                ...invalid,
                kind: "root",
                mode,
            };
        }
        doc = created.doc; // another registration won the race: read its date below
    }

    if (brandCollides(doc, ctx)) {
        if (strict && !typed) throw required(String(input.serial).trim());
        return { ...passthrough(mode, "collision", typed, key), kind: doc.kind, ...(invalid.typedInvalid ? { ...invalid, differs: true } : {}) };
    }

    let info = await rootOf(col, doc, ctx.session);
    if (!info.purchaseDate && typed && info.doc) {
        const dated = await dateUndatedRoot(col, info.doc, typed, doc.serial, input.job, ctx);
        if (dated) {
            return {
                status: "dated_later",
                anchorKey: key,
                anchorDate: typed,
                typedDate: typed,
                jobDate: typed,
                purchaseDateSource: "dated_later",
                locked: false,
                differs: false,
                kind: doc.kind,
                mode,
            };
        }
        info = await rootOf(col, (await load(col, fid, key, ctx.session)) ?? doc, ctx.session); // someone dated it first
    }

    if (!info.purchaseDate) {
        if (strict && !typed) throw required(String(input.serial).trim());
        return { ...passthrough(mode, "existing", typed, key), kind: doc.kind, ...(invalid.typedInvalid ? { ...invalid, differs: true } : {}) };
    }

    const differs = (!!typed && !sameDay(typed, info.purchaseDate)) || !!invalid.typedInvalid;
    if (differs && mode === "shadow") {
        console.warn(`[serial-anchor] shadow mismatch firm=${input.firmId} serial=${key} anchor=${dayString(info.purchaseDate)} typed=${invalid.typedInvalid ? "invalid" : dayString(typed)} job=${input.job.kind}:${input.job.code}`);
    }
    const enforce = mode === "on";
    return {
        status: "existing",
        anchorKey: key,
        anchorDate: info.purchaseDate,
        typedDate: typed,
        jobDate: enforce ? info.purchaseDate : typed,
        purchaseDateSource: enforce ? (doc.kind === "replacement" ? "inherited" : doc.firstRegistration?.id === input.job.id ? "first_registration" : "anchor") : "typed",
        locked: enforce,
        differs,
        ...invalid,
        kind: doc.kind,
        mode,
    };
}

async function createRoot(
    col: Collection<SerialPurchaseAnchor>,
    firmId: ObjectId,
    key: string,
    serial: string,
    date: Date | null,
    source: AnchorSource,
    job: JobRef,
    ctx: AnchorCtx,
    eventAt: Date,
    extra: { issueRef?: IssueRef | null; action?: AnchorAction } = {}
): Promise<{ inserted: boolean; doc: SerialPurchaseAnchor }> {
    const now = new Date();
    const state: AnchorState = {
        kind: "root",
        purchaseDate: date,
        source: ctx.backfill && source === "first_registration" ? "backfill" : source,
        rootKey: null,
        replacedFromKey: null,
        depth: 0,
        issuedAt: null,
        issueRef: extra.issueRef ?? null,
        currentOwner: ownerOf(ctx, eventAt, job.id),
        stateAt: eventAt,
        detachedRoot: null,
        grandfathered: null,
    };
    const doc: SerialPurchaseAnchor = {
        _id: new ObjectId(),
        firmId,
        serialKey: key,
        serial,
        ...(oid(ctx.companyId) ? { companyId: oid(ctx.companyId) } : {}),
        ...(ctx.companyName ? { companyName: ctx.companyName } : {}),
        ...(oid(ctx.productId) ? { productId: oid(ctx.productId) } : {}),
        ...(ctx.productName ? { productName: ctx.productName } : {}),
        ...state,
        firstRegistration: { kind: job.kind, id: job.id, code: job.code, at: eventAt, byUserId: oid(ctx.userId) } as AnchorFirstRegistration,
        effectivePurchaseDate: date,
        version: 1,
        history: [historyEntry(ctx, extra.action ?? (ctx.backfill ? "backfilled" : "created"), null, state, { ref: extra.issueRef?.ref ?? `${job.kind}:${job.id}` })],
        ...(ctx.backfill ? { backfillRunId: ctx.backfill.runId } : {}),
        createdAt: now,
        updatedAt: now,
    };
    try {
        const res = await col.updateOne({ firmId, serialKey: key }, { $setOnInsert: doc }, { upsert: true, session: ctx.session });
        if (res.upsertedCount === 1) return { inserted: true, doc };
    } catch (error: any) {
        if (error?.code !== 11000 || ctx.session) throw error; // inside a transaction a duplicate must abort and retry
    }
    const winner = await load(col, firmId, key, ctx.session);
    if (!winner) throw new Error("Could not create or read the serial anchor.");
    return { inserted: false, doc: winner };
}

/** An undated root takes the date typed now (rule: a later job dates it). Returns false when someone else dated it first. */
async function dateUndatedRoot(col: Collection<SerialPurchaseAnchor>, root: SerialPurchaseAnchor, date: Date, viaSerial: string, job: JobRef, ctx: AnchorCtx): Promise<boolean> {
    const before = snapshot(root);
    const after: AnchorState = { ...before, purchaseDate: date, source: "dated_later" };
    const res = await col.updateOne(
        { _id: root._id, kind: "root", purchaseDate: null },
        {
            $set: { purchaseDate: date, source: "dated_later", effectivePurchaseDate: date, updatedAt: new Date() },
            $inc: { version: 1 },
            $push: { history: historyEntry(ctx, "dated", before, after, { note: `dated via ${viaSerial}, ${job.kind} ${job.code}`, ref: `${job.kind}:${job.id}` }) },
        },
        { session: ctx.session }
    );
    if (res.modifiedCount !== 1) return false;
    await refreshMembers(col, root.firmId, root.serialKey, date, ctx.session);
    return true;
}

/**
 * Same-job typo fix (rule 4): the job that first registered the serial may change the date while it is the serial's
 * only job and nothing was replaced from it. The caller checks that the job is still open.
 */
export async function fixDateAtSource(input: { firmId: string; serial: unknown; newDate: Date; job: JobRef; ctx?: AnchorCtx }): Promise<{ fixed: boolean; anchorDate: Date | null }> {
    const ctx = input.ctx ?? {};
    const { col, db } = await anchors(ctx);
    const fid = new ObjectId(input.firmId);
    const doc = await load(col, fid, serialKeyOf(input.serial));
    if (!doc || doc.kind !== "root" || doc.grandfathered || doc.firstRegistration?.id !== input.job.id || doc.firstRegistration.kind !== input.job.kind) {
        return { fixed: false, anchorDate: doc ? (await rootOf(col, doc)).purchaseDate : null };
    }
    const members = await col.countDocuments({ firmId: fid, $or: [{ rootKey: doc.serialKey, serialKey: { $ne: doc.serialKey } }, { replacedFromKey: doc.serialKey }] }, { limit: 1 });
    if (members > 0 || (await hasOtherJobs(db, fid, doc.serial, { kind: input.job.kind, id: input.job.id }))) {
        return { fixed: false, anchorDate: doc.purchaseDate };
    }
    if (doc.purchaseDate && sameDay(doc.purchaseDate, input.newDate)) return { fixed: true, anchorDate: doc.purchaseDate };
    const before = snapshot(doc);
    const after: AnchorState = { ...before, purchaseDate: input.newDate };
    const res = await col.updateOne(
        { _id: doc._id, version: doc.version },
        {
            $set: { purchaseDate: input.newDate, effectivePurchaseDate: input.newDate, updatedAt: new Date() },
            $inc: { version: 1 },
            $push: { history: historyEntry(ctx, "edited_at_source", before, after, { ref: `${input.job.kind}:${input.job.id}` }) },
        }
    );
    return res.modifiedCount === 1 ? { fixed: true, anchorDate: input.newDate } : { fixed: false, anchorDate: doc.purchaseDate };
}

/**
 * An existing job item is saved again with [typedDate]. Decides the date it keeps: an anchored date wins (mode on) except
 * for the same-job fix; a closed item is never rewritten; an unchanged legacy item without a date is left alone.
 */
export async function resolveForEdit(input: {
    firmId: string;
    serial: unknown;
    typedDate: unknown;
    storedDate: Date | null;
    job: JobRef;
    /** The serial was already on this job before the edit (not new, not renamed). */
    existedBefore: boolean;
    /** The job (item) is closed. */
    closed: boolean;
    ctx?: AnchorCtx;
}): Promise<RegistrationResult> {
    const ctx = input.ctx ?? {};
    const mode = await getAnchorMode(input.firmId, ctx);
    if (mode === "off") return passthrough(mode, "off", toUtcDay(input.typedDate), null);
    const typed = parseTypedDate(input.typedDate, false);
    const { col, db } = await anchors(ctx);
    if (isPlaceholderSerial(input.serial, await firmPlaceholders(db, input.firmId))) return passthrough(mode, "placeholder", typed, null);

    if (mode === "on" && input.existedBefore) {
        if (input.closed) return { ...passthrough(mode, "existing", toUtcDay(input.storedDate), serialKeyOf(input.serial)), locked: true };
        const doc = await load(col, new ObjectId(input.firmId), serialKeyOf(input.serial));
        const info = doc ? await rootOf(col, doc) : null;
        if (!doc && !typed && !input.storedDate) return passthrough(mode, "existing", null, null); // legacy item, not a new registration
        if (doc && info?.purchaseDate && typed && !sameDay(typed, info.purchaseDate) && !brandCollides(doc, ctx)) {
            const fix = await fixDateAtSource({ firmId: input.firmId, serial: input.serial, newDate: typed, job: input.job, ctx });
            if (fix.fixed) {
                return { ...passthrough(mode, "existing", typed, doc.serialKey), anchorDate: typed, kind: "root", purchaseDateSource: "first_registration" };
            }
        }
    }
    return resolveForRegistration({ firmId: input.firmId, serial: input.serial, typedDate: input.typedDate, job: input.job, ctx });
}

/** Fields stored on a job item/ticket next to its purchase date, so reports can tell where the date came from. */
export function anchorJobFields(result: RegistrationResult): Record<string, unknown> {
    if (result.mode === "off" || result.status === "placeholder") return {};
    return {
        purchaseDateSource: result.purchaseDateSource,
        anchorKey: result.anchorKey,
        ...(result.differs && result.mode === "on" ? { typedPurchaseDate: result.typedDate } : {}),
        ...(result.differs && result.mode === "shadow"
            ? { anchorCheck: { anchorDate: result.anchorDate, typedDate: result.typedDate, ...(result.typedInvalid ? { invalidTyped: true, typedRaw: result.typedRaw } : {}) } }
            : {}),
    };
}

/**
 * Removes the anchor [job] created when the job no longer exists (saved nothing, deleted, serial renamed) and nothing else
 * uses it. Never throws: a leftover anchor is harmless and the backfill repairs it.
 */
export async function releaseAnchorIfOrphan(firmId: string, serial: unknown, job: JobRef, ctx: AnchorCtx = {}): Promise<boolean> {
    try {
        const mode = await getAnchorMode(firmId, ctx);
        if (mode === "off") return false;
        const { col, db } = await anchors(ctx);
        const fid = new ObjectId(firmId);
        const doc = await load(col, fid, serialKeyOf(serial));
        if (!doc || doc.kind !== "root" || doc.firstRegistration?.id !== job.id || doc.history.length !== 1) return false;
        if (await col.countDocuments({ firmId: fid, $or: [{ rootKey: doc.serialKey, serialKey: { $ne: doc.serialKey } }, { replacedFromKey: doc.serialKey }] }, { limit: 1 })) return false;
        if (await hasOtherJobs(db, fid, doc.serial, job)) return false;
        const res = await col.deleteOne({ _id: doc._id, version: 1 });
        return res.deletedCount === 1;
    } catch (error) {
        console.error("Could not release a serial anchor:", error);
        return false;
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// Replacements
// ---------------------------------------------------------------------------------------------------------------------

/**
 * [newSerial] is issued as the replacement of [oldSerial]. The new unit points at the root of the old unit's chain and
 * reads its date from it; the warranty never restarts. The latest event wins: a unit already anchored (its own, or as
 * a replacement for another customer) is moved, with its previous state kept in history. Loops are refused.
 * Idempotent per [ref.ref].
 */
export async function linkReplacement(input: {
    firmId: string;
    oldSerial: unknown;
    newSerial: unknown;
    ref: IssueRef;
    eventAt: Date;
    /** The old unit's job item, used to create its root when it has no anchor yet. */
    oldItem?: { purchaseDate?: Date | null; job: JobRef; companyId?: ObjectId | string | null; companyName?: string; productId?: ObjectId | string | null; productName?: string };
    ctx?: AnchorCtx;
}): Promise<LinkResult> {
    const ctx: AnchorCtx = { ...(input.ctx ?? {}), eventAt: input.eventAt };
    const mode = await getAnchorMode(input.firmId, ctx);
    if (mode === "off") return { linked: false, reason: "off" };
    const oldKey = serialKeyOf(input.oldSerial);
    const newKey = serialKeyOf(input.newSerial);
    const { db } = await getStore(ctx);
    const placeholders = await firmPlaceholders(db, input.firmId);
    if (isPlaceholderSerial(oldKey, placeholders) || isPlaceholderSerial(newKey, placeholders)) return { linked: false, reason: "placeholder" };
    if (oldKey === newKey) return { linked: false, reason: "same_serial" };

    const { col } = await anchors(ctx);
    const fid = new ObjectId(input.firmId);

    return inTransaction(ctx, async (session) => {
        const tx: AnchorCtx = { ...ctx, session };
        let oldDoc = await load(col, fid, oldKey, session);
        if (!oldDoc) {
            const item = input.oldItem;
            const created = await createRoot(
                col,
                fid,
                oldKey,
                String(input.oldSerial).trim(),
                parseTypedDate(item?.purchaseDate ?? null, false, input.eventAt), // an unusable date leaves the old unit undated
                "first_registration",
                item?.job ?? { kind: input.ref.kind === "onsite_doa" ? "on_site" : "rma", id: input.ref.id, code: input.ref.code },
                { ...tx, companyId: item?.companyId, companyName: item?.companyName, productId: item?.productId, productName: item?.productName },
                // the old unit was registered before the replacement happened
                new Date(input.eventAt.getTime() - 1)
            );
            oldDoc = created.doc;
        }
        const oldRoot = await rootOf(col, oldDoc, session);

        // A loop: the new unit is the old one's root or one of its ancestors.
        if (newKey === oldRoot.serialKey) return { linked: false, reason: "cycle" as const };
        let ancestor = oldDoc.replacedFromKey;
        for (let hop = 0; ancestor && hop < MAX_CHAIN_WALK; hop++) {
            if (ancestor === newKey) return { linked: false, reason: "cycle" as const };
            ancestor = (await load(col, fid, ancestor, session))?.replacedFromKey ?? null;
        }

        const owner = ownerOf(tx, input.eventAt, input.ref.ref);
        const after: AnchorState = {
            kind: "replacement",
            purchaseDate: null,
            source: "inherited",
            rootKey: oldRoot.serialKey,
            replacedFromKey: oldKey,
            depth: (oldDoc.kind === "root" ? 0 : oldDoc.depth ?? 0) + 1,
            issuedAt: input.eventAt,
            issueRef: input.ref,
            currentOwner: owner,
            stateAt: input.eventAt,
            detachedRoot: null,
            grandfathered: null,
        };
        const newDoc = await load(col, fid, newKey, session);

        if (!newDoc) {
            const now = new Date();
            const job: JobRef = { kind: input.ref.kind === "onsite_doa" ? "on_site" : "rma", id: input.ref.id, code: input.ref.code };
            const doc: SerialPurchaseAnchor = {
                _id: new ObjectId(),
                firmId: fid,
                serialKey: newKey,
                serial: String(input.newSerial).trim(),
                ...(oid(oldDoc.companyId) ? { companyId: oldDoc.companyId } : {}),
                ...(oldDoc.companyName ? { companyName: oldDoc.companyName } : {}),
                ...(oldDoc.productId ? { productId: oldDoc.productId } : {}),
                ...(oldDoc.productName ? { productName: oldDoc.productName } : {}),
                ...after,
                firstRegistration: { kind: job.kind, id: job.id, code: job.code, at: input.eventAt, byUserId: oid(ctx.userId) },
                effectivePurchaseDate: oldRoot.purchaseDate,
                version: 1,
                history: [historyEntry(tx, ctx.backfill ? "backfilled" : "linked", null, after, { ref: input.ref.ref })],
                ...(ctx.backfill ? { backfillRunId: ctx.backfill.runId } : {}),
                createdAt: now,
                updatedAt: now,
            };
            await col.insertOne(doc, { session });
            return { linked: true, reissued: false, rootKey: oldRoot.serialKey, rootSerial: oldRoot.serial, effectiveDate: oldRoot.purchaseDate };
        }

        if (appliedByRef(newDoc.history, input.ref.ref, ["linked", "reissued", "backfilled"])) return { linked: false, reason: "already_linked" as const };

        if (input.eventAt.getTime() < new Date(newDoc.stateAt).getTime()) {
            if (newDoc.history.some((h) => h.ref === input.ref.ref && h.outOfOrder)) return { linked: false, reason: "out_of_order" as const };
            await col.updateOne(
                { _id: newDoc._id },
                { $push: { history: historyEntry(tx, "linked", null, null, { ref: input.ref.ref, outOfOrder: true, note: `older event for ${oldKey}, current state kept` }) }, $set: { updatedAt: new Date() } },
                { session }
            );
            return { linked: false, reason: "out_of_order" as const };
        }

        const before = snapshot(newDoc);
        if (newDoc.kind === "root") await detachMembers(col, newDoc, session);
        await col.updateOne(
            { _id: newDoc._id },
            {
                $set: { ...after, effectivePurchaseDate: oldRoot.purchaseDate, updatedAt: new Date() },
                $inc: { version: 1 },
                $push: { history: historyEntry(tx, "reissued", before, after, { ref: input.ref.ref, note: before.kind === "root" ? undefined : `was ${before.rootKey ?? ""}`.trim() }) },
            },
            { session }
        );
        return { linked: true, reissued: true, rootKey: oldRoot.serialKey, rootSerial: oldRoot.serial, effectiveDate: oldRoot.purchaseDate };
    });
}

/** Units that still point at [root] keep its old date when it stops being a root (it is re-issued or sold anew). */
async function detachMembers(col: Collection<SerialPurchaseAnchor>, root: SerialPurchaseAnchor, session?: ClientSession) {
    await col.updateMany(
        MEMBERS(root.firmId, root.serialKey),
        { $set: { detachedRoot: { serialKey: root.serialKey, serial: root.serial, purchaseDate: root.purchaseDate ?? null, source: root.source }, updatedAt: new Date() } },
        { session }
    );
}

async function reattachMembers(col: Collection<SerialPurchaseAnchor>, root: SerialPurchaseAnchor, session?: ClientSession) {
    await col.updateMany({ firmId: root.firmId, "detachedRoot.serialKey": root.serialKey }, { $set: { detachedRoot: null, updatedAt: new Date() } }, { session });
}

/**
 * Reverts the event [refStr] (a replacement link, a re-issue or a new sale) when it is still the serial's current state:
 * the state saved just before it comes back, including the previous owner's chain. An event already superseded by a later
 * one only gets a history note.
 */
export async function unlink(input: { firmId: string; serial: unknown; ref: string; reason?: string; ctx?: AnchorCtx }): Promise<{ unlinked: boolean; reason?: "off" | "not_found" | "superseded" | "has_dependents" | "not_linked" }> {
    const ctx = input.ctx ?? {};
    const mode = await getAnchorMode(input.firmId, ctx);
    if (mode === "off") return { unlinked: false, reason: "off" };
    const { col } = await anchors(ctx);
    const fid = new ObjectId(input.firmId);
    const key = serialKeyOf(input.serial);

    return inTransaction(ctx, async (session) => {
        const doc = await load(col, fid, key, session);
        if (!doc) return { unlinked: false, reason: "not_found" as const };
        const entry = [...doc.history].reverse().find((h) => h.ref === input.ref && h.after?.issueRef?.ref === input.ref && !h.outOfOrder && ["linked", "reissued", "new_sale", "created", "backfilled"].includes(h.action));
        if (!entry) return { unlinked: false, reason: "not_linked" as const };
        const note = input.reason ? { reason: input.reason } : {};

        if (doc.issueRef?.ref !== input.ref) {
            await col.updateOne({ _id: doc._id }, { $push: { history: historyEntry(ctx, "unlinked", null, null, { ref: input.ref, note: "already superseded by a later event", ...note }) } }, { session });
            return { unlinked: false, reason: "superseded" as const };
        }

        const before = entry.before;
        if (!before) {
            const dependents = await col.countDocuments({ firmId: fid, $or: [{ rootKey: key, serialKey: { $ne: key } }, { replacedFromKey: key }] }, { limit: 1, session });
            if (dependents > 0) {
                await col.updateOne({ _id: doc._id }, { $push: { history: historyEntry(ctx, "unlinked", null, null, { ref: input.ref, note: "not undone: other units depend on it", ...note }) } }, { session });
                return { unlinked: false, reason: "has_dependents" as const };
            }
            await col.deleteOne({ _id: doc._id }, { session });
            return { unlinked: true };
        }

        const restored: AnchorState = { ...before, detachedRoot: before.detachedRoot ?? null, grandfathered: before.grandfathered ?? null };
        let effective: Date | null;
        if (restored.kind === "root") {
            effective = restored.purchaseDate ?? null;
            await reattachMembers(col, doc, session);
        } else if (restored.detachedRoot) {
            effective = restored.detachedRoot.purchaseDate ?? null;
        } else {
            const root = restored.rootKey ? await load(col, fid, restored.rootKey, session) : null;
            effective = root ? (await rootOf(col, root, session)).purchaseDate : doc.effectivePurchaseDate ?? null;
        }
        const current = snapshot(doc);
        await col.updateOne(
            { _id: doc._id },
            {
                $set: { ...restored, effectivePurchaseDate: effective, updatedAt: new Date() },
                $inc: { version: 1 },
                $push: { history: historyEntry(ctx, "unlinked", current, restored, { ref: input.ref, ...note }) },
            },
            { session }
        );
        return { unlinked: true };
    });
}

/**
 * A stock unit is sold to a new customer (direct bill): a new episode. The previous state goes to history and the serial
 * becomes a root dated by the bill. Idempotent per [ref.ref]; an older event than the current state only goes to history.
 */
export async function markNewSale(input: { firmId: string; serial: unknown; billDate: Date; ref: IssueRef; eventAt?: Date; ctx?: AnchorCtx }): Promise<{ applied: boolean; reason?: "off" | "placeholder" | "already_applied" | "out_of_order" }> {
    const ctx: AnchorCtx = { ...(input.ctx ?? {}), eventAt: input.eventAt ?? input.ctx?.eventAt ?? new Date() };
    const mode = await getAnchorMode(input.firmId, ctx);
    if (mode === "off") return { applied: false, reason: "off" };
    const key = serialKeyOf(input.serial);
    const { db } = await getStore(ctx);
    if (isPlaceholderSerial(key, await firmPlaceholders(db, input.firmId))) return { applied: false, reason: "placeholder" };
    const { col } = await anchors(ctx);
    const fid = new ObjectId(input.firmId);
    const eventAt = ctx.eventAt!;
    const date = toUtcDay(input.billDate);
    const job: JobRef = { kind: "direct_bill", id: input.ref.id, code: input.ref.code };

    return inTransaction(ctx, async (session) => {
        const tx: AnchorCtx = { ...ctx, session };
        const doc = await load(col, fid, key, session);
        if (!doc) {
            await createRoot(col, fid, key, String(input.serial).trim(), date, "direct_sale", job, tx, eventAt, { issueRef: input.ref, action: ctx.backfill ? "backfilled" : "new_sale" });
            return { applied: true };
        }
        if (appliedByRef(doc.history, input.ref.ref, ["new_sale", "backfilled"])) return { applied: false, reason: "already_applied" as const };
        if (eventAt.getTime() < new Date(doc.stateAt).getTime()) {
            if (doc.history.some((h) => h.ref === input.ref.ref && h.outOfOrder)) return { applied: false, reason: "out_of_order" as const };
            await col.updateOne({ _id: doc._id }, { $push: { history: historyEntry(tx, "new_sale", null, null, { ref: input.ref.ref, outOfOrder: true, note: "older sale, current state kept" }) } }, { session });
            return { applied: false, reason: "out_of_order" as const };
        }
        const before = snapshot(doc);
        if (doc.kind === "root") await detachMembers(col, doc, session);
        const after: AnchorState = {
            kind: "root",
            purchaseDate: date,
            source: "direct_sale",
            rootKey: null,
            replacedFromKey: null,
            depth: 0,
            issuedAt: null,
            issueRef: input.ref,
            currentOwner: ownerOf(tx, eventAt, input.ref.ref),
            stateAt: eventAt,
            detachedRoot: null,
            grandfathered: null,
        };
        await col.updateOne(
            { _id: doc._id },
            { $set: { ...after, effectivePurchaseDate: date, updatedAt: new Date() }, $inc: { version: 1 }, $push: { history: historyEntry(tx, "new_sale", before, after, { ref: input.ref.ref }) } },
            { session }
        );
        return { applied: true };
    });
}

/** The bill date of a direct sale was edited: the serial's date follows while that sale is still its current state. */
export async function updateNewSaleDate(input: { firmId: string; serial: unknown; ref: string; billDate: Date; ctx?: AnchorCtx }): Promise<boolean> {
    const ctx = input.ctx ?? {};
    if ((await getAnchorMode(input.firmId, ctx)) === "off") return false;
    const { col } = await anchors(ctx);
    const fid = new ObjectId(input.firmId);
    const doc = await load(col, fid, serialKeyOf(input.serial));
    const date = toUtcDay(input.billDate);
    if (!doc || doc.kind !== "root" || doc.issueRef?.ref !== input.ref || !date || sameDay(doc.purchaseDate, date)) return false;
    const before = snapshot(doc);
    const res = await col.updateOne(
        { _id: doc._id, version: doc.version },
        {
            $set: { purchaseDate: date, effectivePurchaseDate: date, updatedAt: new Date() },
            $inc: { version: 1 },
            $push: { history: historyEntry(ctx, "edited_at_source", before, { ...before, purchaseDate: date }, { ref: input.ref }) },
        }
    );
    if (res.modifiedCount === 1) await refreshMembers(col, fid, doc.serialKey, date);
    return res.modifiedCount === 1;
}

// ---------------------------------------------------------------------------------------------------------------------
// Admin correction
// ---------------------------------------------------------------------------------------------------------------------

const CLOSED_ITEM_STATUSES = ["closed", "rejected_for_service", "same_day_replacement"];

/** A correction rewrites open jobs, so it is only allowed when the anchor is enforced (mode on). */
function assertModeOn(mode: SerialAnchorMode) {
    if (mode === "off") throw new HttpError("Purchase-date anchoring is not switched on for this firm.", 409, { code: "ANCHOR_MODE_OFF" });
    if (mode !== "on") throw new HttpError("Purchase dates can only be corrected once locking is switched on for this firm (it is in trial mode).", 409, { code: "ANCHOR_MODE_NOT_ON" });
}

/**
 * A firm admin corrects the date of a chain root with a reason. Every unit of the chain follows (they read the root); open
 * jobs on those serials get the new date and a log line; closed jobs keep their snapshot.
 */
export async function correct(input: {
    firmId: string;
    serial: unknown;
    purchaseDate: unknown;
    reason: unknown;
    actor: { id: string; name?: string };
    expectedVersion?: number | null;
    ctx?: AnchorCtx;
}): Promise<{ serial: string; previousDate: Date | null; newDate: Date; version: number; affectedSerials: string[] }> {
    const ctx: AnchorCtx = { ...(input.ctx ?? {}), userId: input.actor.id };
    const mode = await getAnchorMode(input.firmId, ctx);
    assertModeOn(mode);

    const reason = typeof input.reason === "string" ? input.reason.trim() : "";
    if (reason.length < 10 || reason.length > 300) {
        throw new HttpError("Give a reason of 10 to 300 characters.", 422, { code: "REASON_REQUIRED" });
    }
    const date = toUtcDay(input.purchaseDate);
    if (!date || date.getTime() < MIN_ANCHOR_DATE.getTime() || date.getTime() > istDay(new Date()).getTime()) {
        throw new HttpError("The purchase date must be a real date between 1 Jan 2000 and today.", 422, { code: "DATE_INVALID" });
    }

    const { col, db } = await anchors(ctx);
    const fid = new ObjectId(input.firmId);
    const key = serialKeyOf(input.serial);
    if (isPlaceholderSerial(key, await firmPlaceholders(db, input.firmId))) {
        throw new HttpError("This serial number is a placeholder and has no purchase date to correct.", 422, { code: "PLACEHOLDER_SERIAL" });
    }
    const doc = await load(col, fid, key);
    if (!doc) throw new HttpError("This serial number has no recorded purchase date.", 404, { code: "ANCHOR_NOT_FOUND" });
    if (doc.kind === "replacement") {
        const root = await rootOf(col, doc);
        if (!root.doc) throw new HttpError("The date of this unit comes from a unit that was re-issued; it cannot be corrected from here.", 422, { code: "CHAIN_ROOT_RE_ISSUED", rootSerial: root.serial });
        throw new HttpError(`This unit inherits its date. Correct it on the original serial ${root.serial}.`, 422, { code: "CORRECT_ROOT_SERIAL", rootSerial: root.serial });
    }
    if (input.expectedVersion !== undefined && input.expectedVersion !== null && Number(input.expectedVersion) !== doc.version) {
        throw new HttpError("This purchase date was changed by someone else. Reload and try again.", 409, { code: "VERSION_CONFLICT", version: doc.version });
    }

    const byName = input.actor.name ?? (await db.collection("users").findOne({ _id: new ObjectId(input.actor.id) }, { projection: { name: 1 } }))?.name;

    return inTransaction(ctx, async (session) => {
        const fresh = await load(col, fid, key, session);
        if (!fresh || fresh.kind !== "root" || fresh.version !== doc.version) {
            throw new HttpError("This purchase date was changed by someone else. Reload and try again.", 409, { code: "VERSION_CONFLICT", version: fresh?.version ?? null });
        }
        const before = snapshot(fresh);
        const after: AnchorState = { ...before, purchaseDate: date, source: "staff_correction", grandfathered: null };
        const entry = historyEntry(ctx, "corrected", before, after, { reason, byName });
        await col.updateOne(
            { _id: fresh._id },
            { $set: { purchaseDate: date, source: "staff_correction", grandfathered: null, effectivePurchaseDate: date, updatedAt: new Date() }, $inc: { version: 1 }, $push: { history: entry } },
            { session }
        );
        const members = await col.find(MEMBERS(fid, key), { projection: { serial: 1 }, session }).toArray();
        await col.updateMany(
            MEMBERS(fid, key),
            {
                $set: { effectivePurchaseDate: date, updatedAt: new Date() },
                $inc: { version: 1 },
                $push: { history: { ...entry, before: null, after: null, note: `root ${fresh.serial} corrected` } },
            },
            { session }
        );
        const serials = [fresh.serial, ...members.map((m) => m.serial)];
        await applyToOpenJobs(db, fid, serials, date, reason, input.actor.id, session, fresh.companyId ?? null);
        return { serial: fresh.serial, previousDate: before.purchaseDate, newDate: date, version: fresh.version + 1, affectedSerials: serials };
    });
}

/**
 * Open RMA items and on-site tickets on the chain's serials take the corrected date and get a log line. Only the root's
 * brand is touched (an item of another brand with the same serial is a different unit), closed items keep their snapshot,
 * and the warranty decision is not recomputed: the log line tells staff to recheck it.
 */
async function applyToOpenJobs(db: Db, firmId: ObjectId, serials: string[], date: Date, reason: string, userId: string, session: ClientSession, companyId?: ObjectId | null) {
    const keys = [...new Set(serials.map(serialKeyOf))];
    const now = new Date();
    const note = `Purchase date corrected to ${dayString(date)} by a firm admin: ${reason}. Check whether this job is still in warranty.`;
    const byUser = new ObjectId(userId);
    const rmas = await db
        .collection("serviceRequests")
        .find({ firmId, status: { $ne: "closed" }, $or: [{ "servicedProducts.items.anchorKey": { $in: keys } }, { "servicedProducts.items.serialNumber": { $in: keys } }] }, { projection: { _id: 1 }, session, collation: CI })
        .toArray();
    const productFilter = companyId ? { "p.companyId": companyId } : { "p.items": { $exists: true } };
    for (const rma of rmas) {
        await db.collection("serviceRequests").updateOne(
            { _id: rma._id },
            {
                $set: { "servicedProducts.$[p].items.$[i].purchaseDate": date, updatedAt: now },
                $push: { statusUpdates: { _id: new ObjectId(), status: "informationUpdated", updatedAt: now, updatedByUserId: byUser, details: { note, changes: note } } },
            } as any,
            {
                session,
                collation: CI,
                arrayFilters: [productFilter, { $or: [{ "i.anchorKey": { $in: keys } }, { "i.serialNumber": { $in: keys } }], "i.status": { $nin: CLOSED_ITEM_STATUSES } }],
            }
        );
    }
    // Each ticket's log line carries the ticket's own status (an aggregation-pipeline update).
    await db.collection("onSiteRequests").updateMany(
        { firmId, status: { $nin: ["closed", "cancelled"] }, $or: [{ "billingDetails.anchorKey": { $in: keys } }, { "productDetails.serialNumber": { $in: keys } }] },
        [
            {
                $set: {
                    "billingDetails.billingDate": { $literal: date },
                    updatedAt: { $literal: now },
                    logs: {
                        $concatArrays: [
                            { $ifNull: ["$logs", []] },
                            [{ status: "$status", updatedAt: { $literal: now }, updatedByUserId: { $literal: byUser }, notes: { $literal: note }, metadata: { serialAnchorCorrection: true } }],
                        ],
                    },
                },
            },
        ],
        { session, collation: CI }
    );
}

// ---------------------------------------------------------------------------------------------------------------------
// Grandfathering (D18, migration only) and the admin review
// ---------------------------------------------------------------------------------------------------------------------

export type GrandfatherData = Omit<Grandfathered, "at" | "reviewedAt" | "reviewedBy" | "reviewNote">;

/**
 * The backfill found that the first-registration date would cut 3 or more months of cover: the root keeps [data.keptDate]
 * (the date that gave the most cover) and carries the flag. The whole chain follows through effectivePurchaseDate. Roots only:
 * a replacement, a direct sale, a staff correction and an already grandfathered root are left alone.
 */
export async function applyGrandfathering(
    firmId: string,
    serial: unknown,
    data: GrandfatherData,
    ctx: AnchorCtx = {}
): Promise<{ applied: boolean; reason?: "not_found" | "not_root" | "source" | "already" | "placeholder" }> {
    const { col, db } = await anchors(ctx);
    const fid = new ObjectId(firmId);
    const key = serialKeyOf(serial);
    if (isPlaceholderSerial(key, await firmPlaceholders(db, firmId))) return { applied: false, reason: "placeholder" };
    return inTransaction(ctx, async (session) => {
        const doc = await load(col, fid, key, session);
        if (!doc) return { applied: false, reason: "not_found" as const };
        if (doc.kind !== "root") return { applied: false, reason: "not_root" as const };
        if (doc.source === "direct_sale" || doc.source === "staff_correction") return { applied: false, reason: "source" as const };
        if (doc.grandfathered) return { applied: false, reason: "already" as const };
        const flag: Grandfathered = { ...data, at: new Date() };
        const before = snapshot(doc);
        const after: AnchorState = { ...before, purchaseDate: data.keptDate, grandfathered: flag };
        await col.updateOne(
            { _id: doc._id, version: doc.version },
            {
                $set: { purchaseDate: data.keptDate, grandfathered: flag, effectivePurchaseDate: data.keptDate, updatedAt: new Date() },
                $inc: { version: 1 },
                $push: { history: historyEntry(ctx, "grandfathered", before, after, { note: `${data.monthsLost} months of cover kept (run ${data.runId})` }) },
            },
            { session }
        );
        await refreshMembers(col, fid, doc.serialKey, data.keptDate, session);
        return { applied: true };
    });
}

/** "Keep longer cover": the admin confirms a grandfathered root. The date does not change. */
export async function reviewGrandfathered(input: {
    firmId: string;
    serial: unknown;
    note?: unknown;
    expectedVersion?: number | null;
    actor: { id: string; name?: string };
    ctx?: AnchorCtx;
}): Promise<{ serial: string; version: number }> {
    const ctx: AnchorCtx = { ...(input.ctx ?? {}), userId: input.actor.id };
    const mode = await getAnchorMode(input.firmId, ctx);
    if (mode === "off") throw new HttpError("Purchase-date anchoring is not switched on for this firm.", 409, { code: "ANCHOR_MODE_OFF" });
    const note = typeof input.note === "string" ? input.note.trim().slice(0, 300) : "";
    const { col } = await anchors(ctx);
    const fid = new ObjectId(input.firmId);
    const doc = await load(col, fid, serialKeyOf(input.serial));
    if (!doc) throw new HttpError("This serial number has no recorded purchase date.", 404, { code: "ANCHOR_NOT_FOUND" });
    if (!doc.grandfathered) throw new HttpError("This serial number does not carry a kept-cover date.", 422, { code: "NOT_GRANDFATHERED" });
    if (input.expectedVersion !== undefined && input.expectedVersion !== null && Number(input.expectedVersion) !== doc.version) {
        throw new HttpError("This purchase date was changed by someone else. Reload and try again.", 409, { code: "VERSION_CONFLICT", version: doc.version });
    }
    const before = snapshot(doc);
    const reviewed: Grandfathered = { ...doc.grandfathered, reviewedAt: new Date(), reviewedBy: new ObjectId(input.actor.id), ...(note ? { reviewNote: note } : {}) };
    const res = await col.updateOne(
        { _id: doc._id, version: doc.version },
        {
            $set: { grandfathered: reviewed, updatedAt: new Date() },
            $inc: { version: 1 },
            $push: { history: historyEntry(ctx, "grandfather_reviewed", before, { ...before, grandfathered: reviewed }, { byName: input.actor.name, ...(note ? { note } : {}) }) },
        }
    );
    if (res.modifiedCount !== 1) throw new HttpError("This purchase date was changed by someone else. Reload and try again.", 409, { code: "VERSION_CONFLICT", version: doc.version });
    return { serial: doc.serial, version: doc.version + 1 };
}

export interface GrandfatheredRow {
    serial: string;
    firstRegistrationDate: string | null;
    keptDate: string | null;
    monthsLost: number;
    firstJobCode: string;
    keptJobCode: string;
    reviewed: boolean;
    version: number;
}

/** The firm's grandfathered serials for the exceptions page, unreviewed first. */
export async function listGrandfathered(firmId: string, opts: { limit?: number; ctx?: AnchorCtx } = {}): Promise<GrandfatheredRow[]> {
    const { col } = await anchors(opts.ctx);
    const docs = await col
        .find({ firmId: new ObjectId(firmId), grandfathered: { $type: "object" } })
        .sort({ "grandfathered.at": 1, serialKey: 1 })
        .limit(Math.min(Math.max(opts.limit ?? 500, 1), 1000))
        .toArray();
    const rows = docs.map((d) => ({ serial: d.serial, ...grandfatheredBlock(d.grandfathered!), version: d.version }));
    return [...rows.filter((r) => !r.reviewed), ...rows.filter((r) => r.reviewed)];
}

function grandfatheredBlock(g: Grandfathered) {
    return {
        firstRegistrationDate: dayString(g.firstRegistrationDate),
        keptDate: dayString(g.keptDate),
        monthsLost: g.monthsLost,
        firstJobCode: g.firstRegistrationJob?.code ?? "",
        keptJobCode: g.keptFromJob?.code ?? "",
        reviewed: !!g.reviewedAt,
    };
}

// ---------------------------------------------------------------------------------------------------------------------
// The view the web and Flutter apps read
// ---------------------------------------------------------------------------------------------------------------------

export type AnchorViewState = "none" | "anchored" | "undated" | "placeholder" | "collision";

export interface AnchorView {
    serial: string;
    mode: SerialAnchorMode;
    state: AnchorViewState;
    kind: "root" | "replacement" | null;
    /** "YYYY-MM-DD" or null. */
    purchaseDate: string | null;
    locked: boolean;
    lockedReason: "anchored" | "inherited" | "grandfathered" | null;
    /** One line for staff: where the date came from. */
    label: string;
    origin: "first_registration" | "dated_later" | "staff_correction" | "backfill" | "direct_sale" | "inherited" | "none";
    root: { serial: string; firstRegisteredOn: string | null; firstJob: { kind: AnchorJobKind; code: string } | null; source: AnchorSource } | null;
    chain: string[];
    replacedBy: string[];
    canEditOnThisJob: boolean;
    canCorrect: boolean;
    /** The serial to correct on (the chain root) when this one inherits. */
    correctOn: string | null;
    version: number | null;
    /** For a collision: the brand the serial was first registered under. */
    registeredFor?: string;
    /** Present when the chain root keeps a longer-cover date from before the switch (D18). */
    grandfathered?: ReturnType<typeof grandfatheredBlock>;
}

/** A purchase date is a calendar day, shown as it is. */
const fmtDay = (d: Date | null | undefined) => (d ? toUtcDay(d)!.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" }) : "");
/** A moment (registration, correction) is shown on its India calendar day. */
const fmtAt = (d: Date | null | undefined) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "");
const istDayString = (d: Date | null | undefined) => (d ? dayString(istDay(new Date(d))) : null);

function emptyView(serial: string, mode: SerialAnchorMode, state: AnchorViewState, label = ""): AnchorView {
    return { serial, mode, state, kind: null, purchaseDate: null, locked: false, lockedReason: null, label, origin: "none", root: null, chain: [], replacedBy: [], canEditOnThisJob: false, canCorrect: false, correctOn: null, version: null };
}

/** Whether the job's own record of this serial is already closed (a closed job is never rewritten). */
async function jobIsClosed(db: Db, firmId: ObjectId, job: { kind: AnchorJobKind; id: string }, serial: string): Promise<boolean> {
    if (!ObjectId.isValid(job.id)) return false;
    const _id = new ObjectId(job.id);
    if (job.kind === "on_site") {
        const t = await db.collection("onSiteRequests").findOne({ _id, firmId }, { projection: { status: 1 } });
        return !!t && ["closed", "cancelled"].includes(String(t.status));
    }
    if (job.kind === "rma") {
        const r = await db.collection("serviceRequests").findOne({ _id, firmId }, { projection: { status: 1, servicedProducts: 1 } });
        if (!r) return false;
        const key = serialKeyOf(serial);
        const item = (r.servicedProducts ?? []).flatMap((p: any) => p.items ?? []).find((i: any) => serialKeyOf(i.serialNumber) === key);
        return r.status === "closed" || (!!item && CLOSED_ITEM_STATUSES.includes(item.status));
    }
    return false;
}

/**
 * What the intake screens show for a serial: the effective date, whether it is locked, the origin line and the chain.
 * In mode off nothing is revealed; in shadow nothing is locked.
 */
export async function getAnchorView(
    firmId: string,
    serial: unknown,
    opts: { role?: string; job?: { kind: AnchorJobKind; id: string }; companyId?: string | null; ctx?: AnchorCtx } = {}
): Promise<AnchorView> {
    const ctx = opts.ctx ?? {};
    const text = String(serial ?? "").trim();
    const mode = await getAnchorMode(firmId, ctx);
    if (mode === "off") return emptyView(text, mode, "none");
    const { col, db } = await anchors(ctx);
    if (isPlaceholderSerial(text, await firmPlaceholders(db, firmId))) {
        return emptyView(text, mode, "placeholder", "No serial: the purchase date is not remembered.");
    }
    const fid = new ObjectId(firmId);
    const doc = await load(col, fid, serialKeyOf(text));
    if (!doc) return emptyView(text, mode, "none");
    if (brandCollides(doc, { companyId: opts.companyId })) {
        return { ...emptyView(text, mode, "collision", `Serial ${text} is already registered for ${doc.companyName ?? "another brand"}.`), registeredFor: doc.companyName };
    }

    const info = await rootOf(col, doc);
    const chain = await getChain(firmId, text, ctx);
    const path = chain?.path.map((p) => p.serial) ?? [doc.serial];
    const date = info.purchaseDate;
    const historyCorrection = [...doc.history, ...(info.doc?.history ?? [])].reverse().find((h) => h.action === "corrected" && h.reason);
    const kept = info.doc?.grandfathered ?? null;

    let origin: AnchorView["origin"];
    let label: string;
    if (!date) {
        origin = "none";
        label = "The purchase date is required: it is not on record yet.";
    } else if (doc.kind === "replacement") {
        origin = "inherited";
        const via = doc.replacedFromKey && doc.replacedFromKey !== info.serialKey ? ` via ${chain?.path[chain.path.length - 2]?.serial ?? doc.replacedFromKey}` : "";
        label = `Inherited from serial ${info.serial}${via}`;
    } else if (kept) {
        origin = "backfill";
        label = `Cover kept from before the switch (job ${kept.keptFromJob?.code ?? ""}); first registered ${fmtDay(kept.firstRegistrationDate)}`;
    } else if (info.source === "staff_correction") {
        origin = "staff_correction";
        const c = historyCorrection;
        label = `Corrected${c?.byName ? ` by ${c.byName}` : ""} on ${fmtAt(c?.at)}${c?.reason ? `: ${c.reason}` : ""}`;
    } else if (info.source === "direct_sale") {
        origin = "direct_sale";
        label = `Sold on ${fmtDay(date)}${doc.issueRef?.code ? ` (bill ${doc.issueRef.code})` : ""}`;
    } else if (info.source === "dated_later") {
        origin = "dated_later";
        label = `Dated on ${fmtAt(doc.updatedAt)} (first registered ${fmtAt(doc.firstRegistration?.at)})`;
    } else {
        origin = info.source === "backfill" ? "backfill" : "first_registration";
        label = `First registered on ${fmtAt(doc.firstRegistration?.at)}${doc.firstRegistration?.code ? ` (job ${doc.firstRegistration.code})` : ""}`;
    }

    const rootDoc = info.doc;
    const locked = mode === "on" && !!date;
    let canEditOnThisJob = false;
    if (mode === "on" && opts.job && doc.kind === "root" && !doc.grandfathered && doc.firstRegistration?.id === opts.job.id && doc.firstRegistration.kind === opts.job.kind) {
        const dependents = await col.countDocuments({ firmId: fid, $or: [{ rootKey: doc.serialKey, serialKey: { $ne: doc.serialKey } }, { replacedFromKey: doc.serialKey }] }, { limit: 1 });
        canEditOnThisJob = dependents === 0 && !(await hasOtherJobs(db, fid, doc.serial, opts.job)) && !(await jobIsClosed(db, fid, opts.job, doc.serial));
    }
    const isAdmin = isFirmAdminRole(opts.role);
    const lockedReason: AnchorView["lockedReason"] = !locked || canEditOnThisJob ? null : doc.kind === "replacement" ? "inherited" : doc.grandfathered ? "grandfathered" : "anchored";
    return {
        serial: doc.serial,
        mode,
        state: date ? "anchored" : "undated",
        kind: doc.kind,
        purchaseDate: dayString(date),
        locked: locked && !canEditOnThisJob,
        lockedReason,
        label,
        origin,
        root: {
            serial: info.serial,
            firstRegisteredOn: istDayString(rootDoc?.firstRegistration?.at ?? doc.firstRegistration?.at ?? null),
            firstJob: rootDoc?.firstRegistration ? { kind: rootDoc.firstRegistration.kind, code: rootDoc.firstRegistration.code } : null,
            source: info.source,
        },
        chain: path,
        replacedBy: (chain?.replacedBy ?? []).map((r) => r.serial),
        canEditOnThisJob,
        canCorrect: isAdmin && mode === "on" && doc.kind === "root",
        correctOn: doc.kind === "replacement" ? info.serial : doc.serial,
        version: doc.version,
        ...(kept ? { grandfathered: grandfatheredBlock(kept) } : {}),
    };
}
