// lib/services/firmAccess.service.ts
// Subscription expiry and renewal (docs/ARCHITECTURE.md P2.6, docs/API.md L2 `PUT …/access`).
// Expiry is a date. What it means (active, grace, read-only, blocked) is computed per request by the lifecycle function.
// Nothing here changes a user's status, with one exception: `reactivateUserIds`, the Founder's explicit, audited choice
// from the list of users the old expiry rule deactivated (`firms.legacyExpiryDeactivation`, P2.6.3).
// Service centres have no expiry and no such list (the migration skips them): the master admin names the users to switch back on
// from the service centre's own inactive users (`reactivateServiceCenterUsers`).

import { ObjectId, type ClientSession, type Db, type Document } from "mongodb";
import { z } from "zod";
import { invalidateFirm } from "@/lib/entitlements/cache";
import { businessTimezone, dateInZone, lifecycle } from "@/lib/entitlements/lifecycle";
import { getEntitlements } from "@/lib/entitlements/resolver";
import { LEGACY_BASIC, builtInTemplate } from "@/lib/entitlements/templates";
import type { Access, FirmEntitlements } from "@/lib/models/entitlement.model";
import { connectToDatabase } from "@/lib/mongodb";
import { inTransaction, recordAudit, type AuditContext, type AuditDraft } from "./entitlementAudit.service";
import { parseInput } from "./plan.service";
import { PlanError } from "./planHttp";

const FIRMS = "firms";
const DEFAULT_LIFECYCLE = builtInTemplate(LEGACY_BASIC)!.lifecycle;

export const accessSchema = z
    .object({
        expiryDate: z
            .string()
            .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.")
            .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().startsWith(value), "Not a calendar date.")
            .nullable(),
        note: z.string().trim().max(500).optional(),
        reactivateUserIds: z.array(z.string().regex(/^[a-f0-9]{24}$/i, "Must be a user id.")).max(5000).optional(),
    })
    .strict();

export interface AccessResult {
    access: Access;
    reactivated: number;
}

interface FirmAccessRow {
    _id: ObjectId;
    type?: string;
    entitlements?: Pick<FirmEntitlements, "lifecycle">;
    subscriptionExpiryDate?: Date | null;
    legacyExpiryDeactivation?: { detectedAt?: Date; userIds?: ObjectId[] } | null;
}

/** The last instant of a calendar day in the business timezone (`YYYY-MM-DD` in, `Date` out). */
export function endOfDayInZone(date: string, timeZone: string = businessTimezone()): Date {
    const [year, month, day] = date.split("-").map(Number);
    let instant = Date.UTC(year, month - 1, day, 23, 59, 59, 999);
    // Shift by the zone's offset at that moment; a second pass settles zones whose offset differs near the boundary.
    for (let pass = 0; pass < 2; pass++) {
        const shown = new Date(new Date(instant).toLocaleString("en-US", { timeZone, hour12: false }) + " UTC").getTime();
        const wanted = Date.UTC(year, month - 1, day, 23, 59, 59, 0);
        instant += wanted - shown;
    }
    return new Date(instant);
}

async function loadFirm(db: Db, firmId: string, allowServiceCenter = false): Promise<FirmAccessRow> {
    const firm = ObjectId.isValid(firmId)
        ? await db.collection<FirmAccessRow>(FIRMS).findOne({ _id: new ObjectId(firmId), ...(allowServiceCenter ? {} : { type: { $ne: "service-center" } }) }, { projection: { type: 1, subscriptionExpiryDate: 1, legacyExpiryDeactivation: 1, "entitlements.lifecycle": 1 } })
        : null;
    if (!firm) throw new PlanError(404, "Firm not found.");
    return firm;
}

/** The stored end date as a day; none, or one that is not a real date (the app reads that as no end date), gives null. */
const toDate = (value: Date | null | undefined): string | null => (value && !Number.isNaN(new Date(value).getTime()) ? dateInZone(new Date(value), businessTimezone()) : null);

/** Legacy display mirror: only a blocked firm shows as inactive (grace and read-only still work). */
const displayStatus = (access: Access) => (access.state === "blocked" ? "inactive" : "active");

/** The reactivation list for the renewal dialog: users recorded by the migration that are still inactive. */
export async function getFirmAccess(firmId: string) {
    const { db } = await connectToDatabase();
    const firm = await loadFirm(db, firmId);
    const recorded = firm.legacyExpiryDeactivation;
    let users: { id: string; name: string; role: string; email: string | null }[] = [];
    if (recorded?.userIds?.length) {
        const docs = await db
            .collection("users")
            .find({ _id: { $in: recorded.userIds }, firmId: firm._id, status: "inactive" }, { projection: { name: 1, role: 1, email: 1 } })
            .toArray();
        users = docs.map((doc) => ({ id: doc._id.toString(), name: String(doc.name ?? ""), role: String(doc.role ?? ""), email: (doc.email as string | undefined) ?? null }));
    }
    const { access } = await getEntitlements(firmId);
    return { access, legacyExpiryDeactivation: recorded ? { detectedAt: recorded.detectedAt?.toISOString() ?? null, users } : null };
}

/** Ids the Founder ticked. Each must be on the migration's list for this firm; anything else is a 400. */
function checkReactivation(firm: FirmAccessRow, ids: string[] | undefined): ObjectId[] {
    if (!ids) return [];
    const allowed = new Set((firm.legacyExpiryDeactivation?.userIds ?? []).map(String));
    const unknown = ids.filter((id) => !allowed.has(id.toLowerCase()));
    if (unknown.length > 0) {
        throw new PlanError(400, "Invalid request.", { code: "VALIDATION", fields: { reactivateUserIds: "Only users deactivated by the old expiry rule can be reactivated." } });
    }
    return [...new Set(ids.map((id) => id.toLowerCase()))].map((id) => new ObjectId(id));
}

/** The only user write in the expiry and renewal paths: explicit, listed, audited by the caller. */
async function reactivateUsers(db: Db, firmId: ObjectId, ids: ObjectId[], session: ClientSession): Promise<number> {
    const result = await db.collection("users").updateMany({ _id: { $in: ids }, firmId, status: "inactive" }, { $set: { status: "active" } }, { session });
    return result.modifiedCount;
}

export interface ExpiryOptions {
    /** Payments and the legacy settings call may name a service center; `PUT …/access` may not. */
    allowServiceCenter?: boolean;
    /** More writes that must commit or fail together with the expiry and its audit entry (a payment record, the Tally list). */
    alsoInTransaction?: (session: ClientSession) => Promise<void>;
}

/**
 * Sets the expiry date (null = no expiry), mirrors the display status, bumps the entitlements version when the firm has
 * one, audits `expiry.set`, and, when `reactivateUserIds` is present (even empty), reactivates exactly those users and
 * clears `legacyExpiryDeactivation`. A service center (only when `allowServiceCenter`) never expires: its date is stored and
 * audited, its status stays active, and no user is touched. Everything is checked before the transaction starts.
 */
export async function setFirmExpiry(
    firmId: string,
    input: { expiryDate: string | null; note?: string; reactivateUserIds?: string[] },
    context: AuditContext,
    options: ExpiryOptions = {},
): Promise<AccessResult> {
    const { db } = await connectToDatabase();
    const firm = await loadFirm(db, firmId, options.allowServiceCenter);
    const isCenter = firm.type === "service-center";
    const reactivateIds = checkReactivation(firm, input.reactivateUserIds);

    const expiry = input.expiryDate ? endOfDayInZone(input.expiryDate) : null;
    const status = isCenter ? "active" : displayStatus(lifecycle(expiry, firm.entitlements?.lifecycle ?? DEFAULT_LIFECYCLE, new Date()));
    const operation: Document = { $set: { subscriptionStatus: status, ...(expiry ? { subscriptionExpiryDate: expiry } : {}) } };
    const unset: Document = { ...(expiry ? {} : { subscriptionExpiryDate: "" }), ...(input.reactivateUserIds ? { legacyExpiryDeactivation: "" } : {}) };
    if (Object.keys(unset).length > 0) operation.$unset = unset;
    const expiryDraft: AuditDraft = { firmId: firm._id, action: "expiry.set", item: "subscriptionExpiryDate", before: toDate(firm.subscriptionExpiryDate), after: input.expiryDate, note: input.note };
    // The firm update, the user reactivation, the caller's own writes and the audit entries commit together: a failure leaves none of them.
    const reactivated = await inTransaction(async (session) => {
        await db.collection(FIRMS).updateOne({ _id: firm._id }, operation, { session });
        // Clients learn about the change from the version header. Firms without a stored copy keep resolving Legacy defaults.
        await db.collection(FIRMS).updateOne({ _id: firm._id, "entitlements.version": { $exists: true } }, { $inc: { "entitlements.version": 1 } }, { session });
        const drafts = [expiryDraft];
        let count = 0;
        if (reactivateIds.length > 0) {
            count = await reactivateUsers(db, firm._id, reactivateIds, session);
            drafts.push({ firmId: firm._id, action: "users.reactivate", item: "users", before: { status: "inactive", userIds: reactivateIds.map(String) }, after: { status: "active", reactivated: count }, note: input.note });
        }
        await options.alsoInTransaction?.(session);
        await recordAudit(context, drafts, session);
        return count;
    });
    invalidateFirm(firmId);
    return { access: (await getEntitlements(firmId)).access, reactivated };
}

/** `PUT …/access`: validates the body, then `setFirmExpiry`. */
export async function renewFirm(firmId: string, rawBody: unknown, context: AuditContext): Promise<AccessResult> {
    return setFirmExpiry(firmId, parseInput(accessSchema, rawBody), context);
}

/** Moves the expiry to the day the instant falls on (payments and the legacy subscription call give instants). */
export async function setFirmExpiryFromInstant(firmId: string, instant: Date | null, context: AuditContext, note?: string, options: ExpiryOptions = {}): Promise<AccessResult> {
    return setFirmExpiry(firmId, { expiryDate: instant ? dateInZone(instant, businessTimezone()) : null, note }, context, options);
}

// ---------------------------------------------------------------------------------------------------------------------
// Service centres: switching users back on. No plan, limit or expiry is touched (they never expire).
// ---------------------------------------------------------------------------------------------------------------------

export const serviceCenterUsersSchema = z
    .object({
        reactivateUserIds: z.array(z.string().regex(/^[a-f0-9]{24}$/i, "Must be a user id.")).min(1, "Pick at least one user.").max(500),
        note: z.string().trim().max(500).optional(),
    })
    .strict();

async function loadServiceCenter(db: Db, id: string): Promise<{ _id: ObjectId }> {
    const center = ObjectId.isValid(id) ? await db.collection(FIRMS).findOne({ _id: new ObjectId(id), type: "service-center" }, { projection: { _id: 1 } }) : null;
    if (!center) throw new PlanError(404, "Service center not found.");
    return { _id: center._id };
}

/** The service centre's users that are switched off, for the master admin to choose from. Nobody is pre-selected by the screen. */
export async function listServiceCenterInactiveUsers(id: string) {
    const { db } = await connectToDatabase();
    const center = await loadServiceCenter(db, id);
    const docs = await db
        .collection("users")
        .find({ firmId: center._id, status: "inactive" }, { projection: { name: 1, role: 1, email: 1, phone: 1 } })
        .sort({ name: 1 })
        .toArray();
    return { users: docs.map((doc) => ({ id: doc._id.toString(), name: String(doc.name ?? ""), role: String(doc.role ?? ""), email: (doc.email as string | undefined) ?? null, phone: (doc.phone as string | undefined) ?? null })) };
}

/**
 * Switches back on exactly the named users of this service centre. Every id must belong to it (anything else is a 400 and
 * nothing changes); one that is already active is left as it is. The users and the audit entry commit together.
 */
export async function reactivateServiceCenterUsers(id: string, rawBody: unknown, context: AuditContext): Promise<{ reactivated: number }> {
    const { reactivateUserIds, note } = parseInput(serviceCenterUsersSchema, rawBody);
    const { db } = await connectToDatabase();
    const center = await loadServiceCenter(db, id);
    const ids = [...new Set(reactivateUserIds.map((value) => value.toLowerCase()))].map((value) => new ObjectId(value));
    const own = await db.collection("users").countDocuments({ _id: { $in: ids }, firmId: center._id });
    if (own !== ids.length) {
        throw new PlanError(400, "Invalid request.", { code: "VALIDATION", fields: { reactivateUserIds: "Only users of this service center can be switched on." } });
    }
    const reactivated = await inTransaction(async (session) => {
        const count = await reactivateUsers(db, center._id, ids, session);
        if (count === 0) return 0; // a double click, or everyone is already on: nothing changed, so nothing is audited
        await recordAudit(context, [{ firmId: center._id, action: "users.reactivate", item: "users", before: { status: "inactive", userIds: ids.map(String) }, after: { status: "active", reactivated: count }, note }], session);
        return count;
    });
    return { reactivated };
}
