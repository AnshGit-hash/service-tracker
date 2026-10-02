import { ObjectId, type Db } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import type {
    BranchMovementType,
    BranchPart,
    BranchStockMovement,
    BranchUnit,
} from "@/lib/models/branchStock.model";
import type { PartFaultyCollected, PartIssuedFromStock } from "@/lib/models/onSiteRequest.model";
import { OnSiteFlowError } from "@/lib/services/on-site-flow-error";
import { ensureBranchIndexes } from "@/lib/services/branchIndexes";
import { resolveActorBranch, type BranchActor } from "@/lib/services/onSiteBranch.service";
import { cleanPartName, partNameKey } from "@/lib/utils/on-site-branch";
import { markBranchUnitUsedOnFirmStock } from "@/lib/services/replacementStock.service";

/**
 * Stock of an on-site service center: quantity-based spare parts (good / faulty) and
 * serial-based units used for DOA replacements. Every change leaves a movement row.
 * Counters only ever change through guarded atomic updates, so two people can never issue the same part.
 */

type Who = { id: string; name: string };
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const MAX_QTY = 100000;

function qty(value: unknown, label = "Quantity"): number {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > MAX_QTY) throw new OnSiteFlowError(`${label} must be a whole number from 1 to ${MAX_QTY}.`);
    return n;
}

export async function recordMovement(db: Db, m: Omit<BranchStockMovement, "_id" | "createdAt" | "byUserId" | "byName"> & { by: Who }) {
    const { by, ...rest } = m;
    await db.collection<BranchStockMovement>("branchStockMovements").insertOne({
        ...rest,
        byUserId: new ObjectId(by.id),
        byName: by.name,
        createdAt: new Date(),
    } as BranchStockMovement);
}

/** Adds quantity to a part (creating it if the center has never stocked it). */
export async function incrementPart(
    db: Db,
    p: { firmId: ObjectId; branchId: ObjectId; name: string; good?: number; faulty?: number }
): Promise<BranchPart> {
    const name = cleanPartName(p.name);
    const nameKey = partNameKey(name);
    const now = new Date();
    const result = await db.collection<BranchPart>("branchParts").findOneAndUpdate(
        { branchId: p.branchId, nameKey },
        {
            $setOnInsert: { firmId: p.firmId, branchId: p.branchId, name, nameKey, lowStockAt: null, createdAt: now },
            $inc: { goodQty: p.good ?? 0, faultyQty: p.faulty ?? 0 },
            $set: { updatedAt: now },
        },
        { upsert: true, returnDocument: "after" }
    );
    return result as BranchPart;
}

/* ------------------------------------------------------------------ */
/* Parts                                                               */
/* ------------------------------------------------------------------ */

export async function listBranchParts(actor: BranchActor, branchId?: string) {
    const { db } = await connectToDatabase();
    await ensureBranchIndexes(db);
    const branch = await resolveActorBranch(db, actor, branchId);
    const parts = await db.collection<BranchPart>("branchParts").find({ branchId: branch._id }).sort({ name: 1 }).toArray();
    return parts.map((p) => ({
        id: p._id.toString(),
        name: p.name,
        sku: p.sku ?? null,
        goodQty: p.goodQty,
        faultyQty: p.faultyQty,
        lowStockAt: p.lowStockAt ?? null,
        lowStock: p.lowStockAt != null && p.goodQty <= p.lowStockAt,
        updatedAt: p.updatedAt.toISOString(),
    }));
}

export type AddPartInput = { name?: unknown; goodQty?: unknown; faultyQty?: unknown; sku?: unknown; lowStockAt?: unknown; note?: unknown };

/** Adds stock the center bought / got locally. Stock from the firm arrives through a transfer instead. */
export async function addBranchPart(actor: BranchActor, branchId: string | undefined, input: AddPartInput) {
    const { db } = await connectToDatabase();
    await ensureBranchIndexes(db);
    const branch = await resolveActorBranch(db, actor, branchId, { requireActive: true });
    const name = cleanPartName(input.name);
    if (name.length < 2) throw new OnSiteFlowError("Enter the part's name.");
    const good = input.goodQty === undefined || input.goodQty === "" ? 0 : Number(input.goodQty);
    const faulty = input.faultyQty === undefined || input.faultyQty === "" ? 0 : Number(input.faultyQty);
    if (![good, faulty].every((n) => Number.isInteger(n) && n >= 0 && n <= MAX_QTY)) throw new OnSiteFlowError("Quantities must be whole numbers.");

    const part = await incrementPart(db, { firmId: branch.firmId, branchId: branch._id, name, good, faulty });
    const set: Record<string, unknown> = {};
    const sku = String(input.sku ?? "").trim().slice(0, 40);
    if (input.sku !== undefined) set.sku = sku || undefined;
    if (input.lowStockAt !== undefined && input.lowStockAt !== "") {
        const n = Number(input.lowStockAt);
        if (!Number.isInteger(n) || n < 0) throw new OnSiteFlowError("The low-stock level must be a whole number.");
        set.lowStockAt = n;
    }
    if (Object.keys(set).length) {
        await db.collection("branchParts").updateOne({ _id: part._id }, { $set: set });
    }
    const by = { id: actor.id, name: actor.name };
    if (good || faulty) {
        await recordMovement(db, {
            firmId: branch.firmId, branchId: branch._id, kind: "part", refId: part._id, name: part.name,
            type: "added", goodDelta: good, faultyDelta: faulty, note: String(input.note ?? "").trim().slice(0, 200) || undefined, by,
        });
    }
    return { id: part._id.toString() };
}

export type AdjustPartInput = { goodDelta?: unknown; faultyDelta?: unknown; note?: unknown };

/** A manual correction (stock count, breakage...). A note is required so the trail makes sense. */
export async function adjustBranchPart(actor: BranchActor, branchId: string | undefined, partId: string, input: AdjustPartInput) {
    const { db } = await connectToDatabase();
    const branch = await resolveActorBranch(db, actor, branchId, { requireActive: true });
    if (!ObjectId.isValid(partId)) throw new OnSiteFlowError("That part wasn't found.");
    const good = Number(input.goodDelta ?? 0);
    const faulty = Number(input.faultyDelta ?? 0);
    if (![good, faulty].every((n) => Number.isInteger(n) && Math.abs(n) <= MAX_QTY) || (good === 0 && faulty === 0)) {
        throw new OnSiteFlowError("Enter how much to add or remove.");
    }
    const note = String(input.note ?? "").trim().slice(0, 200);
    if (note.length < 3) throw new OnSiteFlowError("Say why the stock is being adjusted.");

    const filter: Record<string, unknown> = { _id: new ObjectId(partId), branchId: branch._id };
    if (good < 0) filter.goodQty = { $gte: -good };
    if (faulty < 0) filter.faultyQty = { $gte: -faulty };
    const part = await db.collection<BranchPart>("branchParts").findOneAndUpdate(
        filter,
        { $inc: { goodQty: good, faultyQty: faulty }, $set: { updatedAt: new Date() } },
        { returnDocument: "after" }
    );
    if (!part) throw new OnSiteFlowError("That part wasn't found, or there isn't enough stock to remove.");
    await recordMovement(db, {
        firmId: branch.firmId, branchId: branch._id, kind: "part", refId: part._id, name: part.name,
        type: "adjusted", goodDelta: good, faultyDelta: faulty, note, by: { id: actor.id, name: actor.name },
    });
    return { goodQty: part.goodQty, faultyQty: part.faultyQty };
}

export async function updateBranchPart(actor: BranchActor, branchId: string | undefined, partId: string, input: { sku?: unknown; lowStockAt?: unknown }) {
    const { db } = await connectToDatabase();
    const branch = await resolveActorBranch(db, actor, branchId);
    if (!ObjectId.isValid(partId)) throw new OnSiteFlowError("That part wasn't found.");
    const set: Record<string, unknown> = { updatedAt: new Date() };
    if (input.sku !== undefined) set.sku = String(input.sku ?? "").trim().slice(0, 40) || null;
    if (input.lowStockAt !== undefined) {
        if (input.lowStockAt === null || input.lowStockAt === "") set.lowStockAt = null;
        else {
            const n = Number(input.lowStockAt);
            if (!Number.isInteger(n) || n < 0) throw new OnSiteFlowError("The low-stock level must be a whole number.");
            set.lowStockAt = n;
        }
    }
    const res = await db.collection("branchParts").updateOne({ _id: new ObjectId(partId), branchId: branch._id }, { $set: set });
    if (res.matchedCount === 0) throw new OnSiteFlowError("That part wasn't found.");
    return true;
}

export async function deleteBranchPart(actor: BranchActor, branchId: string | undefined, partId: string) {
    const { db } = await connectToDatabase();
    const branch = await resolveActorBranch(db, actor, branchId);
    if (!ObjectId.isValid(partId)) throw new OnSiteFlowError("That part wasn't found.");
    const res = await db.collection("branchParts").deleteOne({ _id: new ObjectId(partId), branchId: branch._id, goodQty: 0, faultyQty: 0 });
    if (res.deletedCount === 0) throw new OnSiteFlowError("Only a part with no stock left (good or faulty) can be removed.");
    return true;
}

/* ------------------------------------------------------------------ */
/* Issuing to / taking back from tickets                               */
/* ------------------------------------------------------------------ */

export type IssueItemInput = { partId: unknown; quantity: unknown };

/**
 * Takes parts out of the center's good stock for a ticket. All-or-nothing: if any line
 * can't be covered, what was already taken is put back.
 */
export async function issuePartsFromBranchStock(
    db: Db,
    p: { firmId: ObjectId; branchId: ObjectId; items: IssueItemInput[]; request: { _id: ObjectId; ticketId: string }; by: Who }
): Promise<PartIssuedFromStock> {
    if (!Array.isArray(p.items) || p.items.length === 0) throw new OnSiteFlowError("Choose the parts to issue from stock.");
    const merged = new Map<string, number>();
    for (const item of p.items) {
        if (!ObjectId.isValid(String(item.partId))) throw new OnSiteFlowError("One of the chosen parts wasn't found.");
        const id = String(item.partId);
        merged.set(id, (merged.get(id) ?? 0) + qty(item.quantity));
    }

    const taken: { partId: ObjectId; name: string; quantity: number }[] = [];
    const parts = db.collection<BranchPart>("branchParts");
    try {
        for (const [id, quantity] of merged) {
            const part = await parts.findOneAndUpdate(
                { _id: new ObjectId(id), branchId: p.branchId, goodQty: { $gte: quantity } },
                { $inc: { goodQty: -quantity }, $set: { updatedAt: new Date() } },
                { returnDocument: "after" }
            );
            if (!part) {
                const current = await parts.findOne({ _id: new ObjectId(id), branchId: p.branchId });
                throw new OnSiteFlowError(
                    current ? `Only ${current.goodQty} of "${current.name}" ${current.goodQty === 1 ? "is" : "are"} in stock.` : "One of the chosen parts is not in this center's stock."
                );
            }
            taken.push({ partId: part._id, name: part.name, quantity });
        }
    } catch (error) {
        for (const t of taken) await parts.updateOne({ _id: t.partId }, { $inc: { goodQty: t.quantity }, $set: { updatedAt: new Date() } });
        throw error;
    }

    for (const t of taken) {
        await recordMovement(db, {
            firmId: p.firmId, branchId: p.branchId, kind: "part", refId: t.partId, name: t.name,
            type: "issued", goodDelta: -t.quantity, faultyDelta: 0, onSiteRequestId: p.request._id, ticketId: p.request.ticketId, by: p.by,
        });
    }
    return { branchId: p.branchId, items: taken, issuedAt: new Date(), issuedByUserId: new ObjectId(p.by.id) };
}

/** Parts that were issued but never reached the customer (request cancelled before receipt) go back on the shelf. */
export async function restockIssuedParts(db: Db, p: { firmId: ObjectId; issued: PartIssuedFromStock; request: { _id: ObjectId; ticketId: string }; by: Who }) {
    for (const item of p.issued.items) {
        const part = await incrementPart(db, { firmId: p.firmId, branchId: p.issued.branchId, name: item.name, good: item.quantity });
        await recordMovement(db, {
            firmId: p.firmId, branchId: p.issued.branchId, kind: "part", refId: part._id, name: item.name,
            type: "restocked", goodDelta: item.quantity, faultyDelta: 0, onSiteRequestId: p.request._id, ticketId: p.request.ticketId,
            note: "Request cancelled before the engineer received the parts.", by: p.by,
        });
    }
}

/** The parts the engineer replaced come back as faulty stock when the job closes. */
export async function collectFaultyParts(db: Db, p: { firmId: ObjectId; issued: PartIssuedFromStock; request: { _id: ObjectId; ticketId: string }; by: Who }): Promise<PartFaultyCollected> {
    const items: PartFaultyCollected["items"] = [];
    for (const item of p.issued.items) {
        const part = await incrementPart(db, { firmId: p.firmId, branchId: p.issued.branchId, name: item.name, faulty: item.quantity });
        items.push({ partId: part._id, name: item.name, quantity: item.quantity });
        await recordMovement(db, {
            firmId: p.firmId, branchId: p.issued.branchId, kind: "part", refId: part._id, name: item.name,
            type: "faulty_collected", goodDelta: 0, faultyDelta: item.quantity, onSiteRequestId: p.request._id, ticketId: p.request.ticketId, by: p.by,
        });
    }
    return { items, collectedAt: new Date(), collectedByUserId: new ObjectId(p.by.id) };
}

/** For the dispatch screen: this center's parts that are in stock, with a best guess for each requested item. */
export async function stockOptionsForRequest(branchId: ObjectId, requested: { name: string; quantity: number }[]) {
    const { db } = await connectToDatabase();
    const parts = await db.collection<BranchPart>("branchParts").find({ branchId }).sort({ name: 1 }).toArray();
    const inStock = parts.filter((p) => p.goodQty > 0);
    return {
        parts: inStock.map((p) => ({ id: p._id.toString(), name: p.name, goodQty: p.goodQty })),
        suggestions: requested.map((r) => {
            const key = partNameKey(r.name);
            const exact = inStock.find((p) => p.nameKey === key) ?? inStock.find((p) => key && (p.nameKey.includes(key) || key.includes(p.nameKey)));
            return { requestedName: r.name, quantity: r.quantity, partId: exact ? exact._id.toString() : null, enough: exact ? exact.goodQty >= r.quantity : false };
        }),
    };
}

/* ------------------------------------------------------------------ */
/* Units (DOA replacements)                                            */
/* ------------------------------------------------------------------ */

export async function listBranchUnits(actor: BranchActor, branchId?: string, status?: string) {
    const { db } = await connectToDatabase();
    await ensureBranchIndexes(db);
    const branch = await resolveActorBranch(db, actor, branchId);
    const filter: Record<string, unknown> = { branchId: branch._id };
    if (status && ["available", "used", "faulty", "returned"].includes(status)) filter.status = status;
    const rows = await db.collection("branchUnits").aggregate([
        { $match: filter },
        { $sort: { status: 1, productName: 1, serialNumber: 1 } },
        { $limit: 1000 },
        { $lookup: { from: "onSiteRequests", localField: "usedInOnSiteRequestId", foreignField: "_id", as: "useReq", pipeline: [{ $project: { ticketId: 1 } }] } },
        { $lookup: { from: "onSiteRequests", localField: "faultyFromOnSiteRequestId", foreignField: "_id", as: "faultyReq", pipeline: [{ $project: { ticketId: 1 } }] } },
        { $lookup: { from: "branchTransfers", localField: "outboundTransferId", foreignField: "_id", as: "outTransfer", pipeline: [{ $project: { transferNo: 1 } }] } },
    ]).toArray();
    return rows.map((u: any) => ({
        id: u._id.toString(),
        productName: u.productName,
        modelNo: u.modelNo ?? "",
        companyName: u.companyName ?? "",
        serialNumber: u.serialNumber,
        status: u.status as BranchUnit["status"],
        usedInTicket: u.useReq?.[0]?.ticketId ?? null,
        usedByCustomerName: u.usedByCustomerName ?? null,
        faultyFromTicket: u.faultyReq?.[0]?.ticketId ?? null,
        returnedOnTransfer: u.outTransfer?.[0]?.transferNo ?? null,
        addedAt: u.addedAt.toISOString(),
    }));
}

/** Units on the shelf that could be promised to a DOA (used by the approve step). */
export async function availableBranchUnits(db: Db, branchId: ObjectId, firmId: ObjectId) {
    const rows = await db.collection<BranchUnit>("branchUnits").find({ branchId, firmId, status: "available" }).sort({ productName: 1, serialNumber: 1 }).toArray();
    return rows.map((u) => ({
        id: u._id.toString(),
        productName: u.productName,
        modelNo: u.modelNo ?? "",
        companyName: u.companyName ?? "",
        serialNumber: u.serialNumber,
    }));
}

export type AddUnitInput = { productName?: unknown; modelNo?: unknown; companyName?: unknown; serialNumber?: unknown; productId?: unknown };

/** A unit the center holds that wasn't transferred from the firm (e.g. bought locally). */
export async function addBranchUnit(actor: BranchActor, branchId: string | undefined, input: AddUnitInput) {
    const { db } = await connectToDatabase();
    await ensureBranchIndexes(db);
    const branch = await resolveActorBranch(db, actor, branchId, { requireActive: true });
    const productName = String(input.productName ?? "").trim().slice(0, 120);
    const serial = String(input.serialNumber ?? "").trim().slice(0, 60);
    if (!productName) throw new OnSiteFlowError("Enter the product name.");
    if (!serial) throw new OnSiteFlowError("Enter the unit's serial number.");

    const serialMatch = { $regex: `^\\s*${escapeRegex(serial)}\\s*$`, $options: "i" };
    const [inFirmStock, inBranch] = await Promise.all([
        db.collection("replacementStock").findOne({ firmId: branch.firmId, serialNumber: serialMatch, status: { $in: ["available", "unrepaired"] } }, { projection: { _id: 1 } }),
        db.collection("branchUnits").findOne({ firmId: branch.firmId, serialNumber: serialMatch, status: { $in: ["available", "faulty"] } }, { projection: { _id: 1 } }),
    ]);
    if (inFirmStock) throw new OnSiteFlowError("That serial is in the firm's replacement stock. Ask the firm to transfer it to this center instead.");
    if (inBranch) throw new OnSiteFlowError("That serial is already in a service center's stock.");

    const now = new Date();
    const unit: Omit<BranchUnit, "_id"> = {
        firmId: branch.firmId,
        branchId: branch._id,
        productId: ObjectId.isValid(String(input.productId ?? "")) ? new ObjectId(String(input.productId)) : null,
        productName,
        modelNo: String(input.modelNo ?? "").trim().slice(0, 60),
        companyName: String(input.companyName ?? "").trim().slice(0, 80),
        serialNumber: serial,
        status: "available",
        addedAt: now,
        addedByUserId: new ObjectId(actor.id),
        updatedAt: now,
    };
    const res = await db.collection("branchUnits").insertOne(unit as any);
    await recordMovement(db, {
        firmId: branch.firmId, branchId: branch._id, kind: "unit", refId: res.insertedId, name: productName, serialNumber: serial,
        type: "added", goodDelta: 1, faultyDelta: 0, by: { id: actor.id, name: actor.name },
    });
    return { id: res.insertedId.toString() };
}

/** Removes a unit entered by mistake: only an untouched, available one that never came from a transfer. */
export async function deleteBranchUnit(actor: BranchActor, branchId: string | undefined, unitId: string) {
    const { db } = await connectToDatabase();
    const branch = await resolveActorBranch(db, actor, branchId);
    if (!ObjectId.isValid(unitId)) throw new OnSiteFlowError("That unit wasn't found.");
    const res = await db.collection("branchUnits").deleteOne({
        _id: new ObjectId(unitId), branchId: branch._id, status: "available", inboundTransferId: { $in: [null, undefined] },
    });
    if (res.deletedCount === 0) throw new OnSiteFlowError("Only a unit added by hand and still on the shelf can be removed.");
    return true;
}

/** Atomically sets a unit aside for a ticket. Null when it's gone (taken, used or not this center's). */
export async function reserveBranchUnit(
    db: Db,
    p: { unitId: string; firmId: ObjectId; branchId: ObjectId; request: { _id: ObjectId; ticketId: string }; originalSerialNumber: string; customerName: string; by: Who }
): Promise<BranchUnit | null> {
    if (!ObjectId.isValid(p.unitId)) return null;
    const unit = await db.collection<BranchUnit>("branchUnits").findOneAndUpdate(
        { _id: new ObjectId(p.unitId), firmId: p.firmId, branchId: p.branchId, status: "available" },
        { $set: { status: "used", usedAt: new Date(), usedInOnSiteRequestId: p.request._id, usedByCustomerName: p.customerName, updatedAt: new Date() } },
        { returnDocument: "after" }
    );
    if (!unit) return null;
    await recordMovement(db, {
        firmId: p.firmId, branchId: p.branchId, kind: "unit", refId: unit._id, name: unit.productName, serialNumber: unit.serialNumber,
        type: "unit_reserved", goodDelta: -1, faultyDelta: 0, onSiteRequestId: p.request._id, ticketId: p.request.ticketId, by: p.by,
    });
    if (unit.firmStockItemId) {
        await markBranchUnitUsedOnFirmStock(unit.firmStockItemId, p.firmId, { onSiteRequestId: p.request._id, customerName: p.customerName });
    }
    return unit;
}

/** The DOA was called off: the unit goes back on the shelf. */
export async function releaseBranchUnit(db: Db, p: { unitId: ObjectId; branchId: ObjectId; request: { _id: ObjectId; ticketId: string }; by: Who }) {
    const unit = await db.collection<BranchUnit>("branchUnits").findOneAndUpdate(
        { _id: p.unitId, branchId: p.branchId, status: "used", usedInOnSiteRequestId: p.request._id },
        { $set: { status: "available", updatedAt: new Date() }, $unset: { usedAt: "", usedInOnSiteRequestId: "", usedByCustomerName: "" } },
        { returnDocument: "after" }
    );
    if (!unit) return false;
    await recordMovement(db, {
        firmId: unit.firmId, branchId: p.branchId, kind: "unit", refId: unit._id, name: unit.productName, serialNumber: unit.serialNumber,
        type: "unit_released", goodDelta: 1, faultyDelta: 0, onSiteRequestId: p.request._id, ticketId: p.request.ticketId, by: p.by,
    });
    if (unit.firmStockItemId) await markBranchUnitUsedOnFirmStock(unit.firmStockItemId, unit.firmId, null);
    return true;
}

/** The dead unit taken back from a DOA becomes the center's faulty stock. False if that serial can't be recorded. */
export async function stockFaultyUnitAtBranch(
    db: Db,
    p: { firmId: ObjectId; branchId: ObjectId; request: { _id: ObjectId; ticketId: string }; serialNumber: string; productName: string; modelNo?: string; by: Who }
): Promise<boolean> {
    const serial = p.serialNumber.trim();
    if (!serial) return false;
    const units = db.collection<BranchUnit>("branchUnits");
    const existing = await units.findOne({ firmId: p.firmId, serialNumber: { $regex: `^\\s*${escapeRegex(serial)}\\s*$`, $options: "i" }, status: { $in: ["used", "returned", "faulty", "available"] } });
    const now = new Date();
    let unitId: ObjectId;
    let name = p.productName;
    if (existing) {
        if (existing.status === "available") return false;
        if (existing.status === "faulty" && existing.branchId.equals(p.branchId)) return true;
        await units.updateOne(
            { _id: existing._id },
            {
                $set: { status: "faulty", branchId: p.branchId, faultyFromOnSiteRequestId: p.request._id, updatedAt: now },
                $unset: { usedAt: "", usedInOnSiteRequestId: "", usedByCustomerName: "", outboundTransferId: "" },
            }
        );
        unitId = existing._id;
        name = existing.productName;
    } else {
        const res = await units.insertOne({
            firmId: p.firmId, branchId: p.branchId, productId: null, productName: p.productName, modelNo: p.modelNo ?? "", companyName: "",
            serialNumber: serial, status: "faulty", faultyFromOnSiteRequestId: p.request._id, addedAt: now, addedByUserId: new ObjectId(p.by.id), updatedAt: now,
        } as any);
        unitId = res.insertedId;
    }
    await recordMovement(db, {
        firmId: p.firmId, branchId: p.branchId, kind: "unit", refId: unitId, name, serialNumber: serial,
        type: "unit_faulty", goodDelta: 0, faultyDelta: 1, onSiteRequestId: p.request._id, ticketId: p.request.ticketId, by: p.by,
    });
    return true;
}

/* ------------------------------------------------------------------ */
/* History                                                             */
/* ------------------------------------------------------------------ */

export async function listBranchMovements(actor: BranchActor, branchId: string | undefined, opts: { limit?: number; before?: string; type?: string } = {}) {
    const { db } = await connectToDatabase();
    const branch = await resolveActorBranch(db, actor, branchId);
    const limit = Math.min(Math.max(Math.trunc(opts.limit || 50), 1), 200);
    const filter: Record<string, unknown> = { branchId: branch._id };
    if (opts.type) filter.type = opts.type as BranchMovementType;
    if (opts.before) {
        const d = new Date(opts.before);
        if (!Number.isNaN(d.getTime())) filter.createdAt = { $lt: d };
    }
    const rows = await db.collection<BranchStockMovement>("branchStockMovements").find(filter).sort({ createdAt: -1 }).limit(limit).toArray();
    return rows.map((m) => ({
        id: m._id.toString(),
        kind: m.kind,
        name: m.name,
        serialNumber: m.serialNumber ?? null,
        type: m.type,
        goodDelta: m.goodDelta,
        faultyDelta: m.faultyDelta,
        ticketId: m.ticketId ?? null,
        note: m.note ?? null,
        byName: m.byName,
        createdAt: m.createdAt.toISOString(),
    }));
}
