// lib/services/entitlementAudit.service.ts
// Append-only audit of entitlement changes (docs/ARCHITECTURE.md P2.7, US-011).
// The only write in this file is `insertMany`. There is deliberately no update or delete code path.

import { ObjectId, type ClientSession, type Filter } from "mongodb";
import { getClientIp } from "@/lib/security/client-ip";
import { connectToDatabase } from "@/lib/mongodb";

export type AuditAction =
    | "module.set"
    | "limit.set"
    | "lifecycle.set"
    | "template.apply"
    | "template.create"
    | "template.update"
    | "template.archive"
    | "template.propagate"
    | "expiry.set"
    | "users.reactivate"
    | "license.issue"
    | "license.reissue"
    | "license.revoke"
    | "license.install"
    | "recovery.issue"
    | "recovery.redeem"
    | "recovery.notify"
    | "tamper.detected"
    | "migration.legacy"
    | "provider.set"
    | "settings.update";

export type AuditSource = "web" | "mobile" | "script";

export type AuditActor =
    | { id: string; name: string; role: string }
    | { system: "migration" | "license" }
    /** The setup wizard, before an owner exists. */
    | { id: null; name: "system:setup"; role: "system" };

/** Who is making a change and from where. Built once per request by `auditContextFrom`. */
export interface AuditContext {
    actor: AuditActor;
    requestIp: string | null;
    source: AuditSource;
}

/** What a caller records. `at`, actor, source and ip come from the context. */
export interface AuditDraft {
    firmId?: ObjectId | null;
    licenseId?: string | null;
    action: AuditAction;
    item: string;
    before: unknown;
    after: unknown;
    /** Visible to the firm. */
    note?: string | null;
    /** Founder only. Never returned by plan-history. */
    internalNote?: string | null;
}

export interface AuditDocument {
    _id: ObjectId;
    at: Date;
    actor: AuditActor;
    firmId: ObjectId | null;
    licenseId: string | null;
    action: AuditAction;
    item: string;
    before: unknown;
    after: unknown;
    note: string | null;
    internalNote: string | null;
    requestIp: string | null;
    source: AuditSource;
}

/** The actor as the API returns it. System actors (migration, license) have no id. */
export interface AuditEntryActor {
    id: string | null;
    name: string;
    role: string;
}

export interface AuditEntry {
    id: string;
    at: string;
    actor: AuditEntryActor;
    firmId: string | null;
    firmName: string | null;
    action: AuditAction;
    item: string;
    before: unknown;
    after: unknown;
    note: string | null;
    internalNote?: string | null;
    source: AuditSource;
}

export interface PlanHistoryEntry {
    at: string;
    action: AuditAction;
    item: string;
    before: unknown;
    after: unknown;
    by: string;
    note: string | null;
}

export interface AuditFilters {
    firmId?: string;
    actorId?: string;
    action?: string;
    licenseId?: string;
    from?: Date;
    to?: Date;
    limit?: number;
    cursor?: string;
}

export const AUDIT_DEFAULT_LIMIT = 100;
export const AUDIT_MAX_LIMIT = 500;
export const AUDIT_CSV_MAX_ROWS = 10_000;
const COLLECTION = "entitlementAudit";
const PROVIDER_LABEL = "SmartCare";

let indexesEnsured = false;

async function auditCollection() {
    const { db } = await connectToDatabase();
    const collection = db.collection<AuditDocument>(COLLECTION);
    if (!indexesEnsured) {
        await Promise.all([
            collection.createIndex({ firmId: 1, at: -1 }),
            collection.createIndex({ at: -1 }),
            collection.createIndex({ "actor.id": 1, at: -1 }),
            collection.createIndex({ licenseId: 1 }),
        ]);
        indexesEnsured = true;
    }
    return collection;
}

/**
 * Runs `work` in a MongoDB transaction (production and tests run a replica set). A change and its audit entry written
 * with the same session land together or not at all. Retries transient conflicts, as the driver does for `withTransaction`.
 */
export async function inTransaction<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
    await auditCollection(); // indexes and the collection exist before the transaction starts
    const { client } = await connectToDatabase();
    const session = client.startSession();
    try {
        let result!: T;
        await session.withTransaction(async () => {
            result = await work(session);
        });
        return result;
    } finally {
        await session.endSession();
    }
}

/**
 * Appends entries. One call, one `insertMany`: the entries of a bulk change land together. Pass the `session` of the
 * transaction that made the change, so the change and its entry commit or roll back together (US-011).
 */
export async function recordAudit(context: AuditContext, drafts: AuditDraft[], session?: ClientSession): Promise<void> {
    if (drafts.length === 0) return;
    const at = new Date();
    const documents: AuditDocument[] = drafts.map((draft) => ({
        _id: new ObjectId(),
        at,
        actor: context.actor,
        firmId: draft.firmId ?? null,
        licenseId: draft.licenseId ?? null,
        action: draft.action,
        item: draft.item,
        before: draft.before ?? null,
        after: draft.after ?? null,
        note: draft.note?.trim() || null,
        internalNote: draft.internalNote?.trim() || null,
        requestIp: context.requestIp,
        source: context.source,
    }));
    // Indexes are created outside any transaction (index builds are not allowed inside one).
    const collection = await auditCollection();
    await collection.insertMany(documents, { ordered: true, ...(session ? { session } : {}) });
}

/** Actor, ip and source of a request. The token's name is the Founder's display name. */
export function auditContextFrom(
    request: { headers: { get(name: string): string | null } },
    actor: { id: string; name: string; role: string },
): AuditContext {
    const ip = getClientIp(request as Request);
    const client = request.headers.get("x-sc-client") ?? "";
    return {
        actor: { id: actor.id, name: actor.name, role: actor.role },
        requestIp: ip === "unknown" ? null : ip.slice(0, 64),
        source: client.startsWith("mobile") ? "mobile" : "web",
    };
}

function clampLimit(value: number | undefined, fallback: number, max: number): number {
    if (value === undefined || !Number.isFinite(value)) return fallback;
    return Math.min(Math.max(Math.trunc(value), 1), max);
}

function buildFilter(filters: AuditFilters): Filter<AuditDocument> {
    const filter: Filter<AuditDocument> = {};
    if (filters.firmId) filter.firmId = new ObjectId(filters.firmId);
    if (filters.actorId) filter["actor.id" as keyof AuditDocument] = filters.actorId as never;
    if (filters.action) filter.action = filters.action as AuditAction;
    if (filters.licenseId) filter.licenseId = filters.licenseId;
    if (filters.from || filters.to) {
        filter.at = { ...(filters.from ? { $gte: filters.from } : {}), ...(filters.to ? { $lte: filters.to } : {}) };
    }
    if (filters.cursor) filter._id = { $lt: new ObjectId(filters.cursor) };
    return filter;
}

async function firmNames(ids: ObjectId[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const { db } = await connectToDatabase();
    const firms = await db.collection("firms").find({ _id: { $in: ids } }, { projection: { name: 1 } }).toArray();
    return new Map(firms.map((firm) => [firm._id.toString(), String(firm.name ?? "")]));
}

async function page(filters: AuditFilters, limit: number): Promise<{ docs: AuditDocument[]; nextCursor: string | null }> {
    const collection = await auditCollection();
    const docs = await collection.find(buildFilter(filters)).sort({ _id: -1 }).limit(limit + 1).toArray();
    const hasMore = docs.length > limit;
    const items = hasMore ? docs.slice(0, limit) : docs;
    return { docs: items, nextCursor: hasMore ? items[items.length - 1]._id.toString() : null };
}

/** Founder view: newest first, with firm names. Filters are ANDed. */
export async function listAudit(filters: AuditFilters, options: { maxLimit?: number; defaultLimit?: number } = {}): Promise<{ items: AuditEntry[]; nextCursor: string | null }> {
    const limit = clampLimit(filters.limit, options.defaultLimit ?? AUDIT_DEFAULT_LIMIT, options.maxLimit ?? AUDIT_MAX_LIMIT);
    const { docs, nextCursor } = await page(filters, limit);
    const names = await firmNames([...new Map(docs.filter((doc) => doc.firmId).map((doc) => [doc.firmId!.toString(), doc.firmId!])).values()]);
    const items = docs.map<AuditEntry>((doc) => ({
        id: doc._id.toString(),
        at: doc.at.toISOString(),
        actor: entryActor(doc.actor),
        firmId: doc.firmId?.toString() ?? null,
        firmName: doc.firmId ? (names.get(doc.firmId.toString()) ?? null) : null,
        action: doc.action,
        item: doc.item,
        before: doc.before,
        after: doc.after,
        note: doc.note,
        internalNote: doc.internalNote,
        source: doc.source,
    }));
    return { items, nextCursor };
}

/** The firm's own history: no internal note, no actor identity beyond the provider label. */
export async function listPlanHistory(
    firmId: string,
    filters: { from?: Date; to?: Date; limit?: number; cursor?: string },
): Promise<{ items: PlanHistoryEntry[]; nextCursor: string | null }> {
    const limit = clampLimit(filters.limit, 50, 200);
    const { docs, nextCursor } = await page({ ...filters, firmId }, limit);
    const items = docs.map<PlanHistoryEntry>((doc) => ({
        at: doc.at.toISOString(),
        action: doc.action,
        item: doc.item,
        before: doc.before,
        after: doc.after,
        by: PROVIDER_LABEL,
        note: doc.note,
    }));
    return { items, nextCursor };
}

const CSV_COLUMNS = ["at", "firm", "actor", "action", "item", "before", "after", "note", "internalNote"] as const;

/** Spreadsheet formula injection guard: a cell that starts with = + - @ is read as a formula. */
function csvCell(value: unknown): string {
    let text = value === null || value === undefined ? "" : typeof value === "string" ? value : JSON.stringify(value);
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function entryActor(actor: AuditActor): AuditEntryActor {
    return "system" in actor ? { id: null, name: `system:${actor.system}`, role: "system" } : { id: actor.id, name: actor.name, role: actor.role };
}

export function auditToCsv(items: AuditEntry[]): string {
    const rows = items.map((entry) =>
        [entry.at, entry.firmName ?? "", entry.actor.name, entry.action, entry.item, entry.before, entry.after, entry.note, entry.internalNote].map(csvCell).join(","),
    );
    return [CSV_COLUMNS.join(","), ...rows].join("\r\n") + "\r\n";
}
