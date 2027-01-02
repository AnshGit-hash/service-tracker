// lib/services/replacementStock.service.ts
import { connectToDatabase } from "@/lib/mongodb";
import { ClientSession, Db, ObjectId } from "mongodb";
import { ReplacementStockItem, ReplacementStockItemDisplay, ReplacementStockStatus } from "@/lib/models/replacementStock.model";
import { Product } from "@/lib/models/product.model";
import { User } from "@/lib/models/user.model";
import { ServiceRequest } from "@/lib/models/serviceRequest.model";
import { HttpError } from "@/lib/security/validation";
import { normalizeSerial } from "@/lib/utils";

/** Matches a stored serial whatever stray spaces older records kept around it. */
const sameSerial = (serial: string) => new RegExp(`^\\s*${normalizeSerial(serial).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`);

/**
 * Adds one or more replacement stock items for a specific product.
 * @param firmId - ID of the firm.
 * @param userId - ID of the user adding the stock.
 * @param productId - ID of the product.
 * @param serialNumbers - Array of unique serial numbers to add.
 * @returns The number of items successfully added.
 * @throws Error if product not found or serial numbers already exist.
 */
export async function addReplacementStockItems(
    firmId: string,
    userId: string,
    productId: string,
    serialNumbers: string[]
): Promise<number> {
    if (!serialNumbers || serialNumbers.length === 0) {
        throw new Error("At least one serial number is required.");
    }
    const uniqueSerialNumbers = [...new Set(serialNumbers.map(sn => sn.trim()).filter(sn => sn))];
    if (uniqueSerialNumbers.length === 0) {
        throw new Error("Valid serial numbers must be provided.");
    }

    const { db } = await connectToDatabase();
    const productsCollection = db.collection<Product>('products');
    const companiesCollection = db.collection('companies');
    const stockCollection = db.collection<ReplacementStockItem>('replacementStock');

    const product = await productsCollection.findOne({
        _id: new ObjectId(productId),
        firmId: new ObjectId(firmId)
    });
    if (!product) {
        throw new Error("Product not found or does not belong to this firm.");
    }
    const company = await companiesCollection.findOne({ _id: product.companyId });

    // Check if any serial numbers already exist for this firm
    const existingItems = await stockCollection.find({
        firmId: new ObjectId(firmId),
        serialNumber: { $in: uniqueSerialNumbers }
    }).toArray();

    if (existingItems.length > 0) {
        const existingSerials = existingItems.map(item => item.serialNumber);
        throw new Error(`Serial number(s) already exist in stock: ${existingSerials.join(', ')}`);
    }

    const itemsToAdd: Omit<ReplacementStockItem, '_id'>[] = uniqueSerialNumbers.map(serial => ({
        firmId: new ObjectId(firmId),
        productId: product._id,
        productName: product.name,
        modelNo: product.modelNo,
        companyName: company?.name || 'Unknown Company',
        serialNumber: serial,
        status: 'available',
        addedAt: new Date(),
        addedByUserId: new ObjectId(userId),
    }));

    const result = await stockCollection.insertMany(itemsToAdd as any[]);

    return result.insertedCount;
}

/**
 * Moves a unit returned from a service center into replacement stock — called
 * whenever an RMA item that's already terminal (same_day_replacement/closed)
 * comes back on a transport challan.
 *
 * Identity is (firmId, serviceRequestId, originalSerialNumber) — the RMA
 * item's stable key — NOT the physical serial number, because a `replaced`
 * outcome can hand back a *different* serial each time the same RMA line
 * cycles through the service center. Keying on serial number caused this
 * function to throw "already exists in replacement stock" on the second
 * cycle even though it's the same RMA item legitimately coming back again;
 * upserting on the RMA identity fixes that and keeps one stock doc per RMA
 * line, with `serialNumber` reflecting whatever unit is currently on hand.
 *
 * `action` decides the resulting status: an unrepaired return must never be
 * mistaken for usable spare stock, so it gets its own `'unrepaired'` status,
 * excluded from getAvailableReplacementStock/markReplacementStockAsUsed.
 */
export async function addReturnedItemToReplacementStock(params: {
    firmId: string;
    userId: string;
    productId: string;
    productName: string;
    modelNo: string;
    companyName: string;
    serialNumber: string;
    action: 'repaired' | 'replaced' | 'returned_unrepaired';
    serviceRequestId: string;
    originalSerialNumber: string;
    session?: ClientSession;
}): Promise<ReplacementStockItem> {
    const {
        firmId,
        userId,
        productId,
        productName,
        modelNo,
        companyName,
        serialNumber,
        action,
        serviceRequestId,
        originalSerialNumber,
        session,
    } = params;

    const cleanedSerial = serialNumber.trim();
    if (!cleanedSerial) {
        throw new Error("A serial number is required to move the returned item into replacement stock.");
    }

    const { db } = await connectToDatabase();
    const stockCollection = db.collection<ReplacementStockItem>('replacementStock');

    const identity = {
        firmId: new ObjectId(firmId),
        serviceRequestId: new ObjectId(serviceRequestId),
        originalSerialNumber: sameSerial(originalSerialNumber),
    };

    // Guard against a genuine physical-serial collision with a *different* RMA
    // line's stock doc (the identity above already dedupes repeat cycles of
    // the SAME line).
    const collision = await stockCollection.findOne(
        {
            firmId: identity.firmId,
            serialNumber: cleanedSerial,
            $or: [
                { serviceRequestId: { $ne: identity.serviceRequestId } },
                { originalSerialNumber: { $not: identity.originalSerialNumber } },
            ],
        },
        { session }
    );
    if (collision) {
        throw new Error(`Serial number ${cleanedSerial} already exists in replacement stock under a different item.`);
    }

    const status: ReplacementStockItem['status'] = action === 'returned_unrepaired' ? 'unrepaired' : 'available';
    const now = new Date();

    // The unit handed to the customer as the replacement carries the same RMA and original serial (status "used").
    // It is a different physical unit and is never the record of the faulty unit coming back.
    const result = await stockCollection.findOneAndUpdate(
        { ...identity, status: { $ne: 'used' as ReplacementStockStatus } },
        {
            $set: {
                productId: new ObjectId(productId),
                productName,
                modelNo,
                companyName,
                serialNumber: cleanedSerial,
                status,
                currentChallanId: null,
            },
            $setOnInsert: {
                originalSerialNumber: normalizeSerial(originalSerialNumber),
                addedAt: now,
                addedByUserId: new ObjectId(userId),
            },
            $inc: { repairCycleCount: 1 },
        },
        { upsert: true, returnDocument: 'after', session }
    );

    return result as ReplacementStockItem;
}

/** The stock record of an RMA unit's own faulty unit, if there is one. The unit handed out as its replacement is a different record. */
export async function getReturnedItemStockRecord(params: {
    firmId: string;
    serviceRequestId: string | ObjectId;
    originalSerialNumber: string;
    session?: ClientSession;
}): Promise<ReplacementStockItem | null> {
    const { db } = await connectToDatabase();
    return db.collection<ReplacementStockItem>('replacementStock').findOne(
        {
            firmId: new ObjectId(params.firmId),
            serviceRequestId: new ObjectId(params.serviceRequestId),
            originalSerialNumber: sameSerial(params.originalSerialNumber),
            status: { $ne: 'used' as ReplacementStockStatus },
        },
        { session: params.session }
    );
}

/** What a transport challan receive wrote down about the stock record it put a returned unit into. */
export interface ReturnedStockReceiveRecord {
    stockRecordId: ObjectId;
    /** True when the receive created the record; false when the record was already there. */
    created: boolean;
    /** The record as it was before the receive (only when it was already there). */
    before?: { status: string; serialNumber: string; repairCycleCount: number } | null;
    receivedAt?: Date;
}

/**
 * A receive that put a replaced or closed unit's faulty unit on the shelf is being reversed: the unit is out at the
 * service center again. Only the record that receive wrote is touched: it is deleted when the receive created it,
 * and put back as it was (and marked as away on this challan) when it was already there. A record that has since
 * left the shelf stops the reversal.
 *
 * Receives made before the record was written down (`recorded` missing) fall back to the unit's record by RMA and
 * serial, and only while it is on the shelf.
 */
export async function removeReturnedItemFromReplacementStock(params: {
    firmId: string;
    serviceRequestId: ObjectId;
    originalSerialNumber: string;
    challanId: ObjectId;
    recorded?: ReturnedStockReceiveRecord | null;
    session?: ClientSession;
}): Promise<void> {
    const { db } = await connectToDatabase();
    const stockCollection = db.collection<ReplacementStockItem>('replacementStock');
    const firmOid = new ObjectId(params.firmId);
    const { recorded, session } = params;

    if (!recorded) {
        const doc = await stockCollection.findOne(
            {
                firmId: firmOid,
                serviceRequestId: params.serviceRequestId,
                originalSerialNumber: sameSerial(params.originalSerialNumber),
                status: { $in: ['available', 'unrepaired'] as ReplacementStockStatus[] },
                currentChallanId: null,
            },
            { session }
        );
        if (!doc) return;
        if ((doc.repairCycleCount ?? 1) > 1) {
            await stockCollection.updateOne(
                { _id: doc._id },
                { $set: { currentChallanId: params.challanId }, $inc: { repairCycleCount: -1 } },
                { session }
            );
            return;
        }
        await stockCollection.deleteOne({ _id: doc._id }, { session });
        return;
    }

    const doc = await stockCollection.findOne({ _id: recorded.stockRecordId, firmId: firmOid }, { session });
    if (!doc) return; // staff have already deleted it from replacement stock

    const serial = doc.serialNumber || params.originalSerialNumber;
    if (doc.status === 'used') {
        const usedOnRma =
            doc.serviceRequestId && !doc.serviceRequestId.equals(params.serviceRequestId)
                ? await db.collection('serviceRequests').findOne({ _id: doc.serviceRequestId }, { projection: { rmaCode: 1 }, session })
                : null;
        throw new HttpError(
            usedOnRma?.rmaCode
                ? `${serial} has since been given out from replacement stock as the replacement on ${usedOnRma.rmaCode}. Reopen that replacement first, then undo this receive.`
                : doc.origin && doc.serviceRequestId
                  ? `${serial} has since been given out from replacement stock as a replacement on this service request. Reopen that replacement first, then undo this receive.`
                  : `${serial} has since left replacement stock, so this receive can no longer be undone.`,
            409
        );
    }
    if (doc.currentChallanId && !doc.currentChallanId.equals(params.challanId)) {
        const other = await db.collection('transportChallans').findOne({ _id: doc.currentChallanId }, { projection: { challanNumber: 1 }, session });
        throw new HttpError(
            `${serial} has since been sent again from replacement stock on transport challan ${other?.challanNumber || ''}. Receive it or remove it there first.`.replace('  ', ' '),
            409
        );
    }
    // A trip the record made from replacement stock after this receive, and already received back.
    const laterTrip = await db.collection('repairCycles').findOne(
        {
            firmId: firmOid,
            replacementStockId: doc._id,
            ...(recorded.receivedAt ? { createdAt: { $gt: recorded.receivedAt } } : {}),
        },
        { sort: { createdAt: -1 }, session }
    );
    if (laterTrip) {
        throw new HttpError(
            `${serial} has since been sent again from replacement stock on transport challan ${laterTrip.challanNumber}. Undo its receive there and remove it from that challan first.`,
            409
        );
    }

    if (recorded.created) {
        await stockCollection.deleteOne({ _id: doc._id }, { session });
        return;
    }
    if (recorded.before) {
        await stockCollection.updateOne(
            { _id: doc._id },
            {
                $set: {
                    status: recorded.before.status as ReplacementStockStatus,
                    serialNumber: recorded.before.serialNumber,
                    repairCycleCount: recorded.before.repairCycleCount,
                    currentChallanId: params.challanId,
                },
            },
            { session }
        );
        return;
    }
    await stockCollection.updateOne(
        { _id: doc._id },
        { $set: { currentChallanId: params.challanId }, $inc: { repairCycleCount: -1 } },
        { session }
    );
}

/**
 * An RMA unit's line left a transport challan without being received (line removed, or challan deleted): if the
 * unit's stock record was marked as away on that challan, it is on the shelf again.
 */
export async function clearReturnedItemChallan(params: {
    firmId: string;
    serviceRequestId: ObjectId;
    originalSerialNumber: string;
    challanId: ObjectId;
    session?: ClientSession;
}): Promise<void> {
    const { db } = await connectToDatabase();
    await db.collection<ReplacementStockItem>('replacementStock').updateMany(
        {
            firmId: new ObjectId(params.firmId),
            serviceRequestId: params.serviceRequestId,
            originalSerialNumber: sameSerial(params.originalSerialNumber),
            currentChallanId: params.challanId,
        },
        { $set: { currentChallanId: null } },
        { session: params.session }
    );
}

/** Clears the "away on a challan" mark of a stock record, but only when it points at this challan. */
export async function clearStockItemChallanIfOn(
    firmId: string,
    stockItemId: ObjectId,
    challanId: ObjectId,
    session?: ClientSession
): Promise<void> {
    const { db } = await connectToDatabase();
    await db.collection<ReplacementStockItem>('replacementStock').updateOne(
        { _id: stockItemId, firmId: new ObjectId(firmId), currentChallanId: challanId },
        { $set: { currentChallanId: null } },
        { session }
    );
}

/** Reverts a stock doc to its pre-receive snapshot (used when a receive is reversed). */
export async function restoreReplacementStockSnapshot(
    firmId: string,
    stockItemId: ObjectId,
    snapshot: { status: string; serialNumber: string },
    inTransitChallanId: ObjectId,
    session?: ClientSession
): Promise<void> {
    const { db } = await connectToDatabase();
    await db.collection<ReplacementStockItem>('replacementStock').updateOne(
        { _id: stockItemId, firmId: new ObjectId(firmId) },
        {
            $set: {
                status: snapshot.status as ReplacementStockItem['status'],
                serialNumber: snapshot.serialNumber,
                currentChallanId: inTransitChallanId,
            },
            $inc: { repairCycleCount: -1 },
        },
        { session }
    );
}

/** Marks a replacement-stock doc as currently out at a service center (or clears it). */
export async function setStockItemChallan(
    firmId: string,
    stockItemId: ObjectId,
    challanId: ObjectId | null,
    session?: ClientSession
): Promise<void> {
    const { db } = await connectToDatabase();
    await db.collection<ReplacementStockItem>('replacementStock').updateOne(
        { _id: stockItemId, firmId: new ObjectId(firmId) },
        { $set: { currentChallanId: challanId } },
        { session }
    );
}

/** Applies a receive outcome to a standalone replacement-stock item being re-sent for repair (Track 2). */
export async function applyReceiveToStockItem(params: {
    firmId: string;
    stockItemId: ObjectId;
    action: 'repaired' | 'replaced' | 'returned_unrepaired';
    newSerialNumber?: string;
    session?: ClientSession;
}): Promise<{ status: string; serialNumber: string }> {
    const { firmId, stockItemId, action, newSerialNumber, session } = params;
    const { db } = await connectToDatabase();
    const stockCollection = db.collection<ReplacementStockItem>('replacementStock');

    const status: ReplacementStockItem['status'] = action === 'returned_unrepaired' ? 'unrepaired' : 'available';
    const update: Record<string, any> = {
        status,
        currentChallanId: null,
    };
    if (action === 'replaced') {
        const cleaned = (newSerialNumber || '').trim();
        if (!cleaned) throw new Error('A new serial number is required for a replaced stock item.');
        update.serialNumber = cleaned;
    }

    const result = await stockCollection.findOneAndUpdate(
        { _id: stockItemId, firmId: new ObjectId(firmId) },
        { $set: update, $inc: { repairCycleCount: 1 } },
        { returnDocument: 'after', session }
    );
    if (!result) throw new Error('Replacement stock item not found.');
    return { status: result.status, serialNumber: result.serialNumber };
}

/** Fetches a replacement-stock doc for validation when adding it to a new challan. */
export async function getReplacementStockItemForFirm(
    stockItemId: string,
    firmId: string
): Promise<ReplacementStockItem | null> {
    const { db } = await connectToDatabase();
    return db.collection<ReplacementStockItem>('replacementStock').findOne({
        _id: new ObjectId(stockItemId),
        firmId: new ObjectId(firmId),
    });
}

/** Stock items eligible to be picked into a new transport challan (not used, not already out). */
export async function getReshippableReplacementStock(
    firmId: string,
    search: string = ""
): Promise<ReplacementStockItem[]> {
    const { db } = await connectToDatabase();
    const match: any = {
        firmId: new ObjectId(firmId),
        status: { $in: ['available', 'unrepaired'] },
        currentChallanId: null,
    };
    if (search.trim()) {
        // Typed text is matched as written: "SN+1" or "(" must not be read as a pattern.
        const term = search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const regex = new RegExp(term, 'i');
        match.$or = [{ serialNumber: regex }, { productName: regex }, { companyName: regex }, { modelNo: regex }];
    }
    return db.collection<ReplacementStockItem>('replacementStock').find(match).sort({ addedAt: -1 }).toArray();
}

/**
 * Retrieves available replacement stock items for a firm, optionally filtered by product.
 * @param firmId - ID of the firm.
 * @param productId - Optional ID of the product to filter by.
 * @returns Array of available replacement stock items with populated user names.
 */
export async function getAvailableReplacementStock(
    firmId: string,
    productId?: string
): Promise<ReplacementStockItemDisplay[]> {
    const { db } = await connectToDatabase();
    const stockCollection = db.collection<ReplacementStockItem>('replacementStock');

    const matchStage: any = {
        firmId: new ObjectId(firmId),
        status: 'available',
        currentChallanId: null, // exclude anything currently out being re-repaired
    };
    if (productId) {
        matchStage.productId = new ObjectId(productId);
    }

    const pipeline = [
        { $match: matchStage },
        { $sort: { productName: 1, serialNumber: 1 } },
        {
            $lookup: {
                from: 'users',
                localField: 'addedByUserId',
                foreignField: '_id',
                as: 'adderInfo'
            }
        },
        { $unwind: { path: '$adderInfo', preserveNullAndEmptyArrays: true } },
        {
            $project: {
                _id: 0,
                id: { $toString: '$_id' },
                productName: 1,
                modelNo: 1,
                companyName: 1,
                serialNumber: 1,
                status: 1,
                addedAt: { $dateToString: { format: "%Y-%m-%d %H:%M", date: "$addedAt" } },
                addedBy: { $ifNull: ['$adderInfo.name', 'Unknown'] },
            }
        }
    ];

    const items = await stockCollection.aggregate(pipeline).toArray();
    return items as ReplacementStockItemDisplay[];
}

/**
 * Marks a replacement stock item as 'used' and links it to a service request.
 * @param stockItemId - ID of the replacement stock item to use.
 * @param firmId - ID of the firm (for verification).
 * @param serviceRequestId - ID of the service request where it's being used.
 * @param originalSerialNumber - The serial number of the item being replaced.
 * @returns The updated stock item document, or null if not found/already used.
 */
export async function markReplacementStockAsUsed(
    stockItemId: string,
    firmId: string,
    serviceRequestId: string,
    originalSerialNumber: string
): Promise<ReplacementStockItem | null> {
    const { db } = await connectToDatabase();
    const stockCollection = db.collection<ReplacementStockItem>('replacementStock');

    // --- CORRECTION: Explicitly cast 'available' to ReplacementStockStatus ---
    const filter = {
        _id: new ObjectId(stockItemId),
        firmId: new ObjectId(firmId),
        status: 'available' as ReplacementStockStatus, // <-- Type assertion added here
        currentChallanId: null, // never hand out a unit that's currently away being re-repaired
    };
    // --- END CORRECTION ---

    // A faulty unit that came back from a service center carries the RMA and serial it came from. Those two
    // fields are about to be overwritten, so they are kept in `origin` for releaseReplacementStockFromRma.
    const update = [
        {
            $set: {
                origin: {
                    $cond: [
                        {
                            $or: [
                                { $ne: [{ $ifNull: ['$serviceRequestId', null] }, null] },
                                { $ne: [{ $ifNull: ['$originalSerialNumber', null] }, null] },
                            ],
                        },
                        {
                            serviceRequestId: { $ifNull: ['$serviceRequestId', null] },
                            originalSerialNumber: { $ifNull: ['$originalSerialNumber', null] },
                        },
                        '$$REMOVE',
                    ],
                },
                status: 'used' as ReplacementStockStatus,
                usedAt: new Date(),
                serviceRequestId: new ObjectId(serviceRequestId),
                originalSerialNumber: { $literal: originalSerialNumber },
            },
        },
    ];

    // Use findOneAndUpdate to get the updated document
    const result = await stockCollection.findOneAndUpdate(
        filter,
        update,
        { returnDocument: 'after' } // Return the document *after* the update
    );

    // findOneAndUpdate returns the document or null if not found/matched
    return result || null;
}


/**
 * Hands an available unit to an on-site ticket as a DOA replacement. Atomic: only
 * a unit that is available and not out at a service center can be taken, so two
 * approvals can never claim the same unit. Returns null when it can't be taken.
 */
export async function reserveReplacementStockForOnSite(params: {
    stockItemId: string;
    firmId: string;
    onSiteRequestId: ObjectId;
    originalSerialNumber: string;
    customerName: string;
}): Promise<ReplacementStockItem | null> {
    const { db } = await connectToDatabase();
    const result = await db.collection<ReplacementStockItem>('replacementStock').findOneAndUpdate(
        {
            _id: new ObjectId(params.stockItemId),
            firmId: new ObjectId(params.firmId),
            status: 'available',
            currentChallanId: null,
        },
        {
            $set: {
                status: 'used',
                usedAt: new Date(),
                usedInOnSiteRequestId: params.onSiteRequestId,
                originalSerialNumber: params.originalSerialNumber,
                usedByCustomerName: params.customerName,
            },
        },
        { returnDocument: 'after' }
    );
    return result || null;
}

/** Puts a unit reserved for an on-site DOA back on the shelf (the DOA was cancelled). */
export async function releaseReplacementStockFromOnSite(
    stockItemId: ObjectId,
    firmId: ObjectId,
    onSiteRequestId: ObjectId
): Promise<boolean> {
    const { db } = await connectToDatabase();
    const result = await db.collection<ReplacementStockItem>('replacementStock').updateOne(
        { _id: stockItemId, firmId, status: 'used', usedInOnSiteRequestId: onSiteRequestId },
        {
            $set: { status: 'available' },
            $unset: { usedAt: '', usedInOnSiteRequestId: '', originalSerialNumber: '', usedByCustomerName: '' },
        }
    );
    return result.matchedCount > 0;
}

type StockProductInput = { productId?: ObjectId | null; productName: string; modelNo?: string; companyName?: string };

/** Works out which product a unit belongs to so a stock record can be created for it. Null if it can't be identified. */
async function resolveStockProduct(db: Db, firmId: ObjectId, p: StockProductInput) {
    if (p.productId) {
        return { productId: p.productId, productName: p.productName, modelNo: p.modelNo || '', companyName: p.companyName || 'Unknown Company' };
    }
    const product = await db.collection<Product>('products').findOne({
        firmId,
        name: { $regex: `^\\s*${p.productName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, $options: 'i' },
        ...(p.modelNo ? { modelNo: p.modelNo } : {}),
    });
    if (!product) return null;
    const company = await db.collection('companies').findOne({ _id: product.companyId });
    return {
        productId: product._id,
        productName: product.name,
        modelNo: product.modelNo,
        companyName: company?.name || p.companyName || 'Unknown Company',
    };
}

const CLEAR_ON_SITE_USE = { usedAt: '', usedInOnSiteRequestId: '', usedByCustomerName: '', transferredToBranchId: '', branchTransferId: '' } as const;

/**
 * Records the dead unit taken back from a DOA as faulty stock ('unrepaired'), so
 * it can be sent to the service center on a transport challan like any other
 * faulty unit. A unit we issued earlier (it already has a stock record) is flipped
 * back; otherwise a new record is created. Returns false if the product can't be
 * identified well enough to create one.
 */
export async function stockFaultyUnitFromOnSite(params: {
    firmId: string;
    userId: string;
    onSiteRequestId?: ObjectId | null;
    serialNumber: string;
    productId?: ObjectId | null;
    productName: string;
    modelNo?: string;
    companyName?: string;
}): Promise<boolean> {
    return stockUnitBackFromOnSite({ ...params, condition: 'faulty' });
}

/**
 * Puts a unit that an on-site service center sent back into the firm's stock: a faulty one as
 * 'unrepaired' (ready for a repair challan), a good surplus one as 'available'.
 */
export async function stockUnitBackFromOnSite(params: {
    firmId: string;
    userId: string;
    onSiteRequestId?: ObjectId | null;
    serialNumber: string;
    productId?: ObjectId | null;
    productName: string;
    modelNo?: string;
    companyName?: string;
    condition: 'faulty' | 'good';
}): Promise<boolean> {
    const serial = params.serialNumber.trim();
    if (!serial) return false;
    const { db } = await connectToDatabase();
    const stock = db.collection<ReplacementStockItem>('replacementStock');
    const firmId = new ObjectId(params.firmId);
    const faulty = params.condition === 'faulty';
    const fields: Record<string, unknown> = { status: faulty ? 'unrepaired' : 'available', currentChallanId: null };
    if (faulty && params.onSiteRequestId) fields.faultyFromOnSiteRequestId = params.onSiteRequestId;

    const existing = await stock.findOne({ firmId, serialNumber: serial });
    if (existing) {
        // A unit that is on the shelf or already away can't also be at the customer's / a center's.
        if (existing.status === 'available' || existing.currentChallanId) return false;
        await stock.updateOne({ _id: existing._id }, { $set: fields, $unset: CLEAR_ON_SITE_USE });
        return true;
    }

    const product = await resolveStockProduct(db, firmId, params);
    if (!product) return false;
    await stock.insertOne({
        firmId,
        ...product,
        serialNumber: serial,
        addedAt: new Date(),
        addedByUserId: new ObjectId(params.userId),
        ...fields,
    } as any);
    return true;
}

/**
 * Sets an available unit aside for an on-site service center (a firm -> center transfer). The status
 * becomes 'used' so RMA, challans and direct bills never see it. Atomic; null if it can't be taken.
 */
export async function reserveReplacementStockForBranch(params: {
    stockItemId: ObjectId;
    firmId: ObjectId;
    branchId: ObjectId;
    transferId: ObjectId;
}): Promise<ReplacementStockItem | null> {
    const { db } = await connectToDatabase();
    const result = await db.collection<ReplacementStockItem>('replacementStock').findOneAndUpdate(
        { _id: params.stockItemId, firmId: params.firmId, status: 'available', currentChallanId: null },
        { $set: { status: 'used', transferredToBranchId: params.branchId, branchTransferId: params.transferId } },
        { returnDocument: 'after' }
    );
    return result || null;
}

/** The transfer was cancelled: the unit is back on the firm's shelf. */
export async function releaseReplacementStockFromBranch(stockItemId: ObjectId, firmId: ObjectId, transferId: ObjectId): Promise<boolean> {
    const { db } = await connectToDatabase();
    const result = await db.collection<ReplacementStockItem>('replacementStock').updateOne(
        { _id: stockItemId, firmId, status: 'used', branchTransferId: transferId },
        { $set: { status: 'available' }, $unset: { transferredToBranchId: '', branchTransferId: '' } }
    );
    return result.matchedCount > 0;
}

/** Mirrors a center's DOA hand-over on the firm's own record of that unit, so the firm stock view shows where it went. */
export async function markBranchUnitUsedOnFirmStock(stockItemId: ObjectId, firmId: ObjectId, p: { onSiteRequestId: ObjectId; customerName: string } | null) {
    const { db } = await connectToDatabase();
    const col = db.collection<ReplacementStockItem>('replacementStock');
    if (p) {
        await col.updateOne(
            { _id: stockItemId, firmId, transferredToBranchId: { $ne: null } },
            { $set: { usedAt: new Date(), usedInOnSiteRequestId: p.onSiteRequestId, usedByCustomerName: p.customerName } }
        );
    } else {
        await col.updateOne(
            { _id: stockItemId, firmId, transferredToBranchId: { $ne: null } },
            { $unset: { usedAt: '', usedInOnSiteRequestId: '', usedByCustomerName: '' } }
        );
    }
}

/**
 * Deletes a replacement stock item. Only available items can be deleted.
 * @param stockItemId - ID of the item to delete.
 * @param firmId - ID of the firm (for verification).
 * @returns True if deletion was successful.
 * @throws Error if item not found, not available, or deletion fails.
 */
export async function deleteReplacementStockItem(stockItemId: string, firmId: string): Promise<boolean> {
    const { db } = await connectToDatabase();
    const stockCollection = db.collection<ReplacementStockItem>('replacementStock');

    const itemToDelete = await stockCollection.findOne({
        _id: new ObjectId(stockItemId),
        firmId: new ObjectId(firmId)
    });

    if (!itemToDelete) {
        throw new Error("Replacement stock item not found or access denied.");
    }

    if (itemToDelete.status !== 'available') {
        throw new Error("Cannot delete a stock item that has already been used or is marked unrepaired.");
    }
    if (itemToDelete.currentChallanId) {
        throw new Error("Cannot delete a stock item that is currently out at a service center.");
    }

    const result = await stockCollection.deleteOne({ _id: new ObjectId(stockItemId) });

    if (result.deletedCount === 0) {
        throw new Error("Failed to delete the replacement stock item.");
    }

    return true;
}

/**
* Retrieves ALL replacement stock items for a firm (used in the main stock view).
* Includes populated user names and RMA code if used.
* @param firmId - ID of the firm.
* @returns Array of all replacement stock items.
*/
export async function getAllReplacementStockForFirm(firmId: string): Promise<ReplacementStockItemDisplay[]> {
    const { db } = await connectToDatabase();
    const stockCollection = db.collection<ReplacementStockItem>('replacementStock');

    const pipeline = [
        { $match: { firmId: new ObjectId(firmId) } },
        { $sort: { status: 1, productName: 1, serialNumber: 1 } }, // Sort by status first
        {
            $lookup: { // Get adder name
                from: 'users',
                localField: 'addedByUserId',
                foreignField: '_id',
                as: 'adderInfo'
            }
        },
        { $unwind: { path: '$adderInfo', preserveNullAndEmptyArrays: true } },
        {
            $lookup: { // Get RMA code if used
                from: 'serviceRequests',
                localField: 'serviceRequestId',
                foreignField: '_id',
                as: 'requestInfo'
            }
        },
        { $unwind: { path: '$requestInfo', preserveNullAndEmptyArrays: true } },
        {
            $lookup: {
                from: 'directStockBills',
                localField: 'directStockBillId',
                foreignField: '_id',
                as: 'directBillInfo'
            }
        },
        { $unwind: { path: '$directBillInfo', preserveNullAndEmptyArrays: true } },
        {
            $lookup: {
                from: 'onSiteRequests',
                localField: 'usedInOnSiteRequestId',
                foreignField: '_id',
                as: 'onSiteUseInfo'
            }
        },
        { $unwind: { path: '$onSiteUseInfo', preserveNullAndEmptyArrays: true } },
        {
            $lookup: {
                from: 'onSiteRequests',
                localField: 'faultyFromOnSiteRequestId',
                foreignField: '_id',
                as: 'onSiteFaultyInfo'
            }
        },
        { $unwind: { path: '$onSiteFaultyInfo', preserveNullAndEmptyArrays: true } },
        {
            $lookup: {
                from: 'onSiteBranches',
                localField: 'transferredToBranchId',
                foreignField: '_id',
                as: 'atBranchInfo'
            }
        },
        { $unwind: { path: '$atBranchInfo', preserveNullAndEmptyArrays: true } },
        {
            $lookup: {
                from: 'branchTransfers',
                localField: 'branchTransferId',
                foreignField: '_id',
                as: 'branchTransferInfo'
            }
        },
        { $unwind: { path: '$branchTransferInfo', preserveNullAndEmptyArrays: true } },
        {
            $project: {
                _id: 0,
                id: { $toString: '$_id' },
                productName: 1,
                modelNo: 1,
                companyName: 1,
                serialNumber: 1,
                status: 1,
                addedAt: { $dateToString: { format: "%Y-%m-%d %H:%M", date: "$addedAt" } },
                addedBy: { $ifNull: ['$adderInfo.name', 'Unknown'] },
                usedAt: {
                    $cond: {
                        if: "$usedAt",
                        then: { $dateToString: { format: "%Y-%m-%d %H:%M", date: "$usedAt" } },
                        else: null
                    }
                },
                usedInRma: { $ifNull: ['$requestInfo.rmaCode', null] },
                usedInOnSite: { $ifNull: ['$onSiteUseInfo.ticketId', null] },
                faultyFromOnSite: { $ifNull: ['$onSiteFaultyInfo.ticketId', null] },
                atBranch: { $ifNull: ['$atBranchInfo.name', null] },
                branchTransferNo: { $ifNull: ['$branchTransferInfo.transferNo', null] },
                usedInDirectBill: { $ifNull: ['$directBillInfo.billNumber', null] },
                directStockBillId: {
                    $cond: {
                        if: "$directStockBillId",
                        then: { $toString: "$directStockBillId" },
                        else: null
                    }
                },
                directBillInvoiceUrl: { $ifNull: ['$directBillInfo.invoiceUrl', null] },
                usedByCustomerName: 1,
                 originalSerialNumber: 1, // Include the original SN it replaced
                repairCycleCount: { $ifNull: ['$repairCycleCount', 0] },
                outForRepair: { $toBool: { $ifNull: ['$currentChallanId', false] } },
            }
        }
    ];

    const items = await stockCollection.aggregate(pipeline).toArray();
    return items as ReplacementStockItemDisplay[];
}

/**
 * Puts a unit that an RMA took as a replacement back on the shelf: the replacement
 * was not saved after all, or it was reopened. Only the RMA that took it can return it.
 */
export async function releaseReplacementStockFromRma(
    stockItemId: string,
    firmId: string,
    serviceRequestId: string,
    session?: ClientSession
): Promise<boolean> {
    if (!ObjectId.isValid(stockItemId)) return false;
    const { db } = await connectToDatabase();
    // The unit goes back to where it came from (see `origin` in markReplacementStockAsUsed). A unit that
    // had no origin loses the two fields; they are not stored as null.
    const result = await db.collection<ReplacementStockItem>("replacementStock").updateOne(
        {
            _id: new ObjectId(stockItemId),
            firmId: new ObjectId(firmId),
            status: "used" as ReplacementStockStatus,
            serviceRequestId: new ObjectId(serviceRequestId),
        },
        [
            {
                $set: {
                    status: "available" as ReplacementStockStatus,
                    serviceRequestId: { $ifNull: ["$origin.serviceRequestId", "$$REMOVE"] },
                    originalSerialNumber: { $ifNull: ["$origin.originalSerialNumber", "$$REMOVE"] },
                },
            },
            { $unset: ["usedAt", "origin"] },
        ],
        { session }
    );
    return result.modifiedCount === 1;
}
