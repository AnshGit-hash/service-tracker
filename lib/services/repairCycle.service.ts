// lib/services/repairCycle.service.ts
//
// Tracks every physical round trip a unit makes to/from a service center as
// its own numbered "repair cycle" row, instead of inferring uniqueness from
// timestamps or a single received:true flag scattered across challans. This
// is what makes it possible for the same (RMA, serial) — or the same
// replacement-stock item — to legitimately go out and come back more than
// once (unrepaired, sent again, repaired, sent again after failing in the
// field, etc.) without tripping false "already received" errors.
//
// Two kinds of subject, see lib/models/repairCycle.model.ts:
// - rma_item: a live line item on a service request (serviceRequestId + its
//   original, never-changing serial number).
// - replacement_stock: a standalone replacementStock document (its own _id
//   is the stable identity; its serialNumber can change in place if a
//   service center swaps it for a different unit).
import { ObjectId, type ClientSession, type Db, type Filter } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import { RepairCycle, RepairCycleAction, RepairCycleSubject } from "@/lib/models/repairCycle.model";
import { TransportDispatchMode } from "@/lib/models/transportChallan.model";

const COLLECTION = "repairCycles";

let indexesReady: Promise<void> | null = null;

/** Creates/replaces a named index — if an index with this name already exists with a
 *  different key shape (e.g. from before productId joined the unique key), drop and
 *  recreate it rather than erroring, since there's no data loss in an index rebuild. */
async function createOrReplaceIndex(col: ReturnType<Db["collection"]>, name: string, keys: Record<string, 1>, options: Record<string, any>) {
    try {
        await col.createIndex(keys, { ...options, name });
    } catch (err: any) {
        if (err?.code === 85 || err?.code === 86 || err?.codeName === "IndexOptionsConflict" || err?.codeName === "IndexKeySpecsConflict") {
            await col.dropIndex(name).catch(() => {});
            await col.createIndex(keys, { ...options, name });
        } else {
            throw err;
        }
    }
}

async function ensureIndexes(db: Db) {
    if (!indexesReady) {
        indexesReady = (async () => {
            const col = db.collection(COLLECTION);
            // productId is part of the unique key alongside serviceRequestId+serialNumber
            // because a serial number isn't guaranteed unique within one RMA — see
            // lib/models/repairCycle.model.ts.
            await createOrReplaceIndex(
                col,
                "uniq_rma_item_cycle",
                { serviceRequestId: 1, originalSerialNumber: 1, productId: 1, cycleNumber: 1 },
                { unique: true, partialFilterExpression: { serviceRequestId: { $type: "objectId" } } }
            );
            await col.createIndex(
                { replacementStockId: 1, cycleNumber: 1 },
                {
                    unique: true,
                    name: "uniq_replacement_stock_cycle",
                    partialFilterExpression: { replacementStockId: { $type: "objectId" } },
                }
            );
            await col.createIndex({ challanId: 1 });
            await col.createIndex({ firmId: 1, serviceRequestId: 1, originalSerialNumber: 1, productId: 1 });
            await col.createIndex({ firmId: 1, replacementStockId: 1 });
        })().catch((err) => {
            indexesReady = null; // try again next time
            console.error("Could not ensure repairCycles indexes:", err);
        });
    }
    await indexesReady;
}

function subjectFilter(subject: RepairCycleSubject): Filter<RepairCycle> {
    if (subject.kind === "rma_item") {
        return {
            serviceRequestId: subject.serviceRequestId,
            // An older challan line can have stray spaces that its trip was stored without.
            originalSerialNumber: { $in: serialForms([subject.originalSerialNumber]) },
            productId: subject.productId,
        };
    }
    return { replacementStockId: subject.replacementStockId };
}

export function subjectKey(subject: RepairCycleSubject): string {
    return subject.kind === "rma_item"
        ? `rma:${subject.serviceRequestId}:${normalizeKeySerial(subject.originalSerialNumber)}:${subject.productId}`
        : `stock:${subject.replacementStockId}`;
}

function normalizeKeySerial(value: string): string {
    return String(value ?? "").trim().toLowerCase();
}

function subjectLabel(subject: RepairCycleSubject): string {
    return subject.kind === "rma_item"
        ? `serial ${subject.originalSerialNumber}`
        : `replacement stock item ${subject.replacementStockId}`;
}

/**
 * Builds the subject for an existing transport-challan item (create/receive/reverse
 * paths). `productId` must already be resolved by the caller for an rma_item — see
 * `resolveRmaProductId` in transportChallan.service.ts, which looks it up from the
 * service request when it isn't already stamped on the item (e.g. an item created
 * before productId joined the subject identity).
 */
export function subjectFromChallanItem(item: {
    serviceRequestId?: ObjectId | string | null;
    replacementStockId?: ObjectId | string | null;
    serialNumber: string;
    rmaCode?: string;
    productId?: ObjectId | string | null;
}): RepairCycleSubject {
    if (item.replacementStockId) {
        return {
            kind: "replacement_stock",
            replacementStockId:
                item.replacementStockId instanceof ObjectId ? item.replacementStockId : new ObjectId(item.replacementStockId),
        };
    }
    if (!item.serviceRequestId) {
        throw new Error("Transport challan item is missing both serviceRequestId and replacementStockId.");
    }
    if (!item.productId) {
        throw new Error("Transport challan item is missing productId — resolve it before building a repair-cycle subject.");
    }
    return {
        kind: "rma_item",
        serviceRequestId:
            item.serviceRequestId instanceof ObjectId ? item.serviceRequestId : new ObjectId(item.serviceRequestId),
        originalSerialNumber: item.serialNumber,
        productId: item.productId instanceof ObjectId ? item.productId : new ObjectId(item.productId),
        rmaCode: item.rmaCode,
    };
}

export async function getOpenCycle(firmId: string, subject: RepairCycleSubject): Promise<RepairCycle | null> {
    const { db } = await connectToDatabase();
    await ensureIndexes(db);
    return db.collection<RepairCycle>(COLLECTION).findOne({
        firmId: new ObjectId(firmId),
        ...subjectFilter(subject),
        status: "in_transit",
    });
}

/** Bulk version of getOpenCycle — one query for many subjects (used when building a challan). */
export async function getOpenCyclesForSubjects(
    firmId: string,
    subjects: RepairCycleSubject[]
): Promise<RepairCycle[]> {
    if (subjects.length === 0) return [];
    const { db } = await connectToDatabase();
    await ensureIndexes(db);

    const rmaKeys = subjects.filter((s): s is Extract<RepairCycleSubject, { kind: "rma_item" }> => s.kind === "rma_item");
    const stockIds = subjects
        .filter((s): s is Extract<RepairCycleSubject, { kind: "replacement_stock" }> => s.kind === "replacement_stock")
        .map((s) => s.replacementStockId);

    const or: Filter<RepairCycle>[] = [];
    if (rmaKeys.length > 0) {
        // Broad $in-on-each-field match (a superset, not exact pairs) — callers always
        // re-check the exact subjectKey() against what's returned, so this is safe.
        or.push({
            serviceRequestId: { $in: rmaKeys.map((s) => s.serviceRequestId) },
            originalSerialNumber: { $in: serialForms(rmaKeys.map((s) => s.originalSerialNumber)) },
            productId: { $in: rmaKeys.map((s) => s.productId) },
        });
    }
    if (stockIds.length > 0) {
        or.push({ replacementStockId: { $in: stockIds } });
    }
    if (or.length === 0) return [];

    return db
        .collection<RepairCycle>(COLLECTION)
        .find({ firmId: new ObjectId(firmId), status: "in_transit", $or: or })
        .toArray();
}

export async function startCycle(params: {
    firmId: string;
    userId: string;
    subject: RepairCycleSubject;
    challanId: ObjectId;
    challanNumber: string;
    session?: ClientSession;
}): Promise<RepairCycle> {
    const { firmId, userId, subject, challanId, challanNumber, session } = params;
    const { db } = await connectToDatabase();
    await ensureIndexes(db);
    const col = db.collection<RepairCycle>(COLLECTION);

    const existingOpen = await col.findOne(
        { firmId: new ObjectId(firmId), ...subjectFilter(subject), status: "in_transit" },
        { session }
    );
    if (existingOpen) {
        throw new Error(
            `${subjectLabel(subject)} is already out for repair on challan ${existingOpen.challanNumber}. Receive it before sending it again.`
        );
    }

    const lastCycle = await col
        .find({ firmId: new ObjectId(firmId), ...subjectFilter(subject) }, { session })
        .sort({ cycleNumber: -1 })
        .limit(1)
        .toArray();
    const cycleNumber = (lastCycle[0]?.cycleNumber || 0) + 1;

    const now = new Date();
    const doc: Omit<RepairCycle, "_id"> = {
        firmId: new ObjectId(firmId),
        serviceRequestId: subject.kind === "rma_item" ? subject.serviceRequestId : null,
        originalSerialNumber: subject.kind === "rma_item" ? subject.originalSerialNumber : null,
        productId: subject.kind === "rma_item" ? subject.productId : null,
        rmaCode: subject.kind === "rma_item" ? subject.rmaCode || null : null,
        replacementStockId: subject.kind === "replacement_stock" ? subject.replacementStockId : null,
        cycleNumber,
        status: "in_transit",
        challanId,
        challanNumber,
        dispatchedAt: now,
        dispatchedByUserId: new ObjectId(userId),
        createdAt: now,
        updatedAt: now,
    };

    try {
        const result = await col.insertOne(doc as any, { session });
        return { ...doc, _id: result.insertedId };
    } catch (err: any) {
        if (err?.code === 11000) {
            throw new Error(
                `${subjectLabel(subject)} already has an open repair cycle. Reload and try again.`
            );
        }
        throw err;
    }
}

/** Removes an open (never-received) cycle — used when an unreceived item is dropped from a challan, or the challan is deleted. */
export async function voidOpenCycle(
    firmId: string,
    subject: RepairCycleSubject,
    challanId: ObjectId,
    session?: ClientSession
): Promise<void> {
    const { db } = await connectToDatabase();
    await ensureIndexes(db);
    await db.collection<RepairCycle>(COLLECTION).deleteOne(
        { firmId: new ObjectId(firmId), ...subjectFilter(subject), challanId, status: "in_transit" },
        { session }
    );
}

export async function closeCycle(params: {
    firmId: string;
    userId: string;
    subject: RepairCycleSubject;
    challanId: ObjectId;
    action: RepairCycleAction;
    resultingSerialNumber?: string;
    repairCost?: number;
    remarks?: string;
    receiveMode?: TransportDispatchMode;
    courierName?: string;
    docketNumber?: string;
    personName?: string;
    inboundCourierCharge?: number;
    preReceiveStockSnapshot?: { status: string; serialNumber: string } | null;
    session?: ClientSession;
}): Promise<RepairCycle> {
    const { db } = await connectToDatabase();
    await ensureIndexes(db);
    const col = db.collection<RepairCycle>(COLLECTION);

    const now = new Date();
    const result = await col.findOneAndUpdate(
        {
            firmId: new ObjectId(params.firmId),
            ...subjectFilter(params.subject),
            challanId: params.challanId,
            status: "in_transit",
        },
        {
            $set: {
                status: "received",
                receivedAt: now,
                receivedByUserId: new ObjectId(params.userId),
                action: params.action,
                resultingSerialNumber: params.resultingSerialNumber || null,
                repairCost: params.repairCost ?? null,
                remarks: params.remarks || null,
                receiveMode: params.receiveMode || null,
                courierName: params.courierName || null,
                docketNumber: params.docketNumber || null,
                personName: params.personName || null,
                inboundCourierCharge: params.inboundCourierCharge ?? null,
                preReceiveStockSnapshot: params.preReceiveStockSnapshot || null,
                updatedAt: now,
            },
        },
        { returnDocument: "after", session: params.session }
    );

    if (!result) {
        throw new Error(
            `No open repair cycle found for ${subjectLabel(params.subject)} on this challan. It may already be received or its dispatch was reversed — refresh and try again.`
        );
    }
    return result;
}

/** Finds the cycle this challan closed for a subject, and reopens it (for a receive reversal). */
export async function reopenCycle(params: {
    firmId: string;
    userId: string;
    subject: RepairCycleSubject;
    challanId: ObjectId;
    reason?: string;
    session?: ClientSession;
}): Promise<RepairCycle> {
    const { db } = await connectToDatabase();
    await ensureIndexes(db);
    const col = db.collection<RepairCycle>(COLLECTION);

    const cycle = await col.findOne(
        { firmId: new ObjectId(params.firmId), ...subjectFilter(params.subject), challanId: params.challanId, status: "received" },
        { session: params.session }
    );
    if (!cycle) {
        throw new Error(`No received repair cycle found for ${subjectLabel(params.subject)} on this challan.`);
    }

    await col.updateOne(
        { _id: cycle._id },
        {
            $set: {
                status: "in_transit",
                reversed: true,
                reversedAt: new Date(),
                reversedByUserId: new ObjectId(params.userId),
                reversalReason: params.reason || "",
                updatedAt: new Date(),
            },
            $unset: {
                receivedAt: "",
                receivedByUserId: "",
                action: "",
                resultingSerialNumber: "",
                repairCost: "",
                remarks: "",
            },
        },
        { session: params.session }
    );

    return cycle; // pre-reopen snapshot, so callers can read what the receive had recorded
}

export async function getCyclesForSubject(
    firmId: string,
    subject: RepairCycleSubject,
    session?: ClientSession
): Promise<RepairCycle[]> {
    const { db } = await connectToDatabase();
    await ensureIndexes(db);
    return db
        .collection<RepairCycle>(COLLECTION)
        .find({ firmId: new ObjectId(firmId), ...subjectFilter(subject) }, { session })
        .sort({ cycleNumber: 1 })
        .toArray();
}

/**
 * The open (sent or about to be sent, not yet received) cycles of the units on these
 * RMAs: while one is open, the unit belongs to its transport challan and the RMA
 * does not move it.
 */
export async function getOpenCyclesForRequests(firmId: string, serviceRequestIds: ObjectId[]): Promise<RepairCycle[]> {
    if (serviceRequestIds.length === 0) return [];
    const { db } = await connectToDatabase();
    await ensureIndexes(db);
    return db
        .collection<RepairCycle>(COLLECTION)
        .find({ firmId: new ObjectId(firmId), serviceRequestId: { $in: serviceRequestIds }, status: "in_transit" })
        .toArray();
}

/** A serial as it is stored on the RMA and as the challan stores it (trimmed): older RMAs kept stray spaces. */
function serialForms(serialNumbers: string[]): string[] {
    return Array.from(new Set(serialNumbers.flatMap((serial) => [String(serial ?? ""), String(serial ?? "").trim()]))).filter(Boolean);
}

/** Every cycle (open or closed) of one unit on an RMA, by serial number alone. */
export async function getCyclesForRequestSerial(firmId: string, serviceRequestId: ObjectId, serialNumber: string): Promise<RepairCycle[]> {
    return getCyclesForRequestSerials(firmId, serviceRequestId, [serialNumber]);
}

/** Every cycle (open or closed) of these units on an RMA, by serial number alone. */
export async function getCyclesForRequestSerials(firmId: string, serviceRequestId: ObjectId, serialNumbers: string[]): Promise<RepairCycle[]> {
    const forms = serialForms(serialNumbers);
    if (forms.length === 0) return [];
    const { db } = await connectToDatabase();
    await ensureIndexes(db);
    return db
        .collection<RepairCycle>(COLLECTION)
        .find({ firmId: new ObjectId(firmId), serviceRequestId, originalSerialNumber: { $in: forms } })
        .sort({ cycleNumber: 1 })
        .toArray();
}

/**
 * A unit's serial number was corrected on its RMA: its trips follow, so the transport
 * challan lock and the undo checks still find them under the new serial. The caller has
 * checked that the new serial has no trips of its own on this RMA.
 */
export async function renameCyclesForRequestSerial(
    firmId: string,
    serviceRequestId: ObjectId,
    fromSerialNumbers: string[],
    toSerialNumber: string,
    session?: ClientSession
): Promise<number> {
    const forms = serialForms(fromSerialNumbers);
    if (forms.length === 0) return 0;
    const { db } = await connectToDatabase();
    await ensureIndexes(db);
    const result = await db.collection<RepairCycle>(COLLECTION).updateMany(
        { firmId: new ObjectId(firmId), serviceRequestId, originalSerialNumber: { $in: forms } },
        { $set: { originalSerialNumber: toSerialNumber, updatedAt: new Date() } },
        { session }
    );
    return result.modifiedCount;
}
