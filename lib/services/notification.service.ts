import { ObjectId, type Db, type Filter } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import type { Notification, NotificationKind } from "@/lib/models/notification.model";
import type { DecodedToken } from "@/lib/models/user.model";
import { phoneMatchFilter } from "@/lib/utils/phone";
import { NOTIFICATION_KIND_MODULE, hiddenNotificationKinds, moduleAllowsSideEffect } from "@/lib/entitlements/firm-checks";
import { FIRM_BOUND_ROLES, type ModuleKey } from "@/lib/modules/registry";
import { FIRM_ADMIN_ROLES, isFirmAdminRole } from "@/lib/auth/roles";

/**
 * Per-recipient notifications.
 *
 * Every notification belongs to exactly one user (`recipientUserId`). The
 * inbox endpoints only ever query with the signed-in user's own id (taken from
 * their token, never from the request), so nobody can read someone else's.
 *
 * Who a notification goes to is decided where the event happens (see
 * notification-events.ts); this file is the storage, the recipient lookups and
 * the inbox queries.
 */

const COLLECTION = "notifications";
const DEFAULT_LIMIT = 30;
const MAX_LIMIT = 100;

type IdLike = ObjectId | string | null | undefined;

function toObjectId(id: IdLike): ObjectId | null {
    if (!id) return null;
    if (id instanceof ObjectId) return id;
    return ObjectId.isValid(id) ? new ObjectId(id) : null;
}

let indexesReady: Promise<void> | null = null;

async function ensureIndexes(db: Db) {
    if (!indexesReady) {
        indexesReady = (async () => {
            const col = db.collection(COLLECTION);
            await col.createIndex({ recipientUserId: 1, createdAt: -1 });
            await col.createIndex({ recipientUserId: 1, isRead: 1 });
            // Legacy firm-wide feed.
            await col.createIndex({ firmId: 1, createdAt: -1 });
            // Same event, same person: only once.
            await col.createIndex(
                { recipientUserId: 1, dedupeKey: 1 },
                { unique: true, partialFilterExpression: { dedupeKey: { $type: "string" } } }
            );
        })().catch((err) => {
            indexesReady = null; // try again next time
            console.error("Could not ensure notification indexes:", err);
        });
    }
    await indexesReady;
}

/* ------------------------------------------------------------------ */
/* Recipient lookups                                                   */
/* ------------------------------------------------------------------ */

/** Active firm admin(s) of a firm. */
export async function firmAdminIds(firmId: IdLike): Promise<ObjectId[]> {
    const firm = toObjectId(firmId);
    if (!firm) return [];
    const { db } = await connectToDatabase();
    const admins = await db
        .collection("users")
        .find({ role: { $in: FIRM_ADMIN_ROLES }, firmId: firm, status: { $ne: "inactive" } }, { projection: { _id: 1 } })
        .toArray();
    return admins.map((a) => a._id as ObjectId);
}

/** Active login(s) running an on-site service center. */
export async function branchManagerIds(branchId: IdLike): Promise<ObjectId[]> {
    const branch = toObjectId(branchId);
    if (!branch) return [];
    const { db } = await connectToDatabase();
    const managers = await db
        .collection("users")
        .find({ role: "branchManager", branchId: branch, status: { $ne: "inactive" } }, { projection: { _id: 1 } })
        .toArray();
    return managers.map((m) => m._id as ObjectId);
}

/** Every master admin. */
export async function masterAdminIds(): Promise<ObjectId[]> {
    const { db } = await connectToDatabase();
    const admins = await db
        .collection("users")
        .find({ role: "masterAdmin", status: { $ne: "inactive" } }, { projection: { _id: 1 } })
        .toArray();
    return admins.map((a) => a._id as ObjectId);
}

/**
 * Active users of [role] whose phone is the same number as [phone], however it
 * was typed. Customers and service centres are linked to records by phone, so
 * this is how "the customer on this RMA" or "the service centre this challan is
 * addressed to" becomes a user.
 */
export async function userIdsByPhone(phone: string | null | undefined, role: "customer" | "service-center"): Promise<ObjectId[]> {
    const value = String(phone ?? "").trim();
    if (!value) return [];
    const { db } = await connectToDatabase();
    const users = await db
        .collection("users")
        .find({ role, status: { $ne: "inactive" }, ...phoneMatchFilter(value) }, { projection: { _id: 1 } })
        .toArray();
    return users.map((u) => u._id as ObjectId);
}

/** Keeps only users who still exist, are active, and belong to [firmId]. */
export async function activeFirmUserIds(firmId: IdLike, ids: IdLike[]): Promise<ObjectId[]> {
    const firm = toObjectId(firmId);
    const wanted = ids.map(toObjectId).filter((v): v is ObjectId => !!v);
    if (!firm || wanted.length === 0) return [];
    const { db } = await connectToDatabase();
    const users = await db
        .collection("users")
        .find({ _id: { $in: wanted }, firmId: firm, status: { $ne: "inactive" } }, { projection: { _id: 1 } })
        .toArray();
    return users.map((u) => u._id as ObjectId);
}

/* ------------------------------------------------------------------ */
/* Creating                                                            */
/* ------------------------------------------------------------------ */

export type NotifyInput = {
    /** Who should get it. Duplicates and empty values are ignored. */
    recipients: IdLike[];
    /** The person who caused the event; never notified about their own action. */
    actorId?: IdLike;
    firmId?: IdLike;
    title: string;
    message?: string;
    kind: NotificationKind;
    ref?: string;
    refLabel?: string;
    /** If set, the same key never notifies the same recipient twice. */
    dedupeKey?: string;
    /** The module the event belongs to when its `kind` does not say (branch transfers are kind `system`). */
    module?: ModuleKey;
};

/**
 * Creates one notification per recipient. Never throws: a notification problem
 * must not fail the action that caused it. Returns how many were created.
 */
export async function notifyUsers(input: NotifyInput): Promise<number> {
    try {
        // Events of a module the firm does not have are not produced (P2.1.4 rule 2).
        const eventModule = input.module ?? (input.kind ? NOTIFICATION_KIND_MODULE[input.kind] : undefined);
        if (input.firmId && eventModule && !(await moduleAllowsSideEffect(input.firmId, eventModule, `notify:${input.kind}`))) return 0;
        const actor = toObjectId(input.actorId)?.toString();
        const unique = new Map<string, ObjectId>();
        for (const r of input.recipients) {
            const id = toObjectId(r);
            if (id && id.toString() !== actor) unique.set(id.toString(), id);
        }
        if (unique.size === 0) return 0;

        const { db } = await connectToDatabase();
        await ensureIndexes(db);
        const col = db.collection<Notification>(COLLECTION);
        const now = new Date();
        const firmId = toObjectId(input.firmId);
        const createdByUserId = toObjectId(input.actorId) ?? undefined;
        let created = 0;

        for (const recipientUserId of unique.values()) {
            const doc: Notification = {
                recipientUserId,
                firmId: firmId ?? null,
                title: input.title,
                message: input.message ?? "",
                kind: input.kind,
                ...(input.ref ? { ref: input.ref } : {}),
                ...(input.refLabel ? { refLabel: input.refLabel } : {}),
                isRead: false,
                createdAt: now,
                ...(createdByUserId ? { createdByUserId } : {}),
                ...(input.dedupeKey ? { dedupeKey: input.dedupeKey } : {}),
            };
            if (input.dedupeKey) {
                const res = await col.updateOne(
                    { recipientUserId, dedupeKey: input.dedupeKey },
                    { $setOnInsert: doc },
                    { upsert: true }
                );
                if (res.upsertedCount > 0) created++;
            } else {
                await col.insertOne(doc);
                created++;
            }
        }
        return created;
    } catch (err) {
        console.error("Failed to create notifications:", err);
        return 0;
    }
}

/* ------------------------------------------------------------------ */
/* Reading (the signed-in user's own inbox)                            */
/* ------------------------------------------------------------------ */

type Viewer = Pick<DecodedToken, "id" | "role" | "firmId">;

/**
 * Which notifications a user may see: the ones addressed to them, plus, for a
 * firm admin only, the firm-wide ones created before per-user delivery.
 */
function visibleTo(viewer: Viewer): Filter<Notification> {
    const own: Filter<Notification> = { recipientUserId: new ObjectId(viewer.id) };
    const firm = toObjectId(viewer.firmId);
    if (isFirmAdminRole(viewer.role) && firm) {
        return { $or: [own, { firmId: firm, recipientUserId: { $exists: false } }] };
    }
    return own;
}

/** Alerts of a module the viewer's firm has switched off are hidden (data kept). Only firm users: customers and service centers see many firms. */
async function offModuleClause(viewer: Viewer): Promise<Filter<Notification>[]> {
    if (!viewer.firmId || !FIRM_BOUND_ROLES.includes(viewer.role)) return [];
    const hidden = await hiddenNotificationKinds(viewer.firmId);
    return hidden.length ? [{ kind: { $nin: hidden as NotificationKind[] } }] : [];
}

export async function listNotifications(
    viewer: Viewer,
    opts: { limit?: number; before?: string | null; unreadOnly?: boolean } = {}
) {
    const { db } = await connectToDatabase();
    const limit = Math.min(Math.max(Math.trunc(opts.limit || DEFAULT_LIMIT), 1), MAX_LIMIT);
    const clauses: Filter<Notification>[] = [visibleTo(viewer), ...(await offModuleClause(viewer))];
    if (opts.unreadOnly) clauses.push({ isRead: false });
    if (opts.before) {
        const before = new Date(opts.before);
        if (!Number.isNaN(before.getTime())) clauses.push({ createdAt: { $lt: before } });
    }
    const rows = await db
        .collection<Notification>(COLLECTION)
        .find({ $and: clauses })
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit + 1)
        .toArray();
    const hasMore = rows.length > limit;
    return { notifications: rows.slice(0, limit), hasMore };
}

export async function countUnread(viewer: Viewer): Promise<number> {
    const { db } = await connectToDatabase();
    return db.collection<Notification>(COLLECTION).countDocuments({ $and: [visibleTo(viewer), ...(await offModuleClause(viewer)), { isRead: false }] });
}

/** Returns false if the notification isn't one of this user's. */
export async function markNotificationRead(viewer: Viewer, id: string): Promise<boolean> {
    if (!ObjectId.isValid(id)) return false;
    const { db } = await connectToDatabase();
    const res = await db
        .collection<Notification>(COLLECTION)
        .updateOne({ $and: [{ _id: new ObjectId(id) }, visibleTo(viewer)] }, { $set: { isRead: true, readAt: new Date() } });
    return res.matchedCount > 0;
}

export async function markAllNotificationsRead(viewer: Viewer): Promise<number> {
    const { db } = await connectToDatabase();
    const res = await db
        .collection<Notification>(COLLECTION)
        .updateMany({ $and: [visibleTo(viewer), { isRead: false }] }, { $set: { isRead: true, readAt: new Date() } });
    return res.modifiedCount;
}

/** Shape sent to the apps. */
export function serializeNotification(n: Notification) {
    return {
        id: n._id?.toString(),
        _id: n._id?.toString(),
        title: n.title || n.message,
        message: n.title ? n.message : "",
        kind: n.kind || (/on-site|OS-\d{4}-\d+/i.test(n.message) ? "onsite" : "system"),
        ref: n.ref ?? null,
        refLabel: n.refLabel ?? null,
        isRead: n.isRead,
        createdAt: n.createdAt,
    };
}
