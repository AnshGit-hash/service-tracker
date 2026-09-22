import { connectToDatabase } from "@/lib/mongodb";
import { notifyChallanSent } from "@/lib/services/notification-events";
import { ObjectId } from "mongodb";
import {
    TransportChallan,
    TransportChallanDispatchDetails,
    TransportChallanItemReceiveDetails,
    TransportChallanItemReceiveReversal,
    TransportDispatchMode,
} from "@/lib/models/transportChallan.model";
import { ServiceRequest, ServiceStatus, StatusUpdate } from "@/lib/models/serviceRequest.model";
import { updateServiceRequestItemStatus } from "./serviceRequest.service";
import { addReturnedItemToReplacementStock } from "./replacementStock.service";
import { allocateEvenly } from "@/lib/utils/service-charges";
import { normalizeSerial } from "@/lib/utils";

const TERMINAL_ITEM_STATUSES: ServiceStatus[] = ['closed', 'rejected_for_service', 'same_day_replacement'];

export interface TransportLogisticsInput {
    mode: TransportDispatchMode;
    courierName?: string;
    docketNumber?: string;
    personName?: string;
    totalCourierCharge?: number | string;
}

function normalizeLogistics(input?: TransportLogisticsInput | null): {
    mode: TransportDispatchMode;
    courierName: string;
    docketNumber: string;
    personName: string;
    totalCourierCharge: number;
} {
    const mode: TransportDispatchMode = input?.mode === "hand_carry" ? "hand_carry" : "courier";
    const courierName = String(input?.courierName || "").trim();
    const docketNumber = String(input?.docketNumber || "").trim();
    const personName = String(input?.personName || "").trim();
    const totalCourierCharge = Math.max(0, Number(input?.totalCourierCharge) || 0);

    if (mode === "courier") {
        if (!courierName && !docketNumber && totalCourierCharge <= 0) {
            // Allow empty courier details only when charge is also 0 — still valid for "no charge recorded"
        }
    } else if (!personName) {
        throw new Error("Please enter the name of the person carrying the items.");
    }

    return { mode, courierName, docketNumber, personName, totalCourierCharge };
}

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
    const target = normalizeSerial(serialNumber);

    return normalizeSerial(update.details?.item) === target
        || normalizeSerial(update.details?.serialNumber) === target
        || normalizeSerial(update.details?.originalSerialNumber) === target
        || replacements.some((replacement: any) =>
            normalizeSerial(replacement?.oldSerial) === target
            || normalizeSerial(replacement?.originalSerialNumber) === target
        );
}

function hasTerminalHistory(serviceRequest: ServiceRequest, serialNumber: string) {
    return serviceRequest.statusUpdates.some(update =>
        TERMINAL_ITEM_STATUSES.includes(update.status as ServiceStatus)
        && statusUpdateBelongsToSerial(update, serialNumber)
        && !update.details?.reversed
        && !update.details?.voided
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

async function getBlockedSerialsForFirm(params: {
    db: any;
    firmId: string;
    serialNumbers: string[];
    excludeChallanId?: string;
}): Promise<Set<string>> {
    const { db, firmId, serialNumbers, excludeChallanId } = params;
    const uniqueSerials = [...new Set(serialNumbers.map((s) => String(s).trim()).filter(Boolean))];
    if (uniqueSerials.length === 0) return new Set();

    const firmObjectId = new ObjectId(firmId);
    const uniqueSerialSet = new Set(uniqueSerials);

    // Find transport challans (for this firm) that already include any of these serials.
    // Then check the linked service request (RMA) status for each occurrence:
    // - block the serial if the linked RMA is NOT `closed`
    // - allow the serial if the linked RMA IS `closed` (new RMA cycle is fine)
    const challanQuery: Record<string, any> = {
        firmId: firmObjectId,
        "items.serialNumber": { $in: uniqueSerials },
    };
    if (excludeChallanId) {
        challanQuery._id = { $ne: new ObjectId(excludeChallanId) };
    }

    const challans = await db
        .collection<TransportChallan>("transportChallans")
        .find(challanQuery, { projection: { status: 1, items: 1 } })
        .toArray();

    if (challans.length === 0) return new Set();

    const occurrences: Array<{ serialNumber: string; serviceRequestId: ObjectId }> = [];
    const serviceRequestIdSet = new Set<string>();

    for (const challan of challans) {
        for (const it of challan.items || []) {
            const serial = String(it.serialNumber || "").trim();
            if (!serial || !uniqueSerialSet.has(serial)) continue;
            if (!it.serviceRequestId) continue;
            occurrences.push({ serialNumber: serial, serviceRequestId: it.serviceRequestId });
            serviceRequestIdSet.add(String(it.serviceRequestId));
        }
    }

    if (occurrences.length === 0) return new Set();

    const serviceRequestIds = [...serviceRequestIdSet].map((id) => new ObjectId(id));
    const serviceRequests = await db.collection<ServiceRequest>("serviceRequests").find(
        { firmId: firmObjectId, _id: { $in: serviceRequestIds } },
        { projection: { status: 1 } }
    ).toArray();

    const statusByServiceRequestId = new Map<string, ServiceStatus>();
    for (const sr of serviceRequests) {
        statusByServiceRequestId.set(String(sr._id), sr.status);
    }

    const blockedSerials = new Set<string>();
    for (const occ of occurrences) {
        const linkedStatus = statusByServiceRequestId.get(String(occ.serviceRequestId));
        if (linkedStatus && linkedStatus !== "closed") blockedSerials.add(occ.serialNumber);
    }

    return blockedSerials;
}

async function appendServiceRequestChargeUpdate(params: {
    db: any;
    serviceRequestId: ObjectId;
    firmId: string;
    userId: string;
    serialNumber: string;
    status: ServiceStatus | "informationUpdated";
    details: Record<string, any>;
}) {
    const { db, serviceRequestId, firmId, userId, serialNumber, status, details } = params;
    const entry: StatusUpdate = {
        _id: new ObjectId(),
        status,
        updatedAt: new Date(),
        updatedByUserId: new ObjectId(userId),
        details: {
            ...details,
            item: serialNumber,
        },
    };

    await db.collection("serviceRequests").updateOne(
        { _id: serviceRequestId, firmId: new ObjectId(firmId) },
        {
            $push: { statusUpdates: entry },
            $set: { updatedAt: new Date() },
        }
    );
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
        // Typed or scanned text is matched as written: "SN+1" or "(" must not be read as a pattern.
        const term = search.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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

    // Prevent serials from appearing in the "create challan" list if they are already
    // assigned in another transport challan, unless the linked previous RMA cycle is `closed`.
    const serialsInStock = stockItems
        .map((i) => String(i.serialNumber || "").trim())
        .filter(Boolean);

    const blockedSerials = await getBlockedSerialsForFirm({
        db,
        firmId,
        serialNumbers: serialsInStock,
    });

    return stockItems.filter((i) => {
        const serial = String(i.serialNumber || "").trim();
        return serial ? !blockedSerials.has(serial) : true;
    });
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

export async function createTransportChallan(data: any, firmId: string, userId: string, creatorName?: string) {
    const { db } = await connectToDatabase();

    const { serviceCenterId, serviceCenterName, items, notes, weight } = data;

    if (!serviceCenterId || !items || items.length === 0) {
        throw new Error("Service Center and at least one item are required.");
    }

    // Hard guard: the same serial should not be present in two transport challans,
    // unless the linked previous RMA cycle is already `closed`.
    const serialsToAdd = items
        .map((item: any) => String(item?.serialNumber || "").trim())
        .filter(Boolean);

    if (serialsToAdd.length > 0) {
        const blockedSerials = await getBlockedSerialsForFirm({
            db,
            firmId,
            serialNumbers: serialsToAdd,
        });

        const blockedInRequest = [...new Set(serialsToAdd.filter((s) => blockedSerials.has(s)))];
        if (blockedInRequest.length > 0) {
            throw new Error(
                `These serial numbers are already present in another transport challan (for non-closed RMA cycles): ${blockedInRequest.join(
                    ", "
                )}`
            );
        }
    }

    const challanNumber = await getNextTransportChallanNumber(firmId);

    let resolvedCreatorName = String(creatorName || "").trim();
    if (!resolvedCreatorName) {
        const creator = await db.collection("users").findOne(
            { _id: new ObjectId(userId) },
            { projection: { name: 1 } }
        );
        resolvedCreatorName = String(creator?.name || "").trim();
    }

    const newChallan: Omit<TransportChallan, "_id"> = {
        firmId: new ObjectId(firmId),
        challanNumber,
        serviceCenterId: new ObjectId(serviceCenterId),
        serviceCenterName,
        
        items: items.map((item: any) => ({
            serviceRequestId: new ObjectId(item.serviceRequestId),
            rmaCode: item.rmaCode,
            customerName: item.customerName,
            serialNumber: normalizeSerial(item.serialNumber),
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
        createdByUserId: new ObjectId(userId),
        createdByName: resolvedCreatorName || undefined,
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

function deriveTransportChallanReceiveStatus(
    items: Array<{ received?: boolean }>,
    currentStatus: TransportChallan["status"]
): TransportChallan["status"] {
    // Open / closed challans without receives keep their status.
    if (currentStatus === "open" || currentStatus === "closed") {
        const anyReceivedWhileOpen = items.some((i) => i.received);
        if (!anyReceivedWhileOpen) return currentStatus;
    }

    if (!items.length) {
        return currentStatus === "open" ? "open" : "sent";
    }

    const allReceived = items.every((i) => i.received);
    const anyReceived = items.some((i) => i.received);

    if (allReceived) return "fully_received";
    if (anyReceived) return "partially_received";
    return "sent";
}

export async function updateTransportChallan(id: string, firmId: string, data: any) {
    const { db } = await connectToDatabase();
    const { items, serviceCenterId, serviceCenterName, notes, weight } = data;

    const existing = await db.collection<TransportChallan>("transportChallans").findOne({
        _id: new ObjectId(id),
        firmId: new ObjectId(firmId),
    });
    if (!existing) throw new Error("Challan not found.");

    // UPDATED: Invalidate the PDF when updating so the user is forced to regenerate it
    const updateDoc: any = {
        updatedAt: new Date(),
        pdfUrl: null // <--- Forces "Regenerate PDF" button to appear on frontend
    };

    if (items) {
        const existingByKey = new Map(
            (existing.items || []).map((item) => [
                `${String(item.serviceRequestId)}::${String(item.serialNumber).trim()}`,
                item,
            ])
        );

        // Do not drop already-received lines via edit — reverse them first.
        for (const oldItem of existing.items || []) {
            if (!oldItem.received) continue;
            const key = `${String(oldItem.serviceRequestId)}::${String(oldItem.serialNumber).trim()}`;
            const stillPresent = items.some((item: any) => {
                const sid = String(item.serviceRequestId?.$oid || item.serviceRequestId || "");
                return `${sid}::${String(item.serialNumber || "").trim()}` === key;
            });
            if (!stillPresent) {
                throw new Error(
                    `Cannot remove already-received serial ${oldItem.serialNumber} from this challan. Reverse the receive entry first.`
                );
            }
        }

        const serialsToCheck = items
            .map((item: any) => String(item?.serialNumber || "").trim())
            .filter(Boolean);
        if (serialsToCheck.length > 0) {
            const blockedSerials = await getBlockedSerialsForFirm({
                db,
                firmId,
                serialNumbers: serialsToCheck,
                excludeChallanId: id,
            });
            const blockedInRequest = [...new Set(serialsToCheck.filter((s: string) => blockedSerials.has(s)))];
            if (blockedInRequest.length > 0) {
                throw new Error(
                    `These serial numbers are already present in another transport challan (for non-closed RMA cycles): ${blockedInRequest.join(
                        ", "
                    )}`
                );
            }
        }

        updateDoc.items = items.map((item: any) => {
            const serviceRequestId = new ObjectId(item.serviceRequestId);
            const serialNumber = String(item.serialNumber || "").trim();
            const key = `${String(serviceRequestId)}::${serialNumber}`;
            const previous = existingByKey.get(key);

            return {
                serviceRequestId,
                rmaCode: item.rmaCode,
                customerName: item.customerName,
                serialNumber,
                productName: item.productName,
                modelNo: item.modelNo,
                problemDescription: item.problemDescription,
                quantity: item.quantity || 1,
                startingStatus: item.startingStatus || item.status,
                allocatedOutboundCourierCharge: previous?.allocatedOutboundCourierCharge,
                // Preserve receive history when the same line stays on the challan
                received: previous?.received || false,
                receiveDetails: previous?.receiveDetails,
                receiveReversalHistory: previous?.receiveReversalHistory,
            };
        });
    }

    if (serviceCenterId) updateDoc.serviceCenterId = new ObjectId(serviceCenterId);
    if (serviceCenterName) updateDoc.serviceCenterName = serviceCenterName;
    if (notes !== undefined) updateDoc.notes = notes;
    if (weight !== undefined) updateDoc.weight = weight;

    // Keep receive status aligned with current item list (including after reverse + remove).
    const itemsForStatus = updateDoc.items || existing.items || [];
    if (
        updateDoc.items ||
        existing.status === "sent" ||
        existing.status === "partially_received" ||
        existing.status === "fully_received"
    ) {
        updateDoc.status = deriveTransportChallanReceiveStatus(itemsForStatus, existing.status);
    }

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
export async function updateTransportChallanStatus(
    id: string,
    firmId: string,
    status: "sent" | "closed",
    userId?: string,
    logistics?: TransportLogisticsInput | null
) {
    const { db } = await connectToDatabase();

    // 1. Fetch the challan first to get the items
    const challan = await db.collection<TransportChallan>("transportChallans").findOne({
        _id: new ObjectId(id),
        firmId: new ObjectId(firmId),
    });

    if (!challan) throw new Error("Challan not found.");

    const actorUserId = userId || challan.createdByUserId.toString();
    const now = new Date();
    let dispatchDetails: TransportChallanDispatchDetails | undefined;
    let allocatedShares: number[] = [];

    if (status === "sent") {
        const normalized = normalizeLogistics(logistics);
        allocatedShares = allocateEvenly(normalized.totalCourierCharge, challan.items.length);
        dispatchDetails = {
            mode: normalized.mode,
            courierName: normalized.courierName || undefined,
            docketNumber: normalized.docketNumber || undefined,
            personName: normalized.personName || undefined,
            totalCourierCharge: normalized.totalCourierCharge,
            sentAt: now,
            sentByUserId: new ObjectId(actorUserId),
        };
    }

    // 2. Perform the status update on the Challan itself
    const setDoc: any = { status, updatedAt: now };
    if (dispatchDetails) {
        setDoc.dispatchDetails = dispatchDetails;
        setDoc.items = challan.items.map((item, index) => ({
            ...item,
            allocatedOutboundCourierCharge: allocatedShares[index] || 0,
        }));
    }

    const result = await db.collection("transportChallans").updateOne(
        { _id: new ObjectId(id), firmId: new ObjectId(firmId) },
        { $set: setDoc }
    );

    if (result.matchedCount === 0) throw new Error("Challan not found.");

    if (status === "sent") await notifyChallanSent(challan, actorUserId);

    // 3. LOGIC: If marking as 'sent', automatically update the Service Request Items
    //    for internal tracking only. Transport challan movements should not
    //    trigger customer-facing notifications.
    if (status === "sent") {
        const normalized = normalizeLogistics(logistics);

        for (let index = 0; index < challan.items.length; index++) {
            const item = challan.items[index];
            const share = allocatedShares[index] || 0;

            const serviceRequest = await db.collection<ServiceRequest>("serviceRequests").findOne({
                _id: item.serviceRequestId,
                firmId: new ObjectId(firmId),
            });
            const currentServiceItem = serviceRequest?.servicedProducts
                .flatMap((product) => product.items)
                .find((serviceItem) => normalizeSerial(serviceItem.serialNumber) === normalizeSerial(item.serialNumber));

            if (!currentServiceItem) {
                console.log(`Skipping ${item.serialNumber}; current service item was not found.`);
                continue;
            }

            const logisticsDetails = {
                challanNumber: challan.challanNumber,
                serviceCenterName: challan.serviceCenterName,
                dispatchMode: normalized.mode,
                courierName: normalized.courierName,
                docketNumber: normalized.docketNumber,
                trackingNumber: normalized.docketNumber,
                personName: normalized.personName,
                outboundCourierCharge: share,
                batchTotalCourierCharge: normalized.totalCourierCharge,
                batchItemCount: challan.items.length,
                chargeSource: "transport_challan_dispatch",
            };

            if (TERMINAL_ITEM_STATUSES.includes(currentServiceItem.status)) {
                // Terminal / replaced units still get their share of courier on customer balance.
                if (share > 0 || normalized.mode === "hand_carry" || normalized.courierName || normalized.docketNumber) {
                    try {
                        await appendServiceRequestChargeUpdate({
                            db,
                            serviceRequestId: item.serviceRequestId,
                            firmId,
                            userId: actorUserId,
                            serialNumber: item.serialNumber,
                            status: "informationUpdated",
                            details: {
                                ...logisticsDetails,
                                note: `Transport challan ${challan.challanNumber} dispatch charge allocated while item was ${currentServiceItem.status}.`,
                                changes: "Transport challan outbound courier allocated to customer balance.",
                            },
                        });
                    } catch (error) {
                        console.error(`Failed to allocate dispatch charge for terminal item ${item.serialNumber}:`, error);
                    }
                }
                continue;
            }

            // For standard active items, update status to 'gone_for_service'
            // without notifying the customer.
            if (currentServiceItem.status === "in_for_service" || currentServiceItem.status === "in_house_repair") {
                try {
                    await updateServiceRequestItemStatus(
                        item.serviceRequestId.toString(),
                        item.serialNumber,
                        firmId,
                        actorUserId,
                        "gone_for_service",
                        {
                            note: `Dispatched to Service Center: ${challan.serviceCenterName}`,
                            ...logisticsDetails,
                        },
                        undefined,
                        false
                    );
                } catch (error) {
                    console.error(`Failed to auto-update item ${item.serialNumber} to gone_for_service:`, error);
                }
            } else if (share > 0) {
                // Already gone_for_service / other non-terminal — still post the allocated charge.
                try {
                    await appendServiceRequestChargeUpdate({
                        db,
                        serviceRequestId: item.serviceRequestId,
                        firmId,
                        userId: actorUserId,
                        serialNumber: item.serialNumber,
                        status: "informationUpdated",
                        details: {
                            ...logisticsDetails,
                            note: `Additional transport challan ${challan.challanNumber} dispatch charge allocated.`,
                            changes: "Transport challan outbound courier allocated to customer balance.",
                        },
                    });
                } catch (error) {
                    console.error(`Failed to allocate dispatch charge for ${item.serialNumber}:`, error);
                }
            } else {
                console.log(
                    `Skipping sent-status update for ${item.serialNumber}; current status is ${currentServiceItem.status}.`
                );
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
        action: "repaired" | "replaced" | "returned_unrepaired";
        repairCost: string;
        newSerialNumber: string;
        remarks: string;
    }[],
    logistics?: TransportLogisticsInput | null
) {
    const { db } = await connectToDatabase();
    const receivedAt = new Date();
    const normalized = normalizeLogistics(logistics || { mode: "courier", totalCourierCharge: 0 });
    const allocatedShares = allocateEvenly(normalized.totalCourierCharge, receivedItems.length);

    const itemsByChallan: Record<string, Array<(typeof receivedItems)[number] & { _shareIndex: number }>> = {};
    receivedItems.forEach((item, index) => {
        if (!itemsByChallan[item.originChallanId]) itemsByChallan[item.originChallanId] = [];
        itemsByChallan[item.originChallanId].push({ ...item, _shareIndex: index });
    });

    for (const challanId of Object.keys(itemsByChallan)) {
        const items = itemsByChallan[challanId];
        const challanOid = new ObjectId(challanId);

        const challan = await db.collection<TransportChallan>("transportChallans").findOne({
            _id: challanOid,
            firmId: new ObjectId(firmId),
        });

        if (!challan) continue;

        for (const item of items) {
            const originalItem = challan.items.find((i) => normalizeSerial(i.serialNumber) === normalizeSerial(item.serialNumber));
            if (!originalItem) continue;
            if (originalItem.received) {
                throw new Error(
                    `Serial ${item.serialNumber} is already marked received on challan ${challan.challanNumber}.`
                );
            }

            // Guard against receiving the same RMA+serial on two different challans.
            const duplicateReceive = await db.collection<TransportChallan>("transportChallans").findOne({
                firmId: new ObjectId(firmId),
                _id: { $ne: challanOid },
                items: {
                    $elemMatch: {
                        serialNumber: item.serialNumber,
                        serviceRequestId: originalItem.serviceRequestId,
                        received: true,
                    },
                },
            });
            if (duplicateReceive) {
                throw new Error(
                    `Serial ${item.serialNumber} was already received on challan ${duplicateReceive.challanNumber} for the same RMA. Reverse that receive first if this was a mistake.`
                );
            }

            const share = allocatedShares[item._shareIndex] || 0;

            const receiveDetails: TransportChallanItemReceiveDetails = {
                action: item.action,
                repairCost: parseFloat(item.repairCost) || 0,
                newSerialNumber: item.newSerialNumber || "",
                remarks: item.remarks || "",
                receivedAt,
                receivedByUserId: new ObjectId(userId),
                receiveMode: normalized.mode,
                courierName: normalized.courierName || undefined,
                docketNumber: normalized.docketNumber || undefined,
                personName: normalized.personName || undefined,
                inboundCourierCharge: share,
                batchTotalCourierCharge: normalized.totalCourierCharge,
                batchItemCount: receivedItems.length,
            };

            await db.collection("transportChallans").updateOne(
                { _id: challanOid, "items.serialNumber": item.serialNumber },
                {
                    $set: {
                        "items.$.received": true,
                        "items.$.receiveDetails": receiveDetails,
                    },
                }
            );

            const serviceRequestId = originalItem.serviceRequestId;
            const serviceRequest = await db.collection<ServiceRequest>("serviceRequests").findOne({
                _id: serviceRequestId,
            });

            if (!serviceRequest) continue;

            const product = serviceRequest.servicedProducts.find((p) =>
                p.items.some((i) => normalizeSerial(i.serialNumber) === normalizeSerial(item.serialNumber))
            );
            const serviceItem = product?.items.find((i) => normalizeSerial(i.serialNumber) === normalizeSerial(item.serialNumber));

            if (!serviceItem || !product) continue;

            const isCurrentlyTerminal = TERMINAL_ITEM_STATUSES.includes(serviceItem.status);
            const startedAsTerminal = originalItem.startingStatus
                ? TERMINAL_ITEM_STATUSES.includes(originalItem.startingStatus)
                : false;
            const hasTerminalStatusHistory = hasTerminalHistory(serviceRequest, item.serialNumber);
            const wasReplacement =
                serviceItem.status === "same_day_replacement" ||
                originalItem.startingStatus === "same_day_replacement" ||
                serviceRequest.statusUpdates.some(
                    (u) =>
                        u.status === "same_day_replacement" &&
                        statusUpdateBelongsToSerial(u, item.serialNumber)
                );

            const logisticsDetails = {
                notes: `Received from Service Center via Challan ${challan.challanNumber}`,
                challanNumber: challan.challanNumber,
                repairCost: receiveDetails.repairCost,
                serviceCenterAction: item.action,
                receiveMode: normalized.mode,
                courierName: normalized.courierName,
                inboundDocketNumber: normalized.docketNumber,
                docketNumber: normalized.docketNumber,
                personName: normalized.personName,
                inboundCourierCharge: share,
                courierCharge: share,
                serviceChargeOnReturn: receiveDetails.repairCost,
                batchTotalCourierCharge: normalized.totalCourierCharge,
                batchItemCount: receivedItems.length,
                chargeSource: "transport_challan_receive",
            };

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
                    modelNo: (product as any).modelNo || (product as any).model || "",
                    companyName: product.companyName,
                    serialNumber: returnedSerialNumber,
                    serviceRequestId: serviceRequestId.toString(),
                    originalSerialNumber: item.serialNumber,
                });

                // Still post the inbound courier share onto the customer balance.
                if (share > 0 || Number(receiveDetails.repairCost || 0) > 0) {
                    await appendServiceRequestChargeUpdate({
                        db,
                        serviceRequestId,
                        firmId,
                        userId,
                        serialNumber: item.serialNumber,
                        status: "informationUpdated",
                        details: {
                            ...logisticsDetails,
                            note: `Transport challan ${challan.challanNumber} receive charge allocated for replacement/terminal unit.`,
                            changes: "Transport challan inbound courier/service charge allocated to customer balance.",
                        },
                    });
                }

                console.log(
                    `Terminal/replacement item ${item.serialNumber} (current: ${serviceItem.status}, starting: ${originalItem.startingStatus || "unknown"}) was received into replacement stock as ${returnedSerialNumber}.`
                );
            } else {
                await updateServiceRequestItemStatus(
                    serviceRequestId.toString(),
                    item.serialNumber,
                    firmId,
                    userId,
                    "back_from_service",
                    logisticsDetails,
                    undefined,
                    false
                );
            }
        }

        const updatedChallan = await db.collection<TransportChallan>("transportChallans").findOne({
            _id: challanOid,
        });
        if (updatedChallan) {
            const newStatus = deriveTransportChallanReceiveStatus(
                updatedChallan.items || [],
                updatedChallan.status
            );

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

            const challanItem = challan.items.find((i) => normalizeSerial(i.serialNumber) === normalizeSerial(serialNumber));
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
                p.items.some((i) => normalizeSerial(i.serialNumber) === normalizeSerial(serialNumber))
            );
            if (productIndex < 0) throw new Error("Service item not found in linked request.");

            const itemIndex = serviceRequest.servicedProducts[productIndex].items.findIndex(
                (i) => normalizeSerial(i.serialNumber) === normalizeSerial(serialNumber)
            );
            const currentItem = serviceRequest.servicedProducts[productIndex].items[itemIndex];

            // Another challan may still hold a valid receive for the same RMA+serial
            // (duplicate receive mistake). In that case only undo THIS challan row.
            const otherReceivedForSameItem = await db.collection<TransportChallan>("transportChallans").findOne(
                {
                    firmId: new ObjectId(firmId),
                    _id: { $ne: challan._id },
                    items: {
                        $elemMatch: {
                            serialNumber,
                            serviceRequestId: challanItem.serviceRequestId,
                            received: true,
                        },
                    },
                },
                { projection: { _id: 1, challanNumber: 1 }, session }
            );

            const relatedBackUpdates = serviceRequest.statusUpdates
                .filter(
                    (u) =>
                        u.status === "back_from_service" &&
                        !u.details?.reversed &&
                        !u.details?.voided &&
                        statusUpdateBelongsToSerial(u, serialNumber) &&
                        (u.details?.challanNumber === challan.challanNumber ||
                            String(u.details?.notes || "").includes(challan.challanNumber))
                )
                .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());

            const latestBackUpdate = relatedBackUpdates[0];
            const canRestoreServiceStatus =
                !otherReceivedForSameItem &&
                currentItem.status === "back_from_service" &&
                !!latestBackUpdate;

            let updatedServicedProducts = serviceRequest.servicedProducts;
            let nextOverallStatus = serviceRequest.status;

            // Void charge-bearing receive updates tied to THIS challan so balances drop correctly.
            const updatedStatusUpdates = serviceRequest.statusUpdates.map((u) => {
                const isReceiveChargeRow =
                    statusUpdateBelongsToSerial(u, serialNumber) &&
                    (u.status === "back_from_service" ||
                        (u.status === "informationUpdated" &&
                            u.details?.chargeSource === "transport_challan_receive")) &&
                    (u.details?.challanNumber === challan.challanNumber ||
                        String(u.details?.notes || "").includes(challan.challanNumber));

                if (!isReceiveChargeRow) return u;
                return {
                    ...u,
                    details: {
                        ...(u.details || {}),
                        reversed: true,
                        voided: true,
                        reversedAt: now,
                        reversalReason: reason || "Transport receive reversed",
                    },
                };
            });

            if (canRestoreServiceStatus) {
                const previousStatus = (latestBackUpdate.details?.from as ServiceStatus) || "gone_for_service";
                const allowedPrevious: ServiceStatus[] = ["gone_for_service", "in_house_repair", "in_for_service"];
                const restoreStatus = allowedPrevious.includes(previousStatus) ? previousStatus : "gone_for_service";

                updatedServicedProducts = serviceRequest.servicedProducts.map((product, pIdx) => ({
                    ...product,
                    items: product.items.map((item, iIdx) => {
                        if (pIdx === productIndex && iIdx === itemIndex) {
                            return { ...item, status: restoreStatus };
                        }
                        return item;
                    }),
                }));

                updatedStatusUpdates.push({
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
                });

                nextOverallStatus = calculateRequestOverallStatus(updatedServicedProducts);
            } else {
                // Challan-only reverse: keep RMA status as-is (duplicate receive / already moved on).
                updatedStatusUpdates.push({
                    _id: new ObjectId(),
                    status: "informationUpdated",
                    updatedAt: now,
                    updatedByUserId: new ObjectId(userId),
                    details: {
                        item: serialNumber,
                        note: `Transport receive entry reversed for challan ${challan.challanNumber} without changing item status (${currentItem.status}).`,
                        reversalReason: reason || "",
                        reversalOfReceiveAt: challanItem.receiveDetails.receivedAt,
                        challanOnlyReverse: true,
                        otherActiveReceiveChallan: otherReceivedForSameItem?.challanNumber || null,
                        changes: "Transport challan receive reversed (challan record only).",
                    },
                });
            }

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
                const status = deriveTransportChallanReceiveStatus(
                    refreshedChallan.items || [],
                    refreshedChallan.status
                );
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
