import { withLimitSlot } from "@/lib/entitlements/limits";
import bcrypt from "bcryptjs";
import { ObjectId, type Db } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import type { DecodedToken } from "@/lib/models/user.model";
import type { OnSiteBranch, OnSiteBranchDisplay } from "@/lib/models/onSiteBranch.model";
import { OnSiteFlowError } from "@/lib/services/on-site-flow-error";
import { ensureBranchIndexes } from "@/lib/services/branchIndexes";
import { actorBranchId, isFirmStaff } from "@/lib/utils/on-site-roles";
import { isPincode, parsePincodes, suggestBranches } from "@/lib/utils/on-site-branch";
import { phoneMatchFilter } from "@/lib/utils/phone";
import { isFirmAdminRole } from "@/lib/auth/roles";

/**
 * On-site service centers ("branches"): the firm creates them, each gets a manager login,
 * engineers and stock of its own. See lib/models/onSiteBranch.model.ts.
 */

export type BranchActor = Pick<DecodedToken, "id" | "role" | "firmId" | "name" | "branchId">;

const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);
const ID_NONE = new ObjectId("000000000000000000000000");

function firmOf(actor: BranchActor): ObjectId {
    if (!actor.firmId || !ObjectId.isValid(actor.firmId)) throw new OnSiteFlowError("Firm information is missing.");
    return new ObjectId(actor.firmId);
}

function requireFirmAdmin(actor: BranchActor) {
    if (!isFirmAdminRole(actor.role)) throw new OnSiteFlowError("Only the firm admin can manage on-site service centers.");
}

/**
 * Resolves which center an office action is about. A branch manager is always confined to
 * their own center; firm staff must say which one (it must belong to their firm).
 */
export async function resolveActorBranch(db: Db, actor: BranchActor, requested?: unknown, opts: { requireActive?: boolean } = {}): Promise<OnSiteBranch> {
    const firmId = firmOf(actor);
    let branchId: ObjectId | null;
    if (actor.role === "branchManager") {
        branchId = actorBranchId(actor);
        if (!branchId) throw new OnSiteFlowError("Your account isn't linked to an on-site service center. Ask the firm admin.");
        if (requested && String(requested) !== branchId.toString()) throw new OnSiteFlowError("You can only work with your own service center.");
    } else if (isFirmStaff(actor.role)) {
        if (!requested || !ObjectId.isValid(String(requested))) throw new OnSiteFlowError("Choose an on-site service center.");
        branchId = new ObjectId(String(requested));
    } else {
        throw new OnSiteFlowError("You can't manage on-site service centers.");
    }
    const branch = await db.collection<OnSiteBranch>("onSiteBranches").findOne({ _id: branchId, firmId });
    if (!branch) throw new OnSiteFlowError("That on-site service center wasn't found.");
    if (opts.requireActive && branch.status !== "active") throw new OnSiteFlowError(`${branch.name} is inactive.`);
    return branch;
}

/** Where a new ticket goes: a branch manager's / engineer's own center, or (firm staff) the one they picked, if any. */
export async function resolveTicketBranch(db: Db, actor: BranchActor, requested?: unknown): Promise<OnSiteBranch | null> {
    const firmId = firmOf(actor);
    if (actor.role === "branchManager" || actor.role === "engineer") {
        const own = actorOwnBranchId(actor);
        if (!own) {
            if (actor.role === "branchManager") throw new OnSiteFlowError("Your account isn't linked to an on-site service center. Ask the firm admin.");
            return null;
        }
        const branch = await db.collection<OnSiteBranch>("onSiteBranches").findOne({ _id: own, firmId });
        if (!branch || branch.status !== "active") throw new OnSiteFlowError("Your on-site service center is inactive.");
        return branch;
    }
    if (!requested) return null;
    if (!ObjectId.isValid(String(requested))) throw new OnSiteFlowError("That on-site service center wasn't found.");
    const branch = await db.collection<OnSiteBranch>("onSiteBranches").findOne({ _id: new ObjectId(String(requested)), firmId });
    if (!branch) throw new OnSiteFlowError("That on-site service center wasn't found.");
    if (branch.status !== "active") throw new OnSiteFlowError(`${branch.name} is inactive.`);
    return branch;
}

/** An engineer's or manager's own center id from their token (re-read from the DB on every request). */
export function actorOwnBranchId(actor: Pick<DecodedToken, "branchId">): ObjectId | null {
    return actor.branchId && ObjectId.isValid(actor.branchId) ? new ObjectId(actor.branchId) : null;
}

/** Mongo filter for the engineers an actor may see / manage. Firm staff: all; a branch manager: their center's. */
export function engineerScope(actor: BranchActor): Record<string, unknown> {
    const base: Record<string, unknown> = { firmId: firmOf(actor), role: "engineer" };
    if (actor.role === "branchManager") base.branchId = actorBranchId(actor) ?? ID_NONE;
    return base;
}

function pincodesOrThrow(input: unknown): string[] {
    const { pincodes, invalid } = parsePincodes(input);
    if (invalid.length) throw new OnSiteFlowError(`These aren't valid 6-digit pincodes: ${invalid.slice(0, 5).join(", ")}.`);
    if (pincodes.length > 300) throw new OnSiteFlowError("At most 300 service pincodes can be listed.");
    return pincodes;
}

async function assertManagerUnique(db: Db, phone: string, email: string | null, exceptId?: ObjectId) {
    const or: Record<string, unknown>[] = [phoneMatchFilter(phone)];
    if (email) or.push({ email });
    const clash = await db.collection("users").findOne({ ...(exceptId ? { _id: { $ne: exceptId } } : {}), $or: or }, { projection: { _id: 1 } });
    if (clash) throw new OnSiteFlowError("A user with this phone or email already exists.");
}

export type BranchInput = {
    name?: unknown;
    code?: unknown;
    address?: unknown;
    city?: unknown;
    state?: unknown;
    pincode?: unknown;
    servicePincodes?: unknown;
    contactName?: unknown;
    contactPhone?: unknown;
    manager?: { name?: unknown; phone?: unknown; email?: unknown; password?: unknown } | null;
};

function cleanBranchFields(input: BranchInput) {
    const name = text(input.name, 80);
    if (name.length < 2) throw new OnSiteFlowError("Enter the service center's name.");
    const pincode = text(input.pincode, 6);
    if (pincode && !isPincode(pincode)) throw new OnSiteFlowError("The center's pincode must be 6 digits.");
    return {
        name,
        code: text(input.code, 10).toUpperCase() || undefined,
        address: text(input.address, 300) || undefined,
        city: text(input.city, 60) || undefined,
        state: text(input.state, 60) || undefined,
        pincode: pincode || undefined,
        servicePincodes: pincodesOrThrow(input.servicePincodes),
        contactName: text(input.contactName, 80) || undefined,
        contactPhone: text(input.contactPhone, 20) || undefined,
    };
}

export async function createBranch(actor: BranchActor, input: BranchInput) {
    requireFirmAdmin(actor);
    const firmId = firmOf(actor);
    const { db } = await connectToDatabase();
    await ensureBranchIndexes(db);

    const fields = cleanBranchFields(input);
    const dup = await db.collection("onSiteBranches").findOne({ firmId, name: { $regex: `^${fields.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } }, { projection: { _id: 1 } });
    if (dup) throw new OnSiteFlowError("A service center with this name already exists.");

    const m = input.manager ?? {};
    const managerName = text(m.name, 80);
    const managerPhone = text(m.phone, 20);
    const managerEmail = text(m.email, 120).toLowerCase() || null;
    const password = String(m.password ?? "");
    if (managerName.length < 2 || !managerPhone) throw new OnSiteFlowError("Enter the manager's name and phone number.");
    if (managerEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(managerEmail)) throw new OnSiteFlowError("Enter a valid manager email.");
    if (password.length < 6) throw new OnSiteFlowError("The manager's password must be at least 6 characters.");
    await assertManagerUnique(db, managerPhone, managerEmail);

    const now = new Date();
    const branchId = new ObjectId();
    const managerUserId = new ObjectId();
    const branch: OnSiteBranch = {
        _id: branchId,
        firmId,
        ...fields,
        managerUserId,
        status: "active",
        createdAt: now,
        updatedAt: now,
        createdByUserId: new ObjectId(actor.id),
    };
    const passwordHash = await bcrypt.hash(password, 10);
    await withLimitSlot(firmId.toString(), "branches", 1, async () => {
        await db.collection("onSiteBranches").insertOne(branch as any);
        try {
            await db.collection("users").insertOne({
                _id: managerUserId,
                name: managerName,
                phone: managerPhone,
                email: managerEmail,
                password: passwordHash,
                role: "branchManager",
                firmId,
                branchId,
                status: "active",
                permissions: [],
                createdAt: now,
                updatedAt: now,
            } as any);
        } catch (error) {
            await db.collection("onSiteBranches").deleteOne({ _id: branchId });
            throw error;
        }
    });
    return { id: branchId.toString(), managerId: managerUserId.toString() };
}

export async function updateBranch(actor: BranchActor, branchId: string, input: BranchInput & { status?: unknown }) {
    requireFirmAdmin(actor);
    const { db } = await connectToDatabase();
    const branch = await resolveActorBranch(db, actor, branchId);
    const now = new Date();
    const set: Record<string, unknown> = { updatedAt: now };

    if (input.name !== undefined || input.pincode !== undefined || input.servicePincodes !== undefined || input.address !== undefined
        || input.city !== undefined || input.state !== undefined || input.code !== undefined || input.contactName !== undefined || input.contactPhone !== undefined) {
        const fields = cleanBranchFields({ ...branch, ...Object.fromEntries(Object.entries(input).filter(([k, v]) => k !== "manager" && v !== undefined)) } as BranchInput);
        if (fields.name.toLowerCase() !== branch.name.toLowerCase()) {
            const dup = await db.collection("onSiteBranches").findOne({ firmId: branch.firmId, _id: { $ne: branch._id }, name: { $regex: `^${fields.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, $options: "i" } }, { projection: { _id: 1 } });
            if (dup) throw new OnSiteFlowError("A service center with this name already exists.");
        }
        Object.assign(set, fields);
    }

    if (input.status !== undefined && input.status !== branch.status) {
        if (input.status !== "active" && input.status !== "inactive") throw new OnSiteFlowError("Invalid status.");
        if (input.status === "inactive") {
            const open = await db.collection("onSiteRequests").countDocuments({ firmId: branch.firmId, branchId: branch._id, status: { $nin: ["closed", "cancelled"] } });
            if (open > 0) throw new OnSiteFlowError(`${branch.name} still has ${open} open ticket${open === 1 ? "" : "s"}. Reassign or close them first.`);
            const pending = await db.collection("branchTransfers").countDocuments({ firmId: branch.firmId, branchId: branch._id, status: "in_transit" });
            if (pending > 0) throw new OnSiteFlowError(`${branch.name} has stock transfers still in transit. Receive or cancel them first.`);
        }
        set.status = input.status;
        await db.collection("users").updateMany(
            { firmId: branch.firmId, branchId: branch._id, role: input.status === "inactive" ? { $in: ["branchManager", "engineer"] } : "branchManager" },
            { $set: { status: input.status, updatedAt: now } }
        );
    }

    const m = input.manager;
    if (m && typeof m === "object") {
        const userSet: Record<string, unknown> = { updatedAt: now };
        const manager = await db.collection("users").findOne({ _id: branch.managerUserId }, { projection: { phone: 1, email: 1 } });
        const name = m.name !== undefined ? text(m.name, 80) : undefined;
        const phone = m.phone !== undefined ? text(m.phone, 20) : undefined;
        const email = m.email !== undefined ? text(m.email, 120).toLowerCase() || null : undefined;
        if (name !== undefined) {
            if (name.length < 2) throw new OnSiteFlowError("Enter the manager's name.");
            userSet.name = name;
        }
        if (phone !== undefined) {
            if (!phone) throw new OnSiteFlowError("Enter the manager's phone number.");
            userSet.phone = phone;
        }
        if (email !== undefined) {
            if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new OnSiteFlowError("Enter a valid manager email.");
            userSet.email = email;
        }
        if (phone !== undefined || email !== undefined) {
            await assertManagerUnique(db, (phone ?? manager?.phone) as string, (email === undefined ? manager?.email : email) ?? null, branch.managerUserId);
        }
        const password = String(m.password ?? "");
        if (password) {
            if (password.length < 6) throw new OnSiteFlowError("The manager's password must be at least 6 characters.");
            userSet.password = await bcrypt.hash(password, 10);
        }
        if (Object.keys(userSet).length > 1) await db.collection("users").updateOne({ _id: branch.managerUserId }, { $set: userSet });
    }

    await db.collection("onSiteBranches").updateOne({ _id: branch._id }, { $set: set });
    return true;
}

/** Only a center that never did anything can be deleted; otherwise deactivate it. */
export async function deleteBranch(actor: BranchActor, branchId: string) {
    requireFirmAdmin(actor);
    const { db } = await connectToDatabase();
    const branch = await resolveActorBranch(db, actor, branchId);
    const [tickets, engineers, parts, units, transfers] = await Promise.all([
        db.collection("onSiteRequests").countDocuments({ branchId: branch._id }),
        db.collection("users").countDocuments({ branchId: branch._id, role: "engineer" }),
        db.collection("branchParts").countDocuments({ branchId: branch._id, $or: [{ goodQty: { $gt: 0 } }, { faultyQty: { $gt: 0 } }] }),
        db.collection("branchUnits").countDocuments({ branchId: branch._id, status: { $in: ["available", "faulty"] } }),
        db.collection("branchTransfers").countDocuments({ branchId: branch._id }),
    ]);
    if (tickets || engineers || parts || units || transfers) {
        throw new OnSiteFlowError(`${branch.name} has tickets, engineers, stock or transfers on record, so it can't be deleted. Mark it inactive instead.`);
    }
    await db.collection("users").deleteOne({ _id: branch.managerUserId, role: "branchManager" });
    await db.collection("branchParts").deleteMany({ branchId: branch._id });
    await db.collection("branchStockMovements").deleteMany({ branchId: branch._id });
    await db.collection("onSiteBranches").deleteOne({ _id: branch._id });
    return true;
}

/** All centers an actor can see, with the numbers shown on their cards. A manager gets only their own. */
export async function listBranches(actor: BranchActor): Promise<OnSiteBranchDisplay[]> {
    const firmId = firmOf(actor);
    if (actor.role !== "branchManager" && !isFirmStaff(actor.role)) throw new OnSiteFlowError("You can't view on-site service centers.");
    const { db } = await connectToDatabase();
    await ensureBranchIndexes(db);
    const filter: Record<string, unknown> = { firmId };
    if (actor.role === "branchManager") filter._id = actorBranchId(actor) ?? ID_NONE;
    const branches = await db.collection<OnSiteBranch>("onSiteBranches").find(filter).sort({ name: 1 }).toArray();
    if (branches.length === 0) return [];
    const ids = branches.map((b) => b._id);

    const [managers, engineerCounts, ticketCounts, partTotals, unitCounts] = await Promise.all([
        db.collection("users").find({ _id: { $in: branches.map((b) => b.managerUserId) } }, { projection: { name: 1, email: 1, phone: 1, status: 1 } }).toArray(),
        db.collection("users").aggregate([{ $match: { branchId: { $in: ids }, role: "engineer" } }, { $group: { _id: "$branchId", n: { $sum: 1 } } }]).toArray(),
        db.collection("onSiteRequests").aggregate([
            { $match: { firmId, branchId: { $in: ids } } },
            { $group: { _id: { b: "$branchId", open: { $not: [{ $in: ["$status", ["closed", "cancelled"]] }] } }, n: { $sum: 1 } } },
        ]).toArray(),
        db.collection("branchParts").aggregate([{ $match: { branchId: { $in: ids } } }, { $group: { _id: "$branchId", good: { $sum: "$goodQty" }, faulty: { $sum: "$faultyQty" } } }]).toArray(),
        db.collection("branchUnits").aggregate([{ $match: { branchId: { $in: ids }, status: { $in: ["available", "faulty"] } } }, { $group: { _id: { b: "$branchId", s: "$status" }, n: { $sum: 1 } } }]).toArray(),
    ]);
    const mgr = new Map(managers.map((m) => [m._id.toString(), m]));
    const eng = new Map(engineerCounts.map((e) => [e._id.toString(), e.n as number]));

    return branches.map((b) => {
        const id = b._id.toString();
        const m = mgr.get(b.managerUserId.toString());
        const tickets = (open: boolean) => ticketCounts.filter((t) => t._id.b.toString() === id && t._id.open === open).reduce((s, t) => s + t.n, 0);
        const parts = partTotals.find((p) => p._id.toString() === id);
        const units = (s: string) => unitCounts.find((u) => u._id.b.toString() === id && u._id.s === s)?.n ?? 0;
        return {
            id,
            name: b.name,
            code: b.code ?? null,
            address: b.address ?? null,
            city: b.city ?? null,
            state: b.state ?? null,
            pincode: b.pincode ?? null,
            servicePincodes: b.servicePincodes ?? [],
            contactName: b.contactName ?? null,
            contactPhone: b.contactPhone ?? null,
            status: b.status,
            manager: m ? { id: m._id.toString(), name: m.name, email: m.email ?? "", phone: m.phone ?? "", status: m.status } : null,
            engineerCount: eng.get(id) ?? 0,
            openTickets: tickets(true),
            closedTickets: tickets(false),
            stock: { goodParts: parts?.good ?? 0, faultyParts: parts?.faulty ?? 0, availableUnits: units("available"), faultyUnits: units("faulty") },
            createdAt: b.createdAt.toISOString(),
        };
    });
}

/** Light list for pickers (assign / create ticket / stock filters), with an optional pincode-based suggestion. */
export async function branchOptions(actor: BranchActor, pincode?: unknown) {
    const firmId = firmOf(actor);
    const { db } = await connectToDatabase();
    const filter: Record<string, unknown> = { firmId, status: "active" };
    if (actor.role === "branchManager") filter._id = actorBranchId(actor) ?? ID_NONE;
    const rows = await db.collection<OnSiteBranch>("onSiteBranches").find(filter).sort({ name: 1 }).toArray();
    const branches = rows.map((b) => ({ id: b._id.toString(), name: b.name, code: b.code ?? null, pincode: b.pincode ?? null, city: b.city ?? null, servicePincodes: b.servicePincodes ?? [], status: b.status }));
    const suggestions = suggestBranches(branches, pincode);
    return { branches, suggestions };
}
