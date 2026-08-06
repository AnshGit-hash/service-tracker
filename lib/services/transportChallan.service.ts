import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import {
    TransportChallan,
    TransportChallanItemReceiveDetails,
    TransportChallanItemReceiveReversal,
} from "@/lib/models/transportChallan.model";
import { ServiceRequest, ServiceStatus } from "@/lib/models/serviceRequest.model";
import { updateServiceRequestItemStatus } from "./serviceRequest.service";
import { addReturnedItemToReplacementStock } from "./replacementStock.service";

const TERMINAL_ITEM_STATUSES: ServiceStatus[] = ['closed', 'rejected_for_service', 'same_day_replacement'];

function getReturnedSerialNumber(item: {
    action: 'repaired' | 'replaced' | 'returned_unrepaired';
    newSerialNumber?: string;
    serialNumber: string;
}) {
    return item.action === 'replaced'
        ? item.newSerialNumber?.trim()
        : item.serialNumber;
}

function statusUpdateBelongsToSerial(update: ServiceRequest['statusUpdates'][number], serialNumber: string) {
    const replacements = Array.isArray(update.details?.replacements) ? update.details.replacements : [];

    return update.details?.item === serialNumber
        || update.details?.serialNumber === serialNumber
        || update.details?.originalSerialNumber === serialNumber
        || replacements.some((replacement: any) =>
            replacement?.oldSerial === serialNumber
            || replacement?.originalSerialNumber === serialNumber
        );
}

function hasTerminalHistory(serviceRequest: ServiceRequest, serialNumber: string) {
    return serviceRequest.statusUpdates.some(update =>
        TERMINAL_ITEM_STATUSES.includes(update.status as ServiceStatus)
        && statusUpdateBelongsToSerial(update, serialNumber)
    );
}

function calculateRequestOverallStatus(servicedProducts: ServiceRequest["servicedProducts"]): ServiceStatus {
    const allItems = servicedProducts.flatMap((p) => p.items);
    if (allItems.length === 0) return "in_for_service";

    const statuses = allItems.map((item) => item.status);
    if (statuses.every((s) => TERMINAL_ITEM_STATUSES.includes(s))) return "closed";

    const precedenceOrder: ServiceStatus[] = ["in_house_repair", "gone_for_service", "back_from_service"];
    for (const status of precedenceOrder) {
        if (statuses.includes(status)) return status;
    }

    return "in_for_service";
}

// UPDATED: Accepts 'search' parameter for server-side filtering
export async function getServiceStock(firmId: string, search: string = "") {
    const { db } = await connectToDatabase();

    // `same_day_replacement` = customer got a new unit; old defective serial stays here
    // until sent to SC via transport challan.
    // Also include legacy `closed` rows that were closed-as-replaced (before the fix).
    const allowedStatuses = ["in_for_service", "same_day_replacement", "closed"];

    const pipeline: any[] = [
        {
            $match: {
                firmId: new ObjectId(firmId),
                "servicedProducts.items.status": {
                    $in: allowedStatuses
                }
            }
        },
        {
            $lookup: {
                from: "contacts",
                localField: "contactId",
                foreignField: "_id",
                as: "contactDetails"
            }
        },
        { $unwind: { path: "$contactDetails", preserveNullAndEmptyArrays: true } },
        { $unwind: "$servicedProducts" },
        { $unwind: "$servicedProducts.items" },
        {
            $match: {
                $or: [
                    {
                        "servicedProducts.items.status": {
                            $in: ["in_for_service", "same_day_replacement"],
                        },
                    },
                    // Legacy: closed + replaced should still be sendable to SC
                    {
                        "servicedProducts.items.status": "closed",
                        $expr: {
                            $gt: [
                                {
                                    $size: {
                                        $filter: {
                                            input: { $ifNull: ["$statusUpdates", []] },
                                            as: "u",
                                            cond: {
                                                $and: [
                                                    {
                                                        $or: [
                                                            {
                                                                $eq: [
                                                                    "$$u.details.item",
                                                                    "$servicedProducts.items.serialNumber",
                                                                ],
                                                            },
                                                            {
                                                                $in: [
                                                                    "$servicedProducts.items.serialNumber",
                                                                    {
                                                                        $map: {
                                                                            input: {
                                                                                $ifNull: [
                                                                                    "$$u.details.replacements",
                                                                                    [],
                                                                                ],
                                                                            },
                                                                            as: "r",
                                                                            in: "$$r.oldSerial",
                                                                        },
                                                                    },
                                                                ],
                                                            },
                                                        ],
                                                    },
                                                    {
                                                        $or: [
                                                            { $eq: ["$$u.details.resolution", "replaced"] },
                                                            { $eq: ["$$u.details.closedAsReplaced", true] },
                                                            { $eq: ["$$u.status", "same_day_replacement"] },
                                                            {
                                                                $gt: [
                                                                    {
                                                                        $size: {
                                                                            $ifNull: [
                                                                                "$$u.details.replacements",
                                                                                [],
                                                                            ],
                                                                        },
                                                                    },
                                                                    0,
                                                                ],
                                                            },
                                                        ],
                                                    },
                                                ],
                                            },
                                        },
                                    },
                                },
                                0,
                            ],
                        },
                    },
                ],
            },
        },
    ];

    // --- Apply Search Filter (Backend Side) ---
    // Keep this item-scoped: statusUpdates is document-level, so a naive match on
    // replacements would return every item on the same RMA.
    if (search.trim()) {
        const term = search.trim();
        const regex = new RegExp(term, 'i');
        pipeline.push({
            $match: {
                $or: [
                    { "servicedProducts.items.serialNumber": regex },
                    { "rmaCode": regex },
                    {
                        $expr: {
                            $gt: [
                                {
                                    $size: {
                                        $filter: {
                                            input: { $ifNull: ["$statusUpdates", []] },
                                            as: "u",
                                            cond: {
                                                $gt: [
                                                    {
                                                        $size: {
                                                            $filter: {
                                                                input: {
                                                                    $ifNull: [
                                                                        "$$u.details.replacements",
                                                                        [],
                                                                    ],
                                                                },
                                                                as: "r",
                                                                cond: {
                                                                    $and: [
                                                                        // Only this item's replacement row
                                                                        {
                                                                            $eq: [
                                                                                "$$r.oldSerial",
                                                                                "$servicedProducts.items.serialNumber",
                                                                            ],
                                                                        },
                                                                        {
                                                                            $or: [
                                                                                {
                                                                                    $regexMatch: {
                                                                                        input: {
                                                                                            $ifNull: [
                                                                                                "$$r.newSerial",
                                                                                                "",
                                                                                            ],
                                                                                        },
                                                                                        regex: term,
                                                                                        options: "i",
                                                                                    },
                                                                                },
                                                                                {
                                                                                    $regexMatch: {
                                                                                        input: {
                                                                                            $ifNull: [
                                                                                                "$$r.oldSerial",
                                                                                                "",
                                                                                            ],
                                                                                        },
                                                                                        regex: term,
                                                                                        options: "i",
                                                                                    },
                                                                                },
                                                                            ],
                                                                        },
                                                                    ],
                                                                },
                                                            },
                                                        },
                                                    },
                                                    0,
                                                ],
                                            },
                                        },
                                    },
                                },
                                0,
                            ],
                        },
                    },
                    {
                        $expr: {
                            $gt: [
                                {
                                    $size: {
                                        $filter: {
                                            input: { $ifNull: ["$statusUpdates", []] },
                                            as: "u",
                                            cond: {
                                                $and: [
                                                    {
                                                        $eq: [
                                                            "$$u.details.item",
                                                            "$servicedProducts.items.serialNumber",
                                                        ],
                                                    },
                                                    {
                                                        $regexMatch: {
                                                            input: {
                                                                $ifNull: [
                                                                    "$$u.details.newSerialNumber",
                                                                    "",
                                                                ],
                                                            },
                                                            regex: term,
                                                            options: "i",
                                                        },
                                                    },
                                                ],
                                            },
                                        },
                                    },
                                },
                                0,
                            ],
                        },
                    },
                ],
            },
        });
    }

    // Continue with projection and sorting
    pipeline.push(
        {
            $addFields: {
                customerNewSerial: {
                    $let: {
                        vars: {
                            matchedUpdates: {
                                $filter: {
                                    input: { $ifNull: ["$statusUpdates", []] },
                                    as: "u",
                                    cond: {
                                        $or: [
                                            {
                                                $eq: [
                                                    "$$u.details.item",
                                                    "$servicedProducts.items.serialNumber",
                                                ],
                                            },
                                            {
                                                $in: [
                                                    "$servicedProducts.items.serialNumber",
                                                    {
                                                        $map: {
                                                            input: {
                                                                $ifNull: ["$$u.details.replacements", []],
                                                            },
                                                            as: "r",
                                                            in: "$$r.oldSerial",
                                                        },
                                                    },
                                                ],
                                            },
                                        ],
                                    },
                                },
                            },
                        },
                        in: {
                            $let: {
                                vars: {
                                    firstRep: {
                                        $arrayElemAt: [
                                            {
                                                $ifNull: [
                                                    {
                                                        $arrayElemAt: [
                                                            "$$matchedUpdates.details.replacements",
                                                            0,
                                                        ],
                                                    },
                                                    [],
                                                ],
                                            },
                                            0,
                                        ],
                                    },
                                },
                                in: { $ifNull: ["$$firstRep.newSerial", ""] },
                            },
                        },
                    },
                },
            },
        },
        {
            $project: {
                _id: 0,
                serviceRequestId: "$_id",
                rmaCode: "$rmaCode",
                customerName: { $ifNull: ["$contactDetails.name", "Unknown"] },
                productId: "$servicedProducts.productId",
                productName: "$servicedProducts.productName",
                modelNo: "$servicedProducts.modelNo",
                companyName: "$servicedProducts.companyName",
                serialNumber: "$servicedProducts.items.serialNumber",
                customerNewSerial: 1,
                problemDescription: "$servicedProducts.items.problemDescription",
                status: "$servicedProducts.items.status",
                inWarranty: "$servicedProducts.items.inWarranty",
                createdAt: "$createdAt"
            }
        },
        // Sort by Creation Date (Newest First)
        {
            $sort: { createdAt: -1 }
        }
    );

    const stockItems = await db.collection<ServiceRequest>("serviceRequests").aggregate(pipeline).toArray();

    return stockItems;
}

async function getMaxTransportChallanSequence(db: any, firmId: string, year: number): Promise<number> {
    const prefix = `TC-${year}-`;
    const existing = await db.collection("transportChallans")
        .find(
            { firmId: new ObjectId(firmId), challanNumber: { $regex: `^${prefix}` } },
            { projection: { challanNumber: 1 } }
        )
        .toArray();

    let maxSeq = 0;
    for (const doc of existing) {
        const seq = parseInt(String(doc.challanNumber).split("-")[2], 10);
        if (!Number.isNaN(seq) && seq > maxSeq) maxSeq = seq;
    }
    return maxSeq;
}

async function getNextTransportChallanNumber(firmId: string): Promise<string> {
    const { db } = await connectToDatabase();
    const year = new Date().getFullYear();
    const counterId = `transport-challan:${firmId}:${year}`;
    const counters = db.collection<{ _id: string; sequenceValue: number }>("counters");

    // Floor the counter at the highest existing sequence so deleted rows / legacy count-based
    // numbering cannot reuse numbers that are still in the database.
    const maxSeq = await getMaxTransportChallanSequence(db, firmId, year);
    await counters.updateOne(
        { _id: counterId },
        {
            $max: { sequenceValue: maxSeq },
            $setOnInsert: { createdAt: new Date() },
            $set: { updatedAt: new Date() },
        },
        { upsert: true }
    );

    const counter = await counters.findOneAndUpdate(
        { _id: counterId },
        {
            $inc: { sequenceValue: 1 },
            $set: { updatedAt: new Date() },
        },
        { returnDocument: "after" }
    );

    const sequenceValue = counter?.sequenceValue ?? maxSeq + 1;
    return `TC-${year}-${String(sequenceValue).padStart(4, "0")}`;
}

export async function createTransportChallan(data: any, firmId: string, userId: string) {
    const { db } = await connectToDatabase();

    const { serviceCenterId, serviceCenterName, items, notes, weight } = data;

    if (!serviceCenterId || !items || items.length === 0) {
        throw new Error("Service Center and at least one item are required.");
    }

    const challanNumber = await getNextTransportChallanNumber(firmId);

    const newChallan: Omit<TransportChallan, "_id"> = {
        firmId: new ObjectId(firmId),
        challanNumber,
        serviceCenterId: new ObjectId(serviceCenterId),
        serviceCenterName,
        
        items: items.map((item: any) => ({
            serviceRequestId: new ObjectId(item.serviceRequestId),
            rmaCode: item.rmaCode,
            customerName: item.customerName,
            serialNumber: item.serialNumber,
            productName: item.productName,
            modelNo: item.modelNo,
            problemDescription: item.problemDescription,
            quantity: 1,
            startingStatus: item.status
        })),
        notes: notes || "",
        weight: weight || "",
        status: 'open',
        createdAt: new Date(),
        updatedAt: new Date(),
        createdByUserId: new ObjectId(userId)
    };

    try {
        const result = await db.collection("transportChallans").insertOne(newChallan as any);
        return { ...newChallan, _id: result.insertedId };
    } catch (err: any) {
        if (err?.code === 11000) {
            throw new Error("Duplicate challan number detected. Please try again.");
        }
        throw err;
    }
}

export async function getTransportChallans(firmId: string) {
    const { db } = await connectToDatabase();
    return await db.collection("transportChallans")
        .find({ firmId: new ObjectId(firmId) })
        .sort({ createdAt: -1 })
        .toArray();
}

export async function updateTransportChallan(id: string, firmId: string, data: any) {
    const { db } = await connectToDatabase();
    const { items, serviceCenterId, serviceCenterName, notes, weight } = data;

    // UPDATED: Invalidate the PDF when updating so the user is forced to regenerate it
    const updateDoc: any = {
        updatedAt: new Date(),
        pdfUrl: null // <--- Forces "Regenerate PDF" button to appear on frontend
    };

    if (items) updateDoc.items = items.map((item: any) => ({ ...item, serviceRequestId: new ObjectId(item.serviceRequestId) }));
    if (serviceCenterId) updateDoc.serviceCenterId = new ObjectId(serviceCenterId);
    if (serviceCenterName) updateDoc.serviceCenterName = serviceCenterName;
    if (notes !== undefined) updateDoc.notes = notes;
    if (weight !== undefined) updateDoc.weight = weight;

    const result = await db.collection("transportChallans").updateOne(
        { _id: new ObjectId(id), firmId: new ObjectId(firmId) },
        { $set: updateDoc }
    );

    if (result.matchedCount === 0) throw new Error("Challan not found.");
    return true;
}

export async function deleteTransportChallan(id: string, firmId: string) {
    const { db } = await connectToDatabase();
    const result = await db.collection("transportChallans").deleteOne({
        _id: new ObjectId(id),
        firmId: new ObjectId(firmId)
    });

    if (result.deletedCount === 0) throw new Error("Challan not found.");
    return true;
}

// --- UPDATED FUNCTION ---
export async function updateTransportChallanStatus(id: string, firmId: string, status: 'sent' | 'closed') {
    const { db } = await connectToDatabase();

    // 1. Fetch the challan first to get the items
    const challan = await db.collection<TransportChallan>("transportChallans").findOne({ 
        _id: new ObjectId(id), 
        firmId: new ObjectId(firmId) 
    });

    if (!challan) throw new Error("Challan not found.");

    // 2. Perform the status update on the Challan itself
    const result = await db.collection("transportChallans").updateOne(
        { _id: new ObjectId(id), firmId: new ObjectId(firmId) },
        { $set: { status, updatedAt: new Date() } }
    );

    if (result.matchedCount === 0) throw new Error("Challan not found.");

    // 3. LOGIC: If marking as 'sent', automatically update the Service Request Items
    //    for internal tracking only. Transport challan movements should not
    //    trigger customer-facing notifications.
    if (status === 'sent') {
        const userId = challan.createdByUserId.toString(); 

        for (const item of challan.items) {

            const serviceRequest = await db.collection<ServiceRequest>("serviceRequests").findOne({
                _id: item.serviceRequestId,
                firmId: new ObjectId(firmId)
            });
            const currentServiceItem = serviceRequest?.servicedProducts
                .flatMap(product => product.items)
                .find(serviceItem => serviceItem.serialNumber === item.serialNumber);

            if (!currentServiceItem) {
                console.log(`Skipping ${item.serialNumber}; current service item was not found.`);
                continue;
            }

            if (TERMINAL_ITEM_STATUSES.includes(currentServiceItem.status)) {
                console.log(`Skipping sent-status update for ${item.serialNumber}; current status is terminal (${currentServiceItem.status}).`);
                continue; 
            }

            // For standard active items, update status to 'gone_for_service'
            // without notifying the customer.
            if (currentServiceItem.status === 'in_for_service') {
                try {
                    await updateServiceRequestItemStatus(
                        item.serviceRequestId.toString(),
                        item.serialNumber,
                        firmId,
                        userId, 
                        'gone_for_service', // New Status
                        { 
                            note: `Dispatched to Service Center: ${challan.serviceCenterName}`,
                            challanNumber: challan.challanNumber 
                        },
                        undefined,
                        false
                    );
                } catch (error) {
                    console.error(`Failed to auto-update item ${item.serialNumber} to gone_for_service:`, error);
                    // Continue to next item even if one fails
                }
            } else {
                console.log(`Skipping sent-status update for ${item.serialNumber}; current status is ${currentServiceItem.status}.`);
            }
        }
    }

    return true;
}

// --- NEW FUNCTION: Handling "Receive" Actions ---
export async function receiveTransportChallanItems(
    firmId: string,
    userId: string,
    receivedItems: {
        originChallanId: string;
        serialNumber: string;
        action: 'repaired' | 'replaced' | 'returned_unrepaired';
        repairCost: string;
        newSerialNumber: string;
        remarks: string;
    }[]
) {
    const { db } = await connectToDatabase();
    const receivedAt = new Date();

    const itemsByChallan: Record<string, typeof receivedItems> = {};
    for (const item of receivedItems) {
        if (!itemsByChallan[item.originChallanId]) itemsByChallan[item.originChallanId] = [];
        itemsByChallan[item.originChallanId].push(item);
    }

    for (const challanId of Object.keys(itemsByChallan)) {
        const items = itemsByChallan[challanId];
        const challanOid = new ObjectId(challanId);

        const challan = await db.collection<TransportChallan>("transportChallans").findOne({
            _id: challanOid,
            firmId: new ObjectId(firmId)
        });

        if (!challan) continue;

        for (const item of items) {
            const originalItem = challan.items.find(i => i.serialNumber === item.serialNumber);
            if (!originalItem) continue;

            const receiveDetails: TransportChallanItemReceiveDetails = {
                action: item.action,
                repairCost: parseFloat(item.repairCost) || 0,
                newSerialNumber: item.newSerialNumber || "",
                remarks: item.remarks || "",
                receivedAt,
                receivedByUserId: new ObjectId(userId)
            };

            await db.collection("transportChallans").updateOne(
                { _id: challanOid, "items.serialNumber": item.serialNumber },
                {
                    $set: {
                        "items.$.received": true,
                        "items.$.receiveDetails": receiveDetails
                    }
                }
            );

            const serviceRequestId = originalItem.serviceRequestId;
            const serviceRequest = await db.collection<ServiceRequest>("serviceRequests").findOne({
                _id: serviceRequestId
            });

            if (!serviceRequest) continue;

            const product = serviceRequest.servicedProducts.find(p => p.items.some(i => i.serialNumber === item.serialNumber));
            const serviceItem = product?.items.find(i => i.serialNumber === item.serialNumber);

            if (!serviceItem) continue;

            const isCurrentlyTerminal = TERMINAL_ITEM_STATUSES.includes(serviceItem.status);
            const startedAsTerminal = originalItem.startingStatus ? TERMINAL_ITEM_STATUSES.includes(originalItem.startingStatus) : false;
            const hasTerminalStatusHistory = hasTerminalHistory(serviceRequest, item.serialNumber);
            const wasReplacement = serviceItem.status === 'same_day_replacement'
                || originalItem.startingStatus === 'same_day_replacement'
                || serviceRequest.statusUpdates.some(u =>
                    u.status === 'same_day_replacement' && statusUpdateBelongsToSerial(u, item.serialNumber)
                );

            if (wasReplacement || isCurrentlyTerminal || startedAsTerminal || hasTerminalStatusHistory) {
                const returnedSerialNumber = getReturnedSerialNumber(item);

                if (!returnedSerialNumber) {
                    throw new Error(`A new serial number is required for replaced item ${item.serialNumber}.`);
                }

                await addReturnedItemToReplacementStock({
                    firmId,
                    userId,
                    productId: product.productId.toString(),
                    productName: product.productName,
                    modelNo: product.modelNo,
                    companyName: product.companyName,
                    serialNumber: returnedSerialNumber,
                    serviceRequestId: serviceRequestId.toString(),
                    originalSerialNumber: item.serialNumber
                });

                console.log(`Terminal/replacement item ${item.serialNumber} (current: ${serviceItem.status}, starting: ${originalItem.startingStatus || "unknown"}) was received into replacement stock as ${returnedSerialNumber}.`);
            } else {
                await updateServiceRequestItemStatus(
                    serviceRequestId.toString(),
                    item.serialNumber,
                    firmId,
                    userId,
                    'back_from_service',
                    {
                        notes: `Received from Service Center via Challan ${challan.challanNumber}`,
                        repairCost: receiveDetails.repairCost,
                        serviceCenterAction: item.action
                    },
                    undefined,
                    false
                );
            }
        }

        const updatedChallan = await db.collection<TransportChallan>("transportChallans").findOne({ _id: challanOid });
        if (updatedChallan) {
            const allReceived = updatedChallan.items.every(i => i.received);
            const anyReceived = updatedChallan.items.some(i => i.received);
            const newStatus = allReceived ? 'fully_received' : (anyReceived ? 'partially_received' : updatedChallan.status);

            if (newStatus !== updatedChallan.status) {
                await db.collection("transportChallans").updateOne(
                    { _id: challanOid },
                    { $set: { status: newStatus } }
                );
            }
        }
    }

    return true;
}

export async function reverseReceivedTransportChallanItem(params: {
    firmId: string;
    userId: string;
    challanId: string;
    serialNumber: string;
    reason?: string;
}) {
    const { firmId, userId, challanId, serialNumber, reason } = params;
    const { client, db } = await connectToDatabase();
    const now = new Date();
    const session = client.startSession();

    try {
        await session.withTransaction(async () => {
            const challan = await db.collection<TransportChallan>("transportChallans").findOne(
                { _id: new ObjectId(challanId), firmId: new ObjectId(firmId) },
                { session }
            );
            if (!challan) throw new Error("Transport challan not found.");

            const challanItem = challan.items.find((i) => i.serialNumber === serialNumber);
            if (!challanItem) throw new Error("Item not found on the selected challan.");
            if (!challanItem.received || !challanItem.receiveDetails) {
                throw new Error("This item is not marked as received.");
            }

            const serviceRequest = await db.collection<ServiceRequest>("serviceRequests").findOne(
                { _id: challanItem.serviceRequestId, firmId: new ObjectId(firmId) },
                { session }
            );
            if (!serviceRequest) throw new Error("Linked service request not found.");

            const productIndex = serviceRequest.servicedProducts.findIndex((p) =>
                p.items.some((i) => i.serialNumber === serialNumber)
            );
            if (productIndex < 0) throw new Error("Service item not found in linked request.");

            const itemIndex = serviceRequest.servicedProducts[productIndex].items.findIndex(
                (i) => i.serialNumber === serialNumber
            );
            const currentItem = serviceRequest.servicedProducts[productIndex].items[itemIndex];
            if (currentItem.status !== "back_from_service") {
                throw new Error(
                    "Only items currently in 'back_from_service' can be reversed from transport receive history."
                );
            }

            const relatedBackUpdates = serviceRequest.statusUpdates
                .filter(
                    (u) =>
                        u.status === "back_from_service" &&
                        statusUpdateBelongsToSerial(u, serialNumber) &&
                        (u.details?.challanNumber === challan.challanNumber ||
                            String(u.details?.notes || "").includes(challan.challanNumber))
                )
                .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

            const latestBackUpdate = relatedBackUpdates[0];
            if (!latestBackUpdate) {
                throw new Error(
                    "Could not verify that this 'back_from_service' status came from this challan receive entry."
                );
            }

            const previousStatus = (latestBackUpdate.details?.from as ServiceStatus) || "gone_for_service";
            const allowedPrevious: ServiceStatus[] = ["gone_for_service", "in_house_repair", "in_for_service"];
            const restoreStatus = allowedPrevious.includes(previousStatus) ? previousStatus : "gone_for_service";

            const updatedServicedProducts = serviceRequest.servicedProducts.map((product, pIdx) => ({
                ...product,
                items: product.items.map((item, iIdx) => {
                    if (pIdx === productIndex && iIdx === itemIndex) {
                        return { ...item, status: restoreStatus };
                    }
                    return item;
                }),
            }));

            const updatedStatusUpdates = [
                ...serviceRequest.statusUpdates,
                {
                    _id: new ObjectId(),
                    status: restoreStatus,
                    updatedAt: now,
                    updatedByUserId: new ObjectId(userId),
                    details: {
                        item: serialNumber,
                        from: "back_from_service",
                        to: restoreStatus,
                        note: `Transport receive entry reversed for challan ${challan.challanNumber}.`,
                        reversalReason: reason || "",
                        reversalOfReceiveAt: challanItem.receiveDetails.receivedAt,
                    },
                },
            ];

            const nextOverallStatus = calculateRequestOverallStatus(updatedServicedProducts);

            await db.collection<ServiceRequest>("serviceRequests").updateOne(
                { _id: serviceRequest._id, firmId: new ObjectId(firmId) },
                {
                    $set: {
                        servicedProducts: updatedServicedProducts,
                        statusUpdates: updatedStatusUpdates,
                        status: nextOverallStatus,
                        updatedAt: now,
                    },
                },
                { session }
            );

            const reversalLog: TransportChallanItemReceiveReversal = {
                reversedAt: now,
                reversedByUserId: new ObjectId(userId),
                reason: reason || "",
                previousReceiveDetails: challanItem.receiveDetails,
            };

            await db.collection<TransportChallan>("transportChallans").updateOne(
                { _id: challan._id, firmId: new ObjectId(firmId), "items.serialNumber": serialNumber },
                {
                    $set: {
                        "items.$.received": false,
                        updatedAt: now,
                    },
                    $unset: {
                        "items.$.receiveDetails": "",
                    },
                    $push: {
                        "items.$.receiveReversalHistory": reversalLog,
                    },
                },
                { session }
            );

            const refreshedChallan = await db.collection<TransportChallan>("transportChallans").findOne(
                { _id: challan._id, firmId: new ObjectId(firmId) },
                { session }
            );
            if (refreshedChallan) {
                const allReceived = refreshedChallan.items.every((i) => i.received);
                const anyReceived = refreshedChallan.items.some((i) => i.received);
                const status = allReceived ? "fully_received" : anyReceived ? "partially_received" : "sent";
                await db.collection<TransportChallan>("transportChallans").updateOne(
                    { _id: refreshedChallan._id, firmId: new ObjectId(firmId) },
                    { $set: { status, updatedAt: now } },
                    { session }
                );
            }
        });
    } finally {
        await session.endSession();
    }

    return true;
}
