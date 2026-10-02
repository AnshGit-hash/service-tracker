import { ObjectId, type Db } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import type { OnSiteBranch } from "@/lib/models/onSiteBranch.model";
import type { BranchPart, BranchTransfer, BranchTransferItem, BranchUnit } from "@/lib/models/branchStock.model";
import type { ReplacementStockItem } from "@/lib/models/replacementStock.model";
import { OnSiteFlowError } from "@/lib/services/on-site-flow-error";
import { ensureBranchIndexes } from "@/lib/services/branchIndexes";
import { resolveActorBranch, type BranchActor } from "@/lib/services/onSiteBranch.service";
import { incrementPart, recordMovement } from "@/lib/services/branchStock.service";
import {
    releaseReplacementStockFromBranch,
    reserveReplacementStockForBranch,
    stockUnitBackFromOnSite,
} from "@/lib/services/replacementStock.service";
import { notifyBranchTransferCancelled, notifyBranchTransferReceived, notifyBranchTransferSent } from "@/lib/services/notification-events";
import { actorBranchId, isFirmStaff } from "@/lib/utils/on-site-roles";
import { cleanPartName, partNameKey } from "@/lib/utils/on-site-branch";

/**
 * Stock moving between the firm and an on-site service center, with a transfer number like a challan:
 *   to_branch  the firm sends spare parts and replacement units to a center
 *   to_firm    the center sends faulty parts / dead units (or surplus good stock) back
 * Stock leaves the sender the moment the transfer is created and reaches the receiver only when they
 * confirm it, so nothing is ever counted twice or lost while "in transit".
 */

const MAX_ITEMS = 200;
const MAX_QTY = 100000;
const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

function firmOf(actor: BranchActor): ObjectId {
    if (!actor.firmId || !ObjectId.isValid(actor.firmId)) throw new OnSiteFlowError("Firm information is missing.");
    return new ObjectId(actor.firmId);
}

function qtyOf(v: unknown): number {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > MAX_QTY) throw new OnSiteFlowError(`Quantity must be a whole number from 1 to ${MAX_QTY}.`);
    return n;
}

async function nextTransferNo(db: Db, firmId: ObjectId): Promise<string> {
    const year = new Date().getFullYear();
    const counter = await db.collection<{ _id: string; sequenceValue: number }>("counters").findOneAndUpdate(
        { _id: `branch-transfer:${firmId}:${year}` },
        { $inc: { sequenceValue: 1 }, $setOnInsert: { createdAt: new Date() }, $set: { updatedAt: new Date() } },
        { upsert: true, returnDocument: "after" }
    );
    return `BT-${year}-${String(counter?.sequenceValue ?? 1).padStart(4, "0")}`;
}

function shipping(input: { note?: unknown; carrier?: unknown; trackingNo?: unknown }) {
    return {
        note: text(input.note, 300) || undefined,
        carrier: text(input.carrier, 80) || undefined,
        trackingNo: text(input.trackingNo, 60) || undefined,
    };
}

/* ------------------------------------------------------------------ */
/* Firm -> center                                                      */
/* ------------------------------------------------------------------ */

export type TransferToBranchInput = {
    branchId?: unknown;
    /** replacementStock ids of the available units to send. */
    unitIds?: unknown;
    /** Free-text spare parts the firm is sending. */
    parts?: unknown;
    note?: unknown;
    carrier?: unknown;
    trackingNo?: unknown;
};

export async function createTransferToBranch(actor: BranchActor, input: TransferToBranchInput) {
    if (!isFirmStaff(actor.role)) throw new OnSiteFlowError("Only the firm can send stock to a service center.");
    const firmId = firmOf(actor);
    const { db } = await connectToDatabase();
    await ensureBranchIndexes(db);
    const branch = await resolveActorBranch(db, actor, input.branchId, { requireActive: true });

    const items: BranchTransferItem[] = [];

    const partLines = Array.isArray(input.parts) ? input.parts : [];
    const merged = new Map<string, { name: string; quantity: number }>();
    for (const line of partLines as { name?: unknown; quantity?: unknown }[]) {
        const name = cleanPartName(line?.name);
        if (name.length < 2) throw new OnSiteFlowError("Every part needs a name.");
        const key = partNameKey(name);
        const prev = merged.get(key);
        merged.set(key, { name: prev?.name ?? name, quantity: (prev?.quantity ?? 0) + qtyOf(line?.quantity) });
    }
    for (const part of merged.values()) items.push({ kind: "part", name: part.name, quantity: part.quantity, condition: "good" });

    const unitIds = Array.isArray(input.unitIds) ? [...new Set(input.unitIds.map(String))] : [];
    if (unitIds.some((id) => !ObjectId.isValid(id))) throw new OnSiteFlowError("One of the chosen units wasn't found.");
    const units = unitIds.length
        ? await db.collection<ReplacementStockItem>("replacementStock").find({ _id: { $in: unitIds.map((id) => new ObjectId(id)) }, firmId }).toArray()
        : [];
    if (units.length !== unitIds.length) throw new OnSiteFlowError("One of the chosen units wasn't found.");
    for (const u of units) {
        if (u.status !== "available" || u.currentChallanId) throw new OnSiteFlowError(`${u.serialNumber} isn't available to send.`);
        items.push({
            kind: "unit", name: u.productName, serialNumber: u.serialNumber, productId: u.productId, modelNo: u.modelNo,
            companyName: u.companyName, unitId: u._id, condition: "good",
        });
    }

    if (items.length === 0) throw new OnSiteFlowError("Add at least one part or unit to send.");
    if (items.length > MAX_ITEMS) throw new OnSiteFlowError(`A transfer can carry at most ${MAX_ITEMS} lines.`);

    const now = new Date();
    const transfer: BranchTransfer = {
        _id: new ObjectId(),
        firmId,
        branchId: branch._id,
        direction: "to_branch",
        transferNo: await nextTransferNo(db, firmId),
        status: "in_transit",
        items,
        ...shipping(input),
        createdByUserId: new ObjectId(actor.id),
        createdByName: actor.name,
        createdAt: now,
        updatedAt: now,
    };
    await db.collection<BranchTransfer>("branchTransfers").insertOne(transfer);

    const reserved: ObjectId[] = [];
    try {
        for (const u of units) {
            const got = await reserveReplacementStockForBranch({ stockItemId: u._id, firmId, branchId: branch._id, transferId: transfer._id });
            if (!got) throw new OnSiteFlowError(`${u.serialNumber} was just taken and can't be sent.`);
            reserved.push(u._id);
        }
    } catch (error) {
        for (const id of reserved) await releaseReplacementStockFromBranch(id, firmId, transfer._id);
        await db.collection("branchTransfers").deleteOne({ _id: transfer._id });
        throw error;
    }

    await notifyBranchTransferSent(transfer, actor.id, branch.name);
    return { id: transfer._id.toString(), transferNo: transfer.transferNo };
}

/* ------------------------------------------------------------------ */
/* Center -> firm                                                      */
/* ------------------------------------------------------------------ */

export type TransferToFirmInput = {
    /** BranchUnit ids: a faulty unit goes back as faulty, an available one as surplus good stock. */
    unitIds?: unknown;
    parts?: unknown;
    note?: unknown;
    carrier?: unknown;
    trackingNo?: unknown;
};

export async function createTransferToFirm(actor: BranchActor, input: TransferToFirmInput) {
    if (actor.role !== "branchManager") throw new OnSiteFlowError("Only a service center can return stock to the firm.");
    const firmId = firmOf(actor);
    const { db } = await connectToDatabase();
    await ensureBranchIndexes(db);
    const branch = await resolveActorBranch(db, actor);

    const items: BranchTransferItem[] = [];
    const partLines: { partId: ObjectId; name: string; quantity: number; condition: "good" | "faulty" }[] = [];
    const seen = new Set<string>();
    for (const line of (Array.isArray(input.parts) ? input.parts : []) as { partId?: unknown; quantity?: unknown; condition?: unknown }[]) {
        const partId = String(line?.partId ?? "");
        if (!ObjectId.isValid(partId)) throw new OnSiteFlowError("One of the chosen parts wasn't found.");
        const condition = line?.condition === "good" ? "good" : "faulty";
        if (seen.has(`${partId}:${condition}`)) throw new OnSiteFlowError("A part is listed twice. Combine the quantities.");
        seen.add(`${partId}:${condition}`);
        partLines.push({ partId: new ObjectId(partId), name: "", quantity: qtyOf(line?.quantity), condition });
    }

    const unitIds = Array.isArray(input.unitIds) ? [...new Set(input.unitIds.map(String))] : [];
    if (unitIds.some((id) => !ObjectId.isValid(id))) throw new OnSiteFlowError("One of the chosen units wasn't found.");
    const units = unitIds.length
        ? await db.collection<BranchUnit>("branchUnits").find({ _id: { $in: unitIds.map((id) => new ObjectId(id)) }, branchId: branch._id }).toArray()
        : [];
    if (units.length !== unitIds.length) throw new OnSiteFlowError("One of the chosen units wasn't found.");
    for (const u of units) {
        if (u.status !== "faulty" && u.status !== "available") throw new OnSiteFlowError(`${u.serialNumber} can't be returned right now.`);
    }

    if (partLines.length + units.length === 0) throw new OnSiteFlowError("Choose at least one part or unit to send back.");
    if (partLines.length + units.length > MAX_ITEMS) throw new OnSiteFlowError(`A transfer can carry at most ${MAX_ITEMS} lines.`);

    const now = new Date();
    const transferId = new ObjectId();
    const by = { id: actor.id, name: actor.name };
    const takenParts: typeof partLines = [];
    const takenUnits: BranchUnit[] = [];
    const parts = db.collection<BranchPart>("branchParts");

    try {
        for (const line of partLines) {
            const field = line.condition === "faulty" ? "faultyQty" : "goodQty";
            const part = await parts.findOneAndUpdate(
                { _id: line.partId, branchId: branch._id, [field]: { $gte: line.quantity } },
                { $inc: { [field]: -line.quantity }, $set: { updatedAt: now } },
                { returnDocument: "after" }
            );
            if (!part) {
                const current = await parts.findOne({ _id: line.partId, branchId: branch._id });
                throw new OnSiteFlowError(
                    current
                        ? `Only ${line.condition === "faulty" ? current.faultyQty : current.goodQty} ${line.condition} "${current.name}" in stock.`
                        : "One of the chosen parts wasn't found."
                );
            }
            line.name = part.name;
            takenParts.push(line);
        }
        for (const u of units) {
            const got = await db.collection<BranchUnit>("branchUnits").findOneAndUpdate(
                { _id: u._id, branchId: branch._id, status: u.status },
                { $set: { status: "returned", outboundTransferId: transferId, updatedAt: now } },
                { returnDocument: "after" }
            );
            if (!got) throw new OnSiteFlowError(`${u.serialNumber} changed while you were working. Try again.`);
            takenUnits.push(u);
        }
    } catch (error) {
        for (const l of takenParts) {
            await parts.updateOne({ _id: l.partId }, { $inc: { [l.condition === "faulty" ? "faultyQty" : "goodQty"]: l.quantity }, $set: { updatedAt: new Date() } });
        }
        for (const u of takenUnits) {
            await db.collection("branchUnits").updateOne({ _id: u._id }, { $set: { status: u.status, updatedAt: new Date() }, $unset: { outboundTransferId: "" } });
        }
        throw error;
    }

    for (const l of takenParts) {
        items.push({ kind: "part", name: l.name, quantity: l.quantity, condition: l.condition, partId: l.partId });
    }
    for (const u of takenUnits) {
        items.push({
            kind: "unit", name: u.productName, serialNumber: u.serialNumber, productId: u.productId ?? null, modelNo: u.modelNo,
            companyName: u.companyName, unitId: u._id, condition: u.status === "faulty" ? "faulty" : "good",
        });
    }

    const transfer: BranchTransfer = {
        _id: transferId,
        firmId,
        branchId: branch._id,
        direction: "to_firm",
        transferNo: await nextTransferNo(db, firmId),
        status: "in_transit",
        items,
        ...shipping(input),
        createdByUserId: new ObjectId(actor.id),
        createdByName: actor.name,
        createdAt: now,
        updatedAt: now,
    };
    await db.collection<BranchTransfer>("branchTransfers").insertOne(transfer);

    for (const l of takenParts) {
        await recordMovement(db, {
            firmId, branchId: branch._id, kind: "part", refId: l.partId, name: l.name, type: "returned_to_firm",
            goodDelta: l.condition === "good" ? -l.quantity : 0, faultyDelta: l.condition === "faulty" ? -l.quantity : 0,
            transferId, note: transfer.transferNo, by,
        });
    }
    for (const u of takenUnits) {
        await recordMovement(db, {
            firmId, branchId: branch._id, kind: "unit", refId: u._id, name: u.productName, serialNumber: u.serialNumber, type: "returned_to_firm",
            goodDelta: u.status === "available" ? -1 : 0, faultyDelta: u.status === "faulty" ? -1 : 0, transferId, note: transfer.transferNo, by,
        });
    }

    await notifyBranchTransferSent(transfer, actor.id, branch.name);
    return { id: transferId.toString(), transferNo: transfer.transferNo };
}

/* ------------------------------------------------------------------ */
/* Receive / cancel                                                    */
/* ------------------------------------------------------------------ */

async function loadTransfer(db: Db, actor: BranchActor, transferId: string): Promise<BranchTransfer> {
    const firmId = firmOf(actor);
    if (!ObjectId.isValid(transferId)) throw new OnSiteFlowError("That transfer wasn't found.");
    const filter: Record<string, unknown> = { _id: new ObjectId(transferId), firmId };
    if (actor.role === "branchManager") filter.branchId = actorBranchId(actor) ?? new ObjectId("000000000000000000000000");
    else if (!isFirmStaff(actor.role)) throw new OnSiteFlowError("You can't work with stock transfers.");
    const transfer = await db.collection<BranchTransfer>("branchTransfers").findOne(filter);
    if (!transfer) throw new OnSiteFlowError("That transfer wasn't found.");
    return transfer;
}

export async function receiveTransfer(actor: BranchActor, transferId: string, input: { note?: unknown } = {}) {
    const { db } = await connectToDatabase();
    const transfer = await loadTransfer(db, actor, transferId);
    // A center confirms what the firm sent to it; the firm confirms what a center sent back. The firm can also
    // confirm on a center's behalf.
    if (actor.role === "branchManager" && transfer.direction !== "to_branch") throw new OnSiteFlowError("Only the firm can receive stock sent back by a center.");
    if (transfer.status !== "in_transit") throw new OnSiteFlowError(`This transfer is already ${transfer.status}.`);

    const branch = await db.collection<OnSiteBranch>("onSiteBranches").findOne({ _id: transfer.branchId, firmId: transfer.firmId });
    const now = new Date();
    const claimed = await db.collection<BranchTransfer>("branchTransfers").findOneAndUpdate(
        { _id: transfer._id, status: "in_transit" },
        {
            $set: {
                status: "received", receivedAt: now, receivedByUserId: new ObjectId(actor.id), receivedByName: actor.name,
                receiveNote: text(input.note, 300) || undefined, updatedAt: now,
            },
        },
        { returnDocument: "after" }
    );
    if (!claimed) throw new OnSiteFlowError("This transfer was just updated by someone else.");

    const by = { id: actor.id, name: actor.name };
    const notStocked: string[] = [];

    if (transfer.direction === "to_branch") {
        for (const item of transfer.items) {
            if (item.kind === "part") {
                const part = await incrementPart(db, { firmId: transfer.firmId, branchId: transfer.branchId, name: item.name, good: item.quantity ?? 0 });
                await recordMovement(db, {
                    firmId: transfer.firmId, branchId: transfer.branchId, kind: "part", refId: part._id, name: item.name, type: "received_from_firm",
                    goodDelta: item.quantity ?? 0, faultyDelta: 0, transferId: transfer._id, note: transfer.transferNo, by,
                });
            } else {
                const res = await db.collection("branchUnits").insertOne({
                    firmId: transfer.firmId, branchId: transfer.branchId, productId: item.productId ?? null, productName: item.name,
                    modelNo: item.modelNo ?? "", companyName: item.companyName ?? "", serialNumber: item.serialNumber ?? "", status: "available",
                    firmStockItemId: item.unitId ?? null, inboundTransferId: transfer._id, addedAt: now, addedByUserId: new ObjectId(actor.id), updatedAt: now,
                } as any);
                await recordMovement(db, {
                    firmId: transfer.firmId, branchId: transfer.branchId, kind: "unit", refId: res.insertedId, name: item.name, serialNumber: item.serialNumber,
                    type: "received_from_firm", goodDelta: 1, faultyDelta: 0, transferId: transfer._id, note: transfer.transferNo, by,
                });
            }
        }
    } else {
        const items = transfer.items.map((i) => ({ ...i }));
        for (const item of items) {
            if (item.kind !== "unit") continue;
            const ok = await stockUnitBackFromOnSite({
                firmId: transfer.firmId.toString(), userId: actor.id, serialNumber: item.serialNumber ?? "", productId: item.productId ?? null,
                productName: item.name, modelNo: item.modelNo, companyName: item.companyName, condition: item.condition,
            });
            if (!ok) {
                item.notStocked = true;
                notStocked.push(item.serialNumber ?? item.name);
            }
        }
        if (notStocked.length) await db.collection("branchTransfers").updateOne({ _id: transfer._id }, { $set: { items } });
    }

    await notifyBranchTransferReceived(claimed, actor.id, branch?.name ?? "A service center");
    return { transferNo: transfer.transferNo, notStocked };
}

export async function cancelTransfer(actor: BranchActor, transferId: string, input: { reason?: unknown } = {}) {
    const { db } = await connectToDatabase();
    const transfer = await loadTransfer(db, actor, transferId);
    if (actor.role === "branchManager" && transfer.direction !== "to_firm") throw new OnSiteFlowError("Only the firm can cancel stock it sent to you. Ask the firm.");
    if (transfer.status !== "in_transit") throw new OnSiteFlowError(`This transfer is already ${transfer.status}.`);
    const reason = text(input.reason, 200);

    const now = new Date();
    const claimed = await db.collection<BranchTransfer>("branchTransfers").findOneAndUpdate(
        { _id: transfer._id, status: "in_transit" },
        { $set: { status: "cancelled", cancelledAt: now, cancelledByUserId: new ObjectId(actor.id), cancelReason: reason || undefined, updatedAt: now } },
        { returnDocument: "after" }
    );
    if (!claimed) throw new OnSiteFlowError("This transfer was just updated by someone else.");

    const by = { id: actor.id, name: actor.name };
    if (transfer.direction === "to_branch") {
        for (const item of transfer.items) {
            if (item.kind === "unit" && item.unitId) await releaseReplacementStockFromBranch(item.unitId, transfer.firmId, transfer._id);
        }
    } else {
        for (const item of transfer.items) {
            if (item.kind === "part" && item.partId) {
                const part = await db.collection<BranchPart>("branchParts").findOneAndUpdate(
                    { _id: item.partId, branchId: transfer.branchId },
                    { $inc: { [item.condition === "faulty" ? "faultyQty" : "goodQty"]: item.quantity ?? 0 }, $set: { updatedAt: now } },
                    { returnDocument: "after" }
                );
                const restored = part ?? (await incrementPart(db, {
                    firmId: transfer.firmId, branchId: transfer.branchId, name: item.name,
                    good: item.condition === "good" ? item.quantity : 0, faulty: item.condition === "faulty" ? item.quantity : 0,
                }));
                await recordMovement(db, {
                    firmId: transfer.firmId, branchId: transfer.branchId, kind: "part", refId: restored._id, name: item.name, type: "transfer_cancelled",
                    goodDelta: item.condition === "good" ? item.quantity ?? 0 : 0, faultyDelta: item.condition === "faulty" ? item.quantity ?? 0 : 0,
                    transferId: transfer._id, note: `${transfer.transferNo} cancelled`, by,
                });
            } else if (item.kind === "unit" && item.unitId) {
                const back = await db.collection<BranchUnit>("branchUnits").findOneAndUpdate(
                    { _id: item.unitId, branchId: transfer.branchId, status: "returned", outboundTransferId: transfer._id },
                    { $set: { status: item.condition === "faulty" ? "faulty" : "available", updatedAt: now }, $unset: { outboundTransferId: "" } },
                    { returnDocument: "after" }
                );
                if (back) {
                    await recordMovement(db, {
                        firmId: transfer.firmId, branchId: transfer.branchId, kind: "unit", refId: back._id, name: back.productName, serialNumber: back.serialNumber,
                        type: "transfer_cancelled", goodDelta: item.condition === "good" ? 1 : 0, faultyDelta: item.condition === "faulty" ? 1 : 0,
                        transferId: transfer._id, note: `${transfer.transferNo} cancelled`, by,
                    });
                }
            }
        }
    }

    const branch = await db.collection<OnSiteBranch>("onSiteBranches").findOne({ _id: transfer.branchId }, { projection: { name: 1 } });
    await notifyBranchTransferCancelled(claimed, actor.id, branch?.name ?? "A service center", reason);
    return { transferNo: transfer.transferNo };
}

/* ------------------------------------------------------------------ */
/* Reading                                                             */
/* ------------------------------------------------------------------ */

function display(t: BranchTransfer, branchName: string) {
    return {
        id: t._id.toString(),
        transferNo: t.transferNo,
        direction: t.direction,
        status: t.status,
        branchId: t.branchId.toString(),
        branchName,
        items: t.items.map((i) => ({
            kind: i.kind,
            name: i.name,
            quantity: i.kind === "part" ? i.quantity ?? 0 : 1,
            condition: i.condition,
            serialNumber: i.serialNumber ?? null,
            notStocked: Boolean(i.notStocked),
        })),
        note: t.note ?? null,
        carrier: t.carrier ?? null,
        trackingNo: t.trackingNo ?? null,
        createdByName: t.createdByName,
        createdAt: t.createdAt.toISOString(),
        receivedAt: t.receivedAt ? t.receivedAt.toISOString() : null,
        receivedByName: t.receivedByName ?? null,
        receiveNote: t.receiveNote ?? null,
        cancelledAt: t.cancelledAt ? t.cancelledAt.toISOString() : null,
        cancelReason: t.cancelReason ?? null,
    };
}

export async function listTransfers(actor: BranchActor, opts: { branchId?: string; status?: string; direction?: string; limit?: number } = {}) {
    const { db } = await connectToDatabase();
    await ensureBranchIndexes(db);
    const firmId = firmOf(actor);
    const filter: Record<string, unknown> = { firmId };
    if (actor.role === "branchManager") {
        filter.branchId = actorBranchId(actor) ?? new ObjectId("000000000000000000000000");
    } else if (isFirmStaff(actor.role)) {
        if (opts.branchId) {
            if (!ObjectId.isValid(opts.branchId)) throw new OnSiteFlowError("That on-site service center wasn't found.");
            filter.branchId = new ObjectId(opts.branchId);
        }
    } else {
        throw new OnSiteFlowError("You can't view stock transfers.");
    }
    if (opts.status && ["in_transit", "received", "cancelled"].includes(opts.status)) filter.status = opts.status;
    if (opts.direction && ["to_branch", "to_firm"].includes(opts.direction)) filter.direction = opts.direction;

    const rows = await db.collection<BranchTransfer>("branchTransfers").find(filter).sort({ createdAt: -1 }).limit(Math.min(Math.max(opts.limit || 100, 1), 300)).toArray();
    const branches = await db.collection<OnSiteBranch>("onSiteBranches")
        .find({ _id: { $in: [...new Set(rows.map((r) => r.branchId.toString()))].map((id) => new ObjectId(id)) } }, { projection: { name: 1 } })
        .toArray();
    const names = new Map(branches.map((b) => [b._id.toString(), b.name]));
    return rows.map((r) => display(r, names.get(r.branchId.toString()) ?? "Service center"));
}

export async function getTransfer(actor: BranchActor, transferId: string) {
    const { db } = await connectToDatabase();
    const transfer = await loadTransfer(db, actor, transferId);
    const branch = await db.collection<OnSiteBranch>("onSiteBranches").findOne({ _id: transfer.branchId }, { projection: { name: 1 } });
    return display(transfer, branch?.name ?? "Service center");
}
