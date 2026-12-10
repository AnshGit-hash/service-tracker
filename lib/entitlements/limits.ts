// lib/entitlements/limits.ts
// The six plan limits (docs/ARCHITECTURE.md P2.5): record-count limits behind a short mutex, the monthly service-request
// counter keyed by calendar month in the business timezone, and storage accounting. Enforcement follows LIMITS_ENFORCEMENT
// (default `on`: these caps exist in production today, review H1): `on` refuses with LIMIT_REACHED, `shadow` only logs
// `would-deny`, `off` skips. An infrastructure error never refuses or fails the action: it is logged and the action goes on (H2).

import { ObjectId, type Db, type Document } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import type { Usage } from "@/lib/models/entitlement.model";
import { LIMIT_KEYS, type LimitKey } from "@/lib/modules/registry";
import { limitsEnforcementMode } from "./config";
import { EntitlementError, LimitReachedError } from "./errors";
import { logEntitlementError } from "./fail-open";
import { logWouldDeny } from "./guard";
import { businessTimezone, dateInZone, startOfDayInZone } from "./lifecycle";
import { getEntitlements } from "./resolver";
import { HttpError } from "@/lib/security/validation";
import { percentUsed, recordUsageAlerts } from "./usage-alerts";

/** Limits counted by looking at existing records. */
export type CountedLimit = "employees" | "engineers" | "products" | "branches";

const LOCK_TTL_MS = 10_000;
const LOCK_WAIT_MS = 2_000;
const LOCK_RETRY_MS = 15;
const BYTES_PER_GB = 1024 ** 3;

const COUNTED: Record<CountedLimit, { collection: string; filter: (firmId: ObjectId) => Document }> = {
    // Any status except rejected: the same count the old employee cap used.
    employees: { collection: "users", filter: (firmId) => ({ firmId, role: "employee", status: { $ne: "rejected" } }) },
    // Firm and branch engineers. End customers, contacts, companies and service centers are never counted.
    engineers: { collection: "users", filter: (firmId) => ({ firmId, role: "engineer" }) },
    products: { collection: "products", filter: (firmId) => ({ firmId }) },
    branches: { collection: "onSiteBranches", filter: (firmId) => ({ firmId }) },
};

/** `YYYY-MM` of an instant in the business timezone. The monthly counter resets on the 1st with no job. */
export function currentPeriod(now: Date = new Date()): string {
    return dateInZone(now, businessTimezone()).slice(0, 7);
}

const counterId = (firmId: string, resource: LimitKey, period: string) => `${firmId}:${resource}:${period}`;

const isDuplicateKey = (error: unknown) => (error as { code?: number })?.code === 11000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The limit that applies to a firm right now: `null` = do not limit (unlimited, checks off, or the firm is unknown). */
async function limitFor(firmId: string, resource: LimitKey): Promise<number | null> {
    if (limitsEnforcementMode() === "off") return null;
    try {
        return (await getEntitlements(firmId)).limits[resource];
    } catch (error) {
        if (!(error instanceof Error && error.message === "Firm not found.")) logEntitlementError("limitFor", error, `firm=${firmId} resource=${resource}`);
        return null;
    }
}

/** `on`: throws LIMIT_REACHED. `shadow`: logs the would-deny line and lets the action go ahead. */
function refuse(firmId: string, resource: LimitKey, limit: number, used: number): void {
    const error = new LimitReachedError(resource, limit, used);
    if (limitsEnforcementMode() === "on") throw error;
    logWouldDeny(error, { firmId, route: `limit:${resource}`, method: "CREATE" });
}

let indexesReady: Promise<void> | null = null;
function ensureIndexes(db: Db): Promise<void> {
    indexesReady ??= (async () => {
        await db.collection("limitLocks").createIndex({ expireAt: 1 }, { expireAfterSeconds: 0 });
        await db.collection("usageCounters").createIndex({ firmId: 1, resource: 1 });
    })().catch((error) => {
        indexesReady = null;
        throw error;
    });
    return indexesReady;
}

/**
 * Takes the `<firmId>:<resource>` mutex: an upsert that only matches a missing or expired lock. Waits up to 2 s.
 * Returns false when the lock could not be had: with limits `on` that is a retryable 503 (never a 500); otherwise the
 * action goes ahead unlocked (shadow and off refuse nothing).
 */
async function acquireLock(db: Db, lockId: string, owner: string): Promise<boolean> {
    const deadline = Date.now() + LOCK_WAIT_MS;
    for (;;) {
        const now = Date.now();
        try {
            await db.collection<{ _id: string; owner: string; expireAt: Date }>("limitLocks").updateOne(
                { _id: lockId, expireAt: { $lte: new Date(now) } },
                { $set: { owner, expireAt: new Date(now + LOCK_TTL_MS) } },
                { upsert: true },
            );
            return true;
        } catch (error) {
            if (!isDuplicateKey(error)) throw error;
        }
        if (Date.now() >= deadline) {
            if (limitsEnforcementMode() === "on") {
                throw new HttpError("The system is busy. Please try again in a moment.", 503, { code: "TEMPORARILY_BUSY", retryable: true, retryAfterSeconds: 2 });
            }
            logEntitlementError("acquireLock", new Error("lock wait timed out; going ahead unlocked"), `lock=${lockId}`);
            return false;
        }
        await sleep(LOCK_RETRY_MS + Math.floor(Math.random() * LOCK_RETRY_MS));
    }
}

/**
 * Runs `create` only if `adding` more records of `resource` fit in the firm's limit (P2.5.2). The count is exact (no stored
 * counter) and two creates cannot both take the last slot. All or nothing: for a bulk create pass `adding = n`.
 * `create` must insert before it returns. Nothing is deleted when a limit is lowered below usage; only new creation is refused.
 */
export async function withLimitSlot<T>(firmId: string, resource: CountedLimit, adding: number, create: () => Promise<T>): Promise<T> {
    const limit = await limitFor(firmId, resource);
    if (limit === null) return create();

    const { db } = await connectToDatabase();
    await ensureIndexes(db);
    const lockId = `${firmId}:${resource}`;
    const owner = new ObjectId().toString();
    const locked = await acquireLock(db, lockId, owner);
    try {
        const { collection, filter } = COUNTED[resource];
        const used = await db.collection(collection).countDocuments(filter(new ObjectId(firmId)));
        if (used + adding > limit) refuse(firmId, resource, limit, used);
        const result = await create();
        await recordUsageAlerts(firmId, resource, "all", used + adding, limit);
        return result;
    } finally {
        if (locked) await db.collection("limitLocks").deleteOne({ _id: lockId, owner } as never);
    }
}

/* ------------------------------------------------------------------ */
/* Monthly service requests                                            */
/* ------------------------------------------------------------------ */

/**
 * Makes sure this month's counter exists, seeded from the real number of service requests created in the month
 * (Founder decision D2), so a stale `monthlyRequestCount` never matters. Safe to race: the first writer wins.
 */
async function ensureMonthlyCounter(db: Db, firmId: string, period: string): Promise<void> {
    const _id = counterId(firmId, "monthlyServiceRequests", period);
    if (!(await db.collection("usageCounters").findOne({ _id } as never, { projection: { _id: 1 } }))) {
        const [year, month] = period.split("-").map(Number);
        const nextPeriod = month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, "0")}`;
        const actual = await db.collection("serviceRequests").countDocuments({
            firmId: new ObjectId(firmId),
            createdAt: { $gte: startOfDayInZone(`${period}-01`), $lt: startOfDayInZone(`${nextPeriod}-01`) },
        });
        try {
            await db.collection("usageCounters").updateOne(
                { _id } as never,
                { $setOnInsert: { firmId: new ObjectId(firmId), resource: "monthlyServiceRequests", period, count: actual, updatedAt: new Date() } },
                { upsert: true },
            );
        } catch (error) {
            if (!isDuplicateKey(error)) throw error;
        }
    }
}

export interface MonthlyReservation {
    period: string;
    /** This month's count including this request. */
    count: number;
    /** Call once the service request is stored: mirrors the count to `firms.monthlyRequestCount` and writes alerts. */
    commit(): Promise<void>;
    /** Call if the request could not be stored: gives the slot back. */
    release(): Promise<void>;
}

/**
 * Takes one slot of this month's service-request limit before the request is saved. One atomic update: the counter
 * only moves while `count < limit`, so 20 parallel requests for 1 free slot give exactly 1 reservation.
 * Throws LIMIT_REACHED (mode `on`) when the month is full. Deleting a request does not free a slot.
 */
export async function reserveMonthlyServiceRequest(firmId: string, now: Date = new Date()): Promise<MonthlyReservation> {
    try {
        return await reserve(firmId, now);
    } catch (error) {
        if (error instanceof EntitlementError) throw error;
        // The counter is bookkeeping around a request that can still be stored: log and let the request through.
        logEntitlementError("reserveMonthlyServiceRequest", error, `firm=${firmId}`);
        return noReservation(now);
    }
}

/** A reservation that counts nothing, used when the counter cannot be reached. */
function noReservation(now: Date): MonthlyReservation {
    return { period: currentPeriod(now), count: 0, commit: async () => {}, release: async () => {} };
}

async function reserve(firmId: string, now: Date): Promise<MonthlyReservation> {
    const limit = await limitFor(firmId, "monthlyServiceRequests");
    const { db } = await connectToDatabase();
    await ensureIndexes(db);
    const period = currentPeriod(now);
    await ensureMonthlyCounter(db, firmId, period);
    const _id = counterId(firmId, "monthlyServiceRequests", period);
    const counters = db.collection("usageCounters");
    const bump = (filter: Document) =>
        counters.findOneAndUpdate(
            { _id, ...filter } as never,
            {
                $inc: { count: 1 },
                $set: { updatedAt: new Date() },
                $setOnInsert: { firmId: new ObjectId(firmId), resource: "monthlyServiceRequests", period },
            },
            { upsert: true, returnDocument: "after" },
        );

    let doc;
    if (limit === null) {
        doc = await bump({});
    } else if (limit === 0) {
        refuse(firmId, "monthlyServiceRequests", limit, 0);
        doc = await bump({});
    } else {
        try {
            doc = await bump({ count: { $lt: limit } });
        } catch (error) {
            if (!isDuplicateKey(error)) throw error;
        }
        if (!doc) {
            const current = await counters.findOne({ _id } as never);
            refuse(firmId, "monthlyServiceRequests", limit, (current?.count as number | undefined) ?? limit);
            doc = await bump({});
        }
    }
    const count = (doc?.count as number | undefined) ?? 0;
    return {
        period,
        count,
        commit: async () => {
            // The request is already stored and the counter is already right: a failure here must not fail the request.
            try {
                await db.collection("firms").updateOne({ _id: new ObjectId(firmId) }, { $set: { monthlyRequestCount: count } });
                await recordUsageAlerts(firmId, "monthlyServiceRequests", period, count, limit);
            } catch (error) {
                logEntitlementError("reservation.commit", error, `firm=${firmId} period=${period}`);
            }
        },
        release: async () => {
            await counters.updateOne({ _id, count: { $gt: 0 } } as never, { $inc: { count: -1 } });
        },
    };
}

/* ------------------------------------------------------------------ */
/* Storage                                                             */
/* ------------------------------------------------------------------ */

/** Bytes stored for the firm (uploads and generated PDFs recorded since the rollout). */
async function storedBytes(db: Db, firmId: string): Promise<number> {
    const doc = await db.collection("usageCounters").findOne({ _id: counterId(firmId, "storageGb", "all") } as never);
    return (doc?.count as number | undefined) ?? 0;
}

const toGb = (bytes: number) => Math.round((bytes / BYTES_PER_GB) * 100) / 100;

/**
 * Refuses a file that would take the firm past its storage limit. No lock: concurrent uploads can overshoot by the
 * files in flight, which is accepted (P2.5.2).
 */
export async function assertStorageAvailable(firmId: string, incomingBytes: number): Promise<void> {
    const limitGb = await limitFor(firmId, "storageGb");
    if (limitGb === null) return;
    const { db } = await connectToDatabase();
    const used = await storedBytes(db, firmId);
    if (used + incomingBytes > limitGb * BYTES_PER_GB) refuse(firmId, "storageGb", limitGb, toGb(used));
}

/** Records a stored object (`fileObjects`) and moves the firm's byte counter by the difference, so an overwrite is counted once. */
export async function recordStoredFile(firmId: string, objectKey: string, bytes: number, kind: string): Promise<void> {
    try {
        const { db } = await connectToDatabase();
        await ensureIndexes(db);
        const before = await db.collection("fileObjects").findOneAndUpdate(
            { _id: objectKey } as never,
            { $set: { firmId: new ObjectId(firmId), bytes, kind }, $setOnInsert: { createdAt: new Date() } },
            { upsert: true, returnDocument: "before" },
        );
        const delta = bytes - ((before?.bytes as number | undefined) ?? 0);
        const _id = counterId(firmId, "storageGb", "all");
        const after = await db.collection("usageCounters").findOneAndUpdate(
            { _id } as never,
            { $inc: { count: delta }, $setOnInsert: { firmId: new ObjectId(firmId), resource: "storageGb", period: "all" }, $set: { updatedAt: new Date() } },
            { upsert: true, returnDocument: "after" },
        );
        const limitGb = await limitFor(firmId, "storageGb");
        await recordUsageAlerts(firmId, "storageGb", "all", ((after?.count as number | undefined) ?? 0) / BYTES_PER_GB, limitGb);
    } catch (error) {
        // Accounting must never fail an upload that already succeeded.
        console.error("[entitlements] could not record stored file:", error instanceof Error ? error.message : error);
    }
}

/* ------------------------------------------------------------------ */
/* Usage (GET /api/me/usage)                                           */
/* ------------------------------------------------------------------ */

/** Current usage against every limit of the firm. Counts are computed on request. */
export async function getUsage(firmId: string, now: Date = new Date()): Promise<Usage[]> {
    const { limits } = await getEntitlements(firmId, now);
    const { db } = await connectToDatabase();
    const firmObjectId = new ObjectId(firmId);
    return Promise.all(
        LIMIT_KEYS.map(async (resource): Promise<Usage> => {
            const limit = limits[resource];
            let used: number;
            if (resource === "monthlyServiceRequests") {
                await ensureMonthlyCounter(db, firmId, currentPeriod(now));
                const doc = await db.collection("usageCounters").findOne({ _id: counterId(firmId, resource, currentPeriod(now)) } as never);
                used = (doc?.count as number | undefined) ?? 0;
            } else if (resource === "storageGb") {
                used = toGb(await storedBytes(db, firmId));
            } else {
                const { collection, filter } = COUNTED[resource];
                used = await db.collection(collection).countDocuments(filter(firmObjectId));
            }
            const period = resource === "monthlyServiceRequests" ? currentPeriod(now) : undefined;
            return { resource, limit, used, ...(period ? { period } : {}), percent: percentUsed(used, limit) };
        }),
    );
}

export interface MonthlyUsage {
    used: number;
    limit: number | null;
    /** `YYYY-MM` in the business timezone. */
    period: string;
}

/** This month's service-request usage for any firm role (GET /api/me/entitlements `usage`). Reads the same counter the limit uses. */
export async function getMonthlyUsage(firmId: string, limit: number | null, now: Date = new Date()): Promise<MonthlyUsage> {
    const { db } = await connectToDatabase();
    const period = currentPeriod(now);
    await ensureMonthlyCounter(db, firmId, period);
    const doc = await db.collection("usageCounters").findOne({ _id: counterId(firmId, "monthlyServiceRequests", period) } as never);
    return { used: (doc?.count as number | undefined) ?? 0, limit, period };
}
