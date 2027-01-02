import { connectToDatabase } from "@/lib/mongodb";
import { notifyChallanSent } from "@/lib/services/notification-events";
import { ObjectId } from "mongodb";
import {
    TransportChallan,
    TransportChallanDispatchDetails,
    TransportChallanItem,
    TransportChallanItemReceiveDetails,
    TransportChallanItemReceiveReversal,
    TransportDispatchMode,
} from "@/lib/models/transportChallan.model";
import { ServiceRequest, ServiceStatus, StatusUpdate } from "@/lib/models/serviceRequest.model";
import { notifyCustomersItemsBackFromService, undoLastStatusChange, updateServiceRequestItemStatus, voidChallanDispatchRows } from "./serviceRequest.service";
import { isLiveUpdate, parseAmount } from "@/lib/utils/service-charges";
import { isServiceStatus, statusLabel } from "@/lib/utils/service-status-rules";
import { defaultChargeTo, readChargeTo, readRepairLines, repairLinesTotal } from "@/lib/utils/status-details";
import {
    addReturnedItemToReplacementStock,
    applyReceiveToStockItem,
    clearReturnedItemChallan,
    clearStockItemChallanIfOn,
    getReplacementStockItemForFirm,
    getReshippableReplacementStock,
    getReturnedItemStockRecord,
    removeReturnedItemFromReplacementStock,
    restoreReplacementStockSnapshot,
    setStockItemChallan,
} from "./replacementStock.service";
import { allocateEvenly } from "@/lib/utils/service-charges";
import { normalizeSerial } from "@/lib/utils";
import { isStatusMissing, withUnitStatuses } from "@/lib/utils/missing-unit-status";
import { getAnchorMode, linkReplacement, unlink } from "@/lib/services/serialAnchor.service";
import { serialKeyOf } from "@/lib/utils/serial-key";
import { localPhoneDigits } from "@/lib/utils/phone";
import { RepairCycleSubject } from "@/lib/models/repairCycle.model";
import {
    closeCycle,
    getCyclesForSubject,
    getOpenCyclesForSubjects,
    reopenCycle,
    startCycle,
    subjectFromChallanItem,
    subjectKey,
    voidOpenCycle,
} from "./repairCycle.service";
import { serviceCenterContactIds } from "./serviceCenter.service";
import { HttpError } from "@/lib/security/validation";
import { TERMINAL_STATUSES } from "@/lib/utils/service-status-rules";

type Database = Awaited<ReturnType<typeof connectToDatabase>>["db"];

const TERMINAL_ITEM_STATUSES = TERMINAL_STATUSES;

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

/**
 * Which of these subjects already have an OPEN repair cycle (i.e. are
 * currently out at a service center, dispatched on some challan and not yet
 * received back)? This is the single source of truth for "can this item be
 * added to a new challan right now" — replacing the old heuristic that
 * inferred blocking from whether the linked RMA's overall status was
 * `closed`, which had no way to tell "already received, done with this
 * challan" apart from "still out on that challan" and could both wrongly
 * block a legitimate resend and wrongly allow adding an item that's still
 * genuinely away.
 */
async function getBlockedSubjectKeys(firmId: string, subjects: RepairCycleSubject[]): Promise<Set<string>> {
    const openCycles = await getOpenCyclesForSubjects(firmId, subjects);
    const blocked = new Set<string>();
    for (const cycle of openCycles) {
        const subject: RepairCycleSubject = cycle.replacementStockId
            ? { kind: "replacement_stock", replacementStockId: cycle.replacementStockId }
            : {
                  kind: "rma_item",
                  serviceRequestId: cycle.serviceRequestId as ObjectId,
                  originalSerialNumber: cycle.originalSerialNumber as string,
                  productId: cycle.productId as ObjectId,
              };
        blocked.add(subjectKey(subject));
    }
    return blocked;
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

/**
 * Of the given `back_from_service` RMA rows, which subjects' latest received
 * repair cycle ended as `returned_unrepaired`?
 */
async function getUnrepairedReturnKeys(firmId: string, rows: any[]): Promise<Set<string>> {
    const result = new Set<string>();
    const candidates = rows.filter((r) => r.serviceRequestId && r.productId && String(r.serialNumber || "").trim());
    if (candidates.length === 0) return result;

    const { db } = await connectToDatabase();
    const serviceRequestIds = [...new Set(candidates.map((r) => String(r.serviceRequestId)))].map((id) => new ObjectId(id));
    const cycles = await db
        .collection("repairCycles")
        .find({ firmId: new ObjectId(firmId), serviceRequestId: { $in: serviceRequestIds }, status: "received" })
        .toArray();

    const latest = new Map<string, any>();
    for (const c of cycles) {
        if (!c.serviceRequestId || !c.productId) continue;
        const key = subjectKey({
            kind: "rma_item",
            serviceRequestId: c.serviceRequestId,
            originalSerialNumber: c.originalSerialNumber,
            productId: c.productId,
        });
        const prev = latest.get(key);
        if (!prev || c.cycleNumber > prev.cycleNumber) latest.set(key, c);
    }
    for (const [key, c] of latest) {
        if (c.action === "returned_unrepaired") result.add(key);
    }
    return result;
}

/** Aggregation expression: the flag is set, read the way isLiveUpdate reads it (true, or the text "true" the history form saves). */
const flagIsSet = (path: string) => ({
    $eq: [{ $toLower: { $trim: { input: { $convert: { input: path, to: "string", onError: "", onNull: "" } } } } }, "true"],
});

/** Aggregation expression: the history row still counts. An undone row (reversed or voided) is not a replacement any more. */
const rowIsLive = (row: string) => ({
    $not: [{ $or: [flagIsSet(`${row}.details.reversed`), flagIsSet(`${row}.details.voided`)] }],
});

/** Aggregation expression: the row's list of replacements, or an empty list. */
const replacementsOf = (row: string) => ({
    $cond: [{ $isArray: `${row}.details.replacements` }, `${row}.details.replacements`, []],
});

/** Gives the units stored without a status the one their history shows, and leaves out those that cannot be sent in it. */
async function withStatusOfSendableUnits(db: Database, units: any[]): Promise<any[]> {
    const requestIds = units.filter((unit) => isStatusMissing(unit.status)).map((unit) => unit.serviceRequestId);
    if (requestIds.length === 0) return units;
    const requests = await db
        .collection<ServiceRequest>("serviceRequests")
        .find({ _id: { $in: requestIds } }, { projection: { servicedProducts: 1, statusUpdates: 1 } })
        .toArray();
    const requestById = new Map(requests.map((request) => [String(request._id), withUnitStatuses(request)]));
    return units.flatMap((unit) => {
        if (!isStatusMissing(unit.status)) return [unit];
        const status = (requestById.get(String(unit.serviceRequestId))?.servicedProducts ?? [])
            .flatMap((product) => product.items)
            .find((item) => normalizeSerial(item.serialNumber) === normalizeSerial(unit.serialNumber))?.status;
        return status && SENDABLE_ITEM_STATUSES.includes(status) ? [{ ...unit, status }] : [];
    });
}

// UPDATED: Accepts 'search' parameter for server-side filtering
export async function getServiceStock(firmId: string, search: string = "") {
    const { db } = await connectToDatabase();

    // `same_day_replacement` = customer got a new unit; old defective serial stays here
    // until sent to SC via transport challan.
    // Also include legacy `closed` rows that were closed-as-replaced (before the fix).
    // `back_from_service` is included so a customer unit the service center
    // returned unrepaired can be re-sent; it is narrowed below to only those
    // whose latest repair cycle really came back unrepaired.
    // null: an older unit stored without a status. What it is, is worked out below.
    const allowedStatuses = ["in_for_service", "in_house_repair", "same_day_replacement", "back_from_service", "closed", null, ""];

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
                            $in: ["in_for_service", "in_house_repair", "same_day_replacement", "back_from_service", null, ""],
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
                                                    // A replacement that was reopened is not one any more.
                                                    rowIsLive("$$u"),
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
                                                                        rowIsLive("$$u"),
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
                                                    rowIsLive("$$u"),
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
                // The serial the customer holds now: from the unit's newest replacement that still stands.
                customerNewSerial: {
                    $let: {
                        vars: {
                            newestReplacement: {
                                $reduce: {
                                    input: {
                                        $filter: {
                                            input: { $ifNull: ["$statusUpdates", []] },
                                            as: "u",
                                            cond: {
                                                $and: [
                                                    rowIsLive("$$u"),
                                                    { $gt: [{ $size: replacementsOf("$$u") }, 0] },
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
                                                                            input: replacementsOf("$$u"),
                                                                            as: "r",
                                                                            in: "$$r.oldSerial",
                                                                        },
                                                                    },
                                                                ],
                                                            },
                                                        ],
                                                    },
                                                ],
                                            },
                                        },
                                    },
                                    initialValue: null,
                                    // Rows saved together share a time: the one further down the list is the newer one.
                                    in: {
                                        $cond: [
                                            {
                                                $or: [
                                                    { $eq: ["$$value", null] },
                                                    { $gte: ["$$this.updatedAt", "$$value.updatedAt"] },
                                                ],
                                            },
                                            "$$this",
                                            "$$value",
                                        ],
                                    },
                                },
                            },
                        },
                        in: {
                            $let: {
                                vars: {
                                    ownPair: {
                                        $arrayElemAt: [
                                            {
                                                $filter: {
                                                    input: replacementsOf("$$newestReplacement"),
                                                    as: "r",
                                                    cond: { $eq: ["$$r.oldSerial", "$servicedProducts.items.serialNumber"] },
                                                },
                                            },
                                            0,
                                        ],
                                    },
                                    firstPair: { $arrayElemAt: [replacementsOf("$$newestReplacement"), 0] },
                                },
                                in: { $ifNull: ["$$ownPair.newSerial", { $ifNull: ["$$firstPair.newSerial", ""] }] },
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

    const rawRmaItems = await withStatusOfSendableUnits(db, await db.collection<ServiceRequest>("serviceRequests").aggregate(pipeline).toArray());

    // A `back_from_service` unit is normally ready for customer pickup, so it is
    // only offered for re-sending when its most recent repair cycle was
    // received back as unrepaired.
    const unrepairedBackKeys = await getUnrepairedReturnKeys(
        firmId,
        rawRmaItems.filter((i: any) => i.status === "back_from_service")
    );
    const rmaStockItems = rawRmaItems.filter((i: any) => {
        if (i.status !== "back_from_service") return true;
        return unrepairedBackKeys.has(
            subjectKey({
                kind: "rma_item",
                serviceRequestId: i.serviceRequestId,
                originalSerialNumber: String(i.serialNumber || "").trim(),
                productId: i.productId,
            })
        );
    });

    // Exclude items that are currently out on an open repair cycle (already on
    // another un-received challan) — everything else, including items that
    // have completed one or more prior cycles, is fair game to send again.
    const rmaSubjects: RepairCycleSubject[] = rmaStockItems
        .filter((i: any) => i.serviceRequestId && i.productId && String(i.serialNumber || "").trim())
        .map((i: any) => ({
            kind: "rma_item" as const,
            serviceRequestId: i.serviceRequestId,
            originalSerialNumber: String(i.serialNumber).trim(),
            productId: i.productId,
        }));
    const blockedRmaKeys = await getBlockedSubjectKeys(firmId, rmaSubjects);

    const eligibleRmaItems = rmaStockItems
        .filter((i: any) => {
            const serial = String(i.serialNumber || "").trim();
            if (!serial || !i.serviceRequestId || !i.productId) return true;
            return !blockedRmaKeys.has(subjectKey({ kind: "rma_item", serviceRequestId: i.serviceRequestId, originalSerialNumber: serial, productId: i.productId }));
        })
        .map((i: any) => ({ ...i, source: "service_request" as const }));

    // Standalone replacement-stock items (available or unrepaired, not already
    // out on a challan) that can also be picked to send for repair.
    const stockDocs = await getReshippableReplacementStock(firmId, search);
    const eligibleStockItems = stockDocs.map((doc) => ({
        source: "replacement_stock" as const,
        replacementStockId: String(doc._id),
        serviceRequestId: doc.serviceRequestId ? String(doc.serviceRequestId) : null,
        rmaCode: null,
        customerName: null,
        productId: String(doc.productId),
        productName: doc.productName,
        modelNo: doc.modelNo,
        companyName: doc.companyName,
        serialNumber: doc.serialNumber,
        customerNewSerial: "",
        problemDescription: doc.status === "unrepaired" ? "Returned unrepaired — needs another repair attempt" : "",
        status: doc.status,
        inWarranty: false,
        createdAt: doc.addedAt,
    }));

    return [...eligibleRmaItems, ...eligibleStockItems];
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

/**
 * Looks up which product a serial number belongs to on a service request —
 * needed because a serial number alone isn't a reliable identity within an
 * RMA (some firms log a placeholder like "000" for every item with no
 * visible serial, so two different products can share it). Never trusted
 * from the client: always derived from the RMA itself.
 */
async function resolveRmaProductId(db: any, firmId: string, serviceRequestId: ObjectId, serialNumber: string): Promise<ObjectId> {
    const serviceRequest = (await db.collection("serviceRequests").findOne(
        { _id: serviceRequestId, firmId: new ObjectId(firmId) },
        { projection: { servicedProducts: 1 } }
    )) as ServiceRequest | null;
    if (!serviceRequest) {
        throw new Error(`Linked service request not found while resolving the product for serial ${serialNumber}.`);
    }
    const target = normalizeSerial(serialNumber);
    for (const product of serviceRequest.servicedProducts || []) {
        if ((product.items || []).some((i: any) => normalizeSerial(i.serialNumber) === target)) {
            return product.productId;
        }
    }
    throw new Error(`Could not find serial ${serialNumber} on the linked service request to resolve its product.`);
}

/**
 * Builds the repair-cycle subject for an already-stored challan item (receive/reverse/
 * delete paths). Uses `item.productId` when present (every item created since productId
 * joined the subject identity has one); resolves it from the service request on the fly
 * for older items that predate it, so nothing breaks before the backfill catches up.
 */
async function subjectForItem(db: any, firmId: string, item: TransportChallanItem): Promise<RepairCycleSubject> {
    if (item.replacementStockId) {
        return subjectFromChallanItem(item);
    }
    if (!item.serviceRequestId) {
        throw new Error("Transport challan item is missing both serviceRequestId and replacementStockId.");
    }
    const productId = item.productId || (await resolveRmaProductId(db, firmId, item.serviceRequestId, item.serialNumber));
    return subjectFromChallanItem({ ...item, productId });
}

/** Builds a challan-item doc (RMA-sourced or replacement-stock-sourced) plus its repair-cycle subject. */
/** Statuses from which a unit on an RMA can be put on a transport challan. */
const SENDABLE_ITEM_STATUSES: ServiceStatus[] = ["in_for_service", "in_house_repair", "back_from_service", "same_day_replacement"];

/**
 * A unit goes on a transport challan from the same statuses staff can send it from by
 * hand, or as the faulty unit of a replacement. A unit already marked gone by hand,
 * handed back or refused is not sent.
 */
async function assertRmaUnitsCanGoOnChallan(db: any, firmId: string, docs: TransportChallanItem[]) {
    for (const doc of docs) {
        if (!doc.serviceRequestId) continue;
        const serviceRequest = withUnitStatuses((await db.collection("serviceRequests").findOne(
            { _id: doc.serviceRequestId, firmId: new ObjectId(firmId) },
            { projection: { servicedProducts: 1, statusUpdates: 1 } }
        )) as ServiceRequest | null);
        const unit = serviceRequest?.servicedProducts
            .flatMap((product) => product.items)
            .find((item) => normalizeSerial(item.serialNumber) === normalizeSerial(doc.serialNumber));
        if (!serviceRequest || !unit) continue; // buildChallanItem has already refused an unknown unit
        if (SENDABLE_ITEM_STATUSES.includes(unit.status)) continue;

        if (unit.status === "gone_for_service") {
            throw new Error(`${doc.serialNumber} is already marked Gone for Service on its service request. Mark it Back from Service there first.`);
        }
        // Older RMAs kept a replaced unit as "closed": its faulty unit can still be sent.
        const closedAsReplaced =
            unit.status === "closed" &&
            (serviceRequest.statusUpdates || []).some(
                (update) =>
                    isLiveUpdate(update) &&
                    statusUpdateBelongsToSerial(update, doc.serialNumber) &&
                    (update.status === "same_day_replacement" ||
                        update.details?.resolution === "replaced" ||
                        update.details?.closedAsReplaced === true ||
                        (Array.isArray(update.details?.replacements) && update.details.replacements.length > 0))
            );
        if (!closedAsReplaced) {
            throw new Error(`${doc.serialNumber} is ${statusLabel(unit.status)} and cannot be sent to a service center.`);
        }
    }
}

/** What a transport challan writes on the RMA when it sends a unit: the same details the "Gone for Service" form asks for. */
function challanDispatchDetails(
    challan: Pick<TransportChallan, "challanNumber" | "serviceCenterId" | "serviceCenterName" | "items">,
    logistics: { mode: TransportDispatchMode; courierName: string; docketNumber: string; personName: string; totalCourierCharge: number },
    share: number
) {
    return {
        challanNumber: challan.challanNumber,
        serviceCenterSource: "registered",
        serviceCenterId: challan.serviceCenterId?.toString(),
        serviceCenterName: challan.serviceCenterName,
        dispatchMode: logistics.mode,
        courierName: logistics.courierName,
        docketNumber: logistics.docketNumber,
        trackingNumber: logistics.docketNumber,
        personName: logistics.personName,
        outboundCourierCharge: share,
        batchTotalCourierCharge: logistics.totalCourierCharge,
        batchItemCount: challan.items.length,
        chargeSource: "transport_challan_dispatch",
    };
}

/** A unit's history rows with their place in the list, newest first (rows saved together: the later one is newer). */
function rowsOfUnitNewestFirst(request: ServiceRequest, serialNumber: string) {
    const key = normalizeSerial(serialNumber);
    return (request.statusUpdates || [])
        .map((update, index) => ({ update, index, time: new Date(update.updatedAt).getTime() || 0 }))
        .filter(({ update }) => normalizeSerial(update.details?.item) === key)
        .sort((a, b) => b.time - a.time || b.index - a.index);
}

/** The unit's rows that record a real status and still count, newest first. Notes and receive-reversal rows are left out. */
function liveStatusRowsOfUnit(request: ServiceRequest, serialNumber: string) {
    return rowsOfUnitNewestFirst(request, serialNumber).filter(
        ({ update }) => isServiceStatus(update.status) && isLiveUpdate(update) && !("reversalOfReceiveAt" in (update.details || {}))
    );
}

/**
 * A line taken off a challan that was already sent (or the challan deleted). What happens on the RMA depends on
 * where the unit is now:
 * - still Gone for Service by this challan: it goes back to where it was, and what the dispatch wrote is struck out;
 * - a replacement, or already final when the challan was sent: only the courier share the challan posted is struck out;
 * - moved on by hand since (back, in house, closed, rejected): nothing is struck out, so a bill that staff have
 *   already settled does not change. A note says the unit left the challan.
 */
async function takeBackChallanDispatch(firmId: string, userId: string, challanNumber: string, item: TransportChallanItem) {
    if (!item.serviceRequestId) return;
    const serviceId = item.serviceRequestId.toString();
    const { db } = await connectToDatabase();
    const request = await db
        .collection<ServiceRequest>("serviceRequests")
        .findOne({ _id: item.serviceRequestId, firmId: new ObjectId(firmId) });
    const key = normalizeSerial(item.serialNumber);
    const units = (request?.servicedProducts || []).flatMap((product) => product.items || []).filter((unit) => normalizeSerial(unit.serialNumber) === key);
    if (!request || units.length === 0) return;

    const isItsDispatch = (update: StatusUpdate) =>
        isLiveUpdate(update) &&
        update.details?.chargeSource === "transport_challan_dispatch" &&
        String(update.details?.challanNumber || "") === challanNumber;
    const strikeOutDispatch = async () => {
        try {
            await voidChallanDispatchRows(serviceId, item.serialNumber, firmId, userId, challanNumber);
        } catch (error) {
            console.error(`Could not strike out the dispatch of ${item.serialNumber} on challan ${challanNumber}:`, error);
        }
    };

    const statusRows = liveStatusRowsOfUnit(request, item.serialNumber);
    const last = statusRows[0];

    if (units.some((unit) => unit.status === "gone_for_service") && last?.update.status === "gone_for_service" && isItsDispatch(last.update)) {
        try {
            await undoLastStatusChange(serviceId, item.serialNumber, firmId, { id: userId }, `Removed from transport challan ${challanNumber}`, { challanNumber });
        } catch (error) {
            // The unit keeps its status and its dispatch row, so the history still says how it became Gone for Service.
            console.error(`Could not take ${item.serialNumber} back from challan ${challanNumber}:`, error);
            return;
        }
        await strikeOutDispatch();
        return;
    }

    // The share posted as a note on a unit that was already final when the challan was sent, and has not moved since.
    const shareNote = rowsOfUnitNewestFirst(request, item.serialNumber).find(({ update }) => update.status === "informationUpdated" && isItsDispatch(update));
    const finalSinceDispatch =
        !!shareNote &&
        units.every((unit) => TERMINAL_ITEM_STATUSES.includes(unit.status)) &&
        !statusRows.some((row) => row.time > shareNote.time || (row.time === shareNote.time && row.index > shareNote.index));
    // A unit staff brought back by hand after this dispatch, and then replaced, really made the trip: its charges stay.
    const dispatch = rowsOfUnitNewestFirst(request, item.serialNumber).find(({ update }) => isItsDispatch(update));
    const broughtBackSince =
        !!dispatch &&
        statusRows.some(
            (row) => row.update.status === "back_from_service" && (row.time > dispatch.time || (row.time === dispatch.time && row.index > dispatch.index))
        );
    if ((units.some((unit) => unit.status === "same_day_replacement") && !broughtBackSince) || finalSinceDispatch) {
        await strikeOutDispatch();
        return;
    }

    const note = `Taken off transport challan ${challanNumber}. Charges already recorded were left as they were.`;
    try {
        await appendServiceRequestChargeUpdate({
            db,
            serviceRequestId: item.serviceRequestId,
            firmId,
            userId,
            serialNumber: units[0].serialNumber,
            status: "informationUpdated",
            details: { note, changes: note, takenOffChallanNumber: challanNumber },
        });
    } catch (error) {
        console.error(`Could not note on the service request that ${item.serialNumber} left challan ${challanNumber}:`, error);
    }
}

async function buildChallanItem(
    db: any,
    firmId: string,
    item: any
): Promise<{ doc: TransportChallanItem; subject: RepairCycleSubject }> {
    if (item.replacementStockId) {
        const stockDoc = await getReplacementStockItemForFirm(item.replacementStockId, firmId);
        if (!stockDoc) throw new Error(`Replacement stock item ${item.replacementStockId} not found.`);
        if (stockDoc.status === "used") {
            throw new Error(`Replacement stock item ${stockDoc.serialNumber} has already been used and can't be sent for repair.`);
        }
        const doc: TransportChallanItem = {
            replacementStockId: stockDoc._id,
            serialNumber: normalizeSerial(stockDoc.serialNumber),
            productName: stockDoc.productName,
            modelNo: stockDoc.modelNo,
            companyName: stockDoc.companyName,
            problemDescription: item.problemDescription || (stockDoc.status === "unrepaired" ? "Returned unrepaired — sent for another repair attempt" : ""),
            quantity: 1,
        };
        return { doc, subject: { kind: "replacement_stock", replacementStockId: stockDoc._id } };
    }

    if (!item.serviceRequestId) {
        throw new Error("Each item requires either a serviceRequestId or a replacementStockId.");
    }
    const serviceRequestId = new ObjectId(item.serviceRequestId);
    const serialNumber = normalizeSerial(item.serialNumber);
    const productId = await resolveRmaProductId(db, firmId, serviceRequestId, serialNumber);
    const doc: TransportChallanItem = {
        serviceRequestId,
        rmaCode: item.rmaCode,
        customerName: item.customerName,
        serialNumber,
        productId,
        productName: item.productName,
        modelNo: item.modelNo,
        problemDescription: item.problemDescription,
        quantity: 1,
        startingStatus: item.status,
    };
    return {
        doc,
        subject: { kind: "rma_item", serviceRequestId, originalSerialNumber: serialNumber, productId, rmaCode: item.rmaCode },
    };
}

export async function createTransportChallan(data: any, firmId: string, userId: string, creatorName?: string) {
    const { client, db } = await connectToDatabase();

    const { serviceCenterId, serviceCenterName, items, notes, weight } = data;

    if (!serviceCenterId || !items || items.length === 0) {
        throw new Error("Service Center and at least one item are required.");
    }

    const built = await Promise.all(items.map((item: any) => buildChallanItem(db, firmId, item)));
    await assertRmaUnitsCanGoOnChallan(db, firmId, built.map((b) => b.doc));

    // Hard guard: nothing being added may already be out on an open repair cycle.
    const blockedKeys = await getBlockedSubjectKeys(firmId, built.map((b) => b.subject));
    if (blockedKeys.size > 0) {
        const blockedSerials = built.filter((b) => blockedKeys.has(subjectKey(b.subject))).map((b) => b.doc.serialNumber);
        throw new Error(
            `These serial numbers are already out on another open transport challan: ${[...new Set(blockedSerials)].join(", ")}`
        );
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
        items: built.map((b) => b.doc),
        notes: notes || "",
        weight: weight || "",
        status: 'open',
        createdAt: new Date(),
        updatedAt: new Date(),
        createdByUserId: new ObjectId(userId),
        createdByName: resolvedCreatorName || undefined,
    };

    const session = client.startSession();
    try {
        let insertedId!: ObjectId;
        await session.withTransaction(async () => {
            const result = await db.collection("transportChallans").insertOne(newChallan as any, { session });
            insertedId = result.insertedId;

            for (let i = 0; i < built.length; i++) {
                const { subject } = built[i];
                const cycle = await startCycle({
                    firmId,
                    userId,
                    subject,
                    challanId: insertedId,
                    challanNumber,
                    session,
                });
                await db.collection("transportChallans").updateOne(
                    { _id: insertedId },
                    { $set: { [`items.${i}.cycleNumber`]: cycle.cycleNumber } },
                    { session }
                );
                if (subject.kind === "replacement_stock") {
                    await setStockItemChallan(firmId, subject.replacementStockId, insertedId, session);
                }
            }
        });

        const saved = await db.collection<TransportChallan>("transportChallans").findOne({ _id: insertedId! });
        return saved || { ...newChallan, _id: insertedId! };
    } catch (err: any) {
        if (err?.code === 11000) {
            throw new Error("Duplicate challan number detected. Please try again.");
        }
        throw err;
    } finally {
        await session.endSession();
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

/** Serials on this challan that its current service center has already accepted through its portal. */
async function serialsAcceptedByCurrentCenter(db: Database, challan: TransportChallan): Promise<string[]> {
    const rmaItems = (challan.items || []).filter((i) => i.serviceRequestId);
    if (rmaItems.length === 0) return [];
    const requestIds = [...new Map(rmaItems.map((i) => [String(i.serviceRequestId), new ObjectId(String(i.serviceRequestId))])).values()];
    const requests = await db
        .collection<ServiceRequest>("serviceRequests")
        .find({ _id: { $in: requestIds }, firmId: challan.firmId }, { projection: { servicedProducts: 1 } })
        .toArray();

    const serialsByAcceptor = new Map<string, string[]>();
    for (const item of rmaItems) {
        const request = requests.find((r) => r._id.equals(String(item.serviceRequestId)));
        const stored = (request?.servicedProducts || [])
            .filter((p) => !item.productId || String(p.productId) === String(item.productId))
            .flatMap((p) => p.items || [])
            .find((i) => i.serialNumber === item.serialNumber);
        const acceptor = stored?.acceptedByServiceCenterId;
        if (!acceptor) continue;
        serialsByAcceptor.set(String(acceptor), [...(serialsByAcceptor.get(String(acceptor)) || []), item.serialNumber]);
    }

    const serials: string[] = [];
    for (const [acceptorId, list] of serialsByAcceptor) {
        const contactIds = await serviceCenterContactIds(db, acceptorId);
        if (contactIds.some((id) => id.equals(challan.serviceCenterId))) serials.push(...list);
    }
    return serials;
}

/**
 * A challan can be sent to another of the firm's service centers only while it is open: nothing has been
 * dispatched, received, or accepted by the current center. Returns the new center, or null when the
 * request leaves it unchanged.
 */
async function resolveServiceCenterChange(db: Database, firmId: string, existing: TransportChallan, requestedId: unknown) {
    if (requestedId === undefined || requestedId === null || requestedId === "") return null;
    if (typeof requestedId !== "string" || !ObjectId.isValid(requestedId)) {
        throw new HttpError("Choose a valid service center.", 400);
    }
    if (existing.serviceCenterId && String(existing.serviceCenterId) === requestedId) return null;

    if (existing.status !== "open") {
        throw new HttpError("The service center can only be changed while the challan is open.", 409);
    }
    if ((existing.items || []).some((i) => i.received)) {
        throw new HttpError("Some items on this challan were already received, so the service center can't be changed.", 409);
    }

    const firmOid = new ObjectId(firmId);
    const centerOid = new ObjectId(requestedId);
    const center =
        (await db.collection("service_contacts").findOne({ _id: centerOid, firmId: firmOid }, { projection: { name: 1 } })) ||
        (await db.collection("contacts").findOne({ _id: centerOid, firmId: firmOid, type: "service_center" }, { projection: { name: 1 } }));
    if (!center) throw new HttpError("Service center not found.", 404);

    // An accepted unit would stay in the old center's portal after the move.
    const accepted = await serialsAcceptedByCurrentCenter(db, existing);
    if (accepted.length > 0) {
        throw new HttpError(
            `${existing.serviceCenterName || "The current service center"} has already accepted ${accepted.join(", ")}, so the service center can't be changed.`,
            409
        );
    }

    return { _id: centerOid, name: String(center.name || "").trim() || "Service Center" };
}

export async function updateTransportChallan(id: string, firmId: string, data: any, userId: string) {
    const { client, db } = await connectToDatabase();
    const { items, serviceCenterId, notes, weight } = data;
    const challanOid = new ObjectId(id);

    const existing = await db.collection<TransportChallan>("transportChallans").findOne({
        _id: challanOid,
        firmId: new ObjectId(firmId),
    });
    if (!existing) throw new Error("Challan not found.");

    // UPDATED: Invalidate the PDF when updating so the user is forced to regenerate it
    const updateDoc: any = {
        updatedAt: new Date(),
        pdfUrl: null // <--- Forces "Regenerate PDF" button to appear on frontend
    };

    let droppedSubjects: RepairCycleSubject[] = [];
    const droppedItems: TransportChallanItem[] = [];
    let addedEntries: { doc: TransportChallanItem; subject: RepairCycleSubject; index: number }[] = [];

    if (items) {
        const built = await Promise.all(items.map((item: any) => buildChallanItem(db, firmId, item)));

        const existingByKey = new Map<string, TransportChallanItem>();
        for (const oldItem of existing.items || []) {
            existingByKey.set(subjectKey(await subjectForItem(db, firmId, oldItem)), oldItem);
        }
        const newKeys = new Set(built.map((b) => subjectKey(b.subject)));

        // Do not drop already-received lines via edit — reverse them first.
        for (const [key, oldItem] of existingByKey) {
            if (oldItem.received && !newKeys.has(key)) {
                throw new Error(
                    `Cannot remove already-received serial ${oldItem.serialNumber} from this challan. Reverse the receive entry first.`
                );
            }
        }

        // Unreceived lines being dropped: free up their open repair cycle.
        for (const [key, oldItem] of existingByKey) {
            if (!oldItem.received && !newKeys.has(key)) {
                droppedSubjects.push(await subjectForItem(db, firmId, oldItem));
                droppedItems.push(oldItem);
            }
        }

        // Genuinely new lines need an open-cycle check before they can be added.
        addedEntries = built
            .map((b, index) => ({ ...b, index }))
            .filter((b) => !existingByKey.has(subjectKey(b.subject)));

        if (addedEntries.length > 0) {
            await assertRmaUnitsCanGoOnChallan(db, firmId, addedEntries.map((e) => e.doc));
            const blockedKeys = await getBlockedSubjectKeys(firmId, addedEntries.map((e) => e.subject));
            const blockedInRequest = addedEntries
                .filter((e) => blockedKeys.has(subjectKey(e.subject)))
                .map((e) => e.doc.serialNumber);
            if (blockedInRequest.length > 0) {
                throw new Error(
                    `These serial numbers are already out on another open transport challan: ${[...new Set(blockedInRequest)].join(", ")}`
                );
            }
        }

        updateDoc.items = built.map((b) => {
            const previous = existingByKey.get(subjectKey(b.subject));
            return {
                ...b.doc,
                cycleNumber: previous?.cycleNumber,
                allocatedOutboundCourierCharge: previous?.allocatedOutboundCourierCharge,
                // Preserve receive history when the same line stays on the challan
                received: previous?.received || false,
                receiveDetails: previous?.receiveDetails,
                receiveReversalHistory: previous?.receiveReversalHistory,
            };
        });
    }

    const newCenter = await resolveServiceCenterChange(db, firmId, existing, serviceCenterId);
    if (newCenter) {
        updateDoc.serviceCenterId = newCenter._id;
        updateDoc.serviceCenterName = newCenter.name;
    }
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

    const session = client.startSession();
    try {
        await session.withTransaction(async () => {
            const result = await db.collection("transportChallans").updateOne(
                { _id: challanOid, firmId: new ObjectId(firmId) },
                { $set: updateDoc },
                { session }
            );
            if (result.matchedCount === 0) throw new Error("Challan not found.");

            for (const subject of droppedSubjects) {
                await voidOpenCycle(firmId, subject, challanOid, session);
                if (subject.kind === "replacement_stock") {
                    await setStockItemChallan(firmId, subject.replacementStockId, null, session);
                } else {
                    // A reversed receive left the unit's stock record marked as away on this challan.
                    await clearReturnedItemChallan({
                        firmId,
                        serviceRequestId: subject.serviceRequestId,
                        originalSerialNumber: subject.originalSerialNumber,
                        challanId: challanOid,
                        session,
                    });
                }
            }

            for (const entry of addedEntries) {
                const cycle = await startCycle({
                    firmId,
                    userId,
                    subject: entry.subject,
                    challanId: challanOid,
                    challanNumber: existing.challanNumber,
                    session,
                });
                await db.collection("transportChallans").updateOne(
                    { _id: challanOid },
                    { $set: { [`items.${entry.index}.cycleNumber`]: cycle.cycleNumber } },
                    { session }
                );
                if (entry.subject.kind === "replacement_stock") {
                    await setStockItemChallan(firmId, entry.subject.replacementStockId, challanOid, session);
                }
            }
        });
    } finally {
        await session.endSession();
    }

    // The challan is already out: a unit taken off it is no longer gone, and a unit added to it is.
    if (existing.status !== "open") {
        for (const item of droppedItems) await takeBackChallanDispatch(firmId, userId, existing.challanNumber, item);

        const sent = existing.dispatchDetails;
        const logistics = {
            mode: sent?.mode || ("courier" as TransportDispatchMode),
            courierName: sent?.courierName || "",
            docketNumber: sent?.docketNumber || "",
            personName: sent?.personName || "",
            totalCourierCharge: Number(sent?.totalCourierCharge || 0),
        };
        for (const entry of addedEntries) {
            if (!entry.doc.serviceRequestId) continue;
            try {
                await markRmaUnitGoneOnChallan({
                    db,
                    firmId,
                    userId,
                    challan: { ...existing, items: updateDoc.items || existing.items },
                    item: entry.doc,
                    logistics,
                    // The courier charge was shared out when the challan was sent; a line added later carries none.
                    share: 0,
                    note: `Added to transport challan ${existing.challanNumber}, already sent to ${existing.serviceCenterName}`,
                });
            } catch (error) {
                console.error(`Failed to mark ${entry.doc.serialNumber} gone for service after adding it to challan ${existing.challanNumber}:`, error);
            }
        }
    }

    return true;
}

export async function deleteTransportChallan(id: string, firmId: string, userId?: string) {
    const { client, db } = await connectToDatabase();
    const challanOid = new ObjectId(id);

    const existing = await db.collection<TransportChallan>("transportChallans").findOne({
        _id: challanOid,
        firmId: new ObjectId(firmId),
    });
    if (!existing) throw new Error("Challan not found.");

    const session = client.startSession();
    try {
        await session.withTransaction(async () => {
            const result = await db.collection("transportChallans").deleteOne(
                { _id: challanOid, firmId: new ObjectId(firmId) },
                { session }
            );
            if (result.deletedCount === 0) throw new Error("Challan not found.");

            // Free up any items that were still out for repair on this challan so they can be re-sent elsewhere.
            // Every line is checked: a line flagged as received whose trip was never closed (older data) would
            // otherwise leave an open cycle behind with no challan. A trip that was closed is not touched.
            for (const item of existing.items || []) {
                let subject: RepairCycleSubject;
                try {
                    subject = await subjectForItem(db, firmId, item);
                } catch (error) {
                    // A received line whose RMA or unit is gone has nothing left to free.
                    if (item.received) continue;
                    throw error;
                }
                await voidOpenCycle(firmId, subject, challanOid, session);
                if (subject.kind === "replacement_stock") {
                    if (item.received) await clearStockItemChallanIfOn(firmId, subject.replacementStockId, challanOid, session);
                    else await setStockItemChallan(firmId, subject.replacementStockId, null, session);
                } else if (!item.received) {
                    await clearReturnedItemChallan({
                        firmId,
                        serviceRequestId: subject.serviceRequestId,
                        originalSerialNumber: subject.originalSerialNumber,
                        challanId: challanOid,
                        session,
                    });
                }
            }
        });
    } finally {
        await session.endSession();
    }

    // A deleted challan that was already out: its unreceived units are no longer gone.
    if (existing.status !== "open") {
        const actorUserId = userId || existing.createdByUserId.toString();
        for (const item of existing.items || []) {
            if (!item.received) await takeBackChallanDispatch(firmId, actorUserId, existing.challanNumber, item);
        }
    }

    return true;
}

/**
 * Records on the RMA that a unit went out on a transport challan. A live unit moves to
 * "gone for service" through the same rules as the status form; a unit that is already
 * closed or replaced keeps its status and only gets its share of the courier charge.
 */
async function markRmaUnitGoneOnChallan(params: {
    db: any;
    firmId: string;
    userId: string;
    challan: Pick<TransportChallan, "challanNumber" | "serviceCenterId" | "serviceCenterName" | "items">;
    item: TransportChallanItem;
    logistics: { mode: TransportDispatchMode; courierName: string; docketNumber: string; personName: string; totalCourierCharge: number };
    share: number;
    note?: string;
}) {
    const { db, firmId, userId, challan, item, logistics, share } = params;
    if (!item.serviceRequestId) return;

    const serviceRequest = withUnitStatuses((await db.collection("serviceRequests").findOne({
        _id: item.serviceRequestId,
        firmId: new ObjectId(firmId),
    })) as ServiceRequest | null);
    const currentServiceItem = serviceRequest?.servicedProducts
        .flatMap((product) => product.items)
        .find((serviceItem) => normalizeSerial(serviceItem.serialNumber) === normalizeSerial(item.serialNumber));

    if (!currentServiceItem) {
        console.log(`Skipping ${item.serialNumber}; current service item was not found.`);
        return;
    }

    const logisticsDetails = challanDispatchDetails(challan, logistics, share);
    // Who pays this trip: the company for a unit under warranty with no damage marked, else the customer.
    const chargeTo = defaultChargeTo(currentServiceItem);

    if (TERMINAL_ITEM_STATUSES.includes(currentServiceItem.status)) {
        // A unit that is already final was handed back or replaced: its share of the courier is recorded, and
        // the company bears it.
        if (share > 0 || logistics.mode === "hand_carry" || logistics.courierName || logistics.docketNumber) {
            await appendServiceRequestChargeUpdate({
                db,
                serviceRequestId: item.serviceRequestId,
                firmId,
                userId,
                serialNumber: item.serialNumber,
                status: "informationUpdated",
                details: {
                    ...logisticsDetails,
                    chargeTo: "company",
                    note: `Transport challan ${challan.challanNumber} dispatch charge allocated while item was ${currentServiceItem.status}.`,
                    changes: "Transport challan outbound courier recorded. Borne by the company: the unit was already final.",
                },
            });
        }
        return;
    }

    if (currentServiceItem.status === "gone_for_service") {
        // Already marked gone (older data): the unit does not move, but its share of the charge is still posted.
        if (share > 0) {
            await appendServiceRequestChargeUpdate({
                db,
                serviceRequestId: item.serviceRequestId,
                firmId,
                userId,
                serialNumber: item.serialNumber,
                status: "informationUpdated",
                details: {
                    ...logisticsDetails,
                    chargeTo,
                    note: `Additional transport challan ${challan.challanNumber} dispatch charge allocated.`,
                    changes: chargeTo === "company" ? "Transport challan outbound courier recorded. Borne by the company." : "Transport challan outbound courier allocated to customer balance.",
                },
            });
        }
        return;
    }

    // A live unit goes to 'gone_for_service' without notifying the customer.
    await updateServiceRequestItemStatus(
        item.serviceRequestId.toString(),
        item.serialNumber,
        firmId,
        userId,
        "gone_for_service",
        {
            note: params.note || `Dispatched to Service Center: ${challan.serviceCenterName}`,
            ...logisticsDetails,
            chargeTo,
        },
        undefined,
        false,
        "transport_challan_dispatch"
    );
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

            // Replacement-stock-sourced lines have no RMA to update/charge —
            // dispatch just means the stock item is now away (already tracked
            // via its repair cycle / currentChallanId at create time).
            if (!item.serviceRequestId) continue;

            try {
                await markRmaUnitGoneOnChallan({ db, firmId, userId: actorUserId, challan, item, logistics: normalized, share });
            } catch (error) {
                console.error(`Failed to record the dispatch of ${item.serialNumber} on its service request:`, error);
            }
        }
    }

    return true;
}

const scSwapRef = (challanId: ObjectId, newSerial: string) => `sc:${challanId}:${serialKeyOf(newSerial)}`;

/**
 * Staff marked the unit Back from Service by hand while it was out on this challan, and typed the charges there.
 * Returns that row when it is still the unit's newest live "back" row and was written after this challan sent the unit.
 */
function handMadeBackRowSinceDispatch(
    request: ServiceRequest,
    unitStatus: ServiceStatus,
    challan: TransportChallan,
    serialNumber: string
): StatusUpdate | null {
    if (unitStatus !== "back_from_service") return null;
    const rows = rowsOfUnitNewestFirst(request, serialNumber).filter(({ update }) => isLiveUpdate(update));
    const back = rows.find(({ update }) => update.status === "back_from_service");
    if (!back || back.update.details?.chargeSource === "transport_challan_receive") return null;

    const dispatch = rows.find(
        ({ update }) =>
            update.details?.chargeSource === "transport_challan_dispatch" &&
            String(update.details?.challanNumber || "") === challan.challanNumber
    );
    if (dispatch) {
        return back.time > dispatch.time || (back.time === dispatch.time && back.index > dispatch.index) ? back.update : null;
    }
    const sentAt = new Date(challan.dispatchDetails?.sentAt ?? challan.createdAt).getTime() || 0;
    return back.time > sentAt ? back.update : null;
}

/**
 * The receive row becomes the unit's newest "back" row, and only the newest one is billed. So where the receive
 * form was left at zero, the amounts typed on the hand-made row are carried into it: the bill does not drop.
 * An amount typed in the receive form wins. The keys are the ones the charge calculation reads for a "back" row.
 * Who pays follows the hand-made row too, so the amounts stay with the payer staff recorded them for.
 */
function carryHandMadeReturnCharges(details: Record<string, any>, handMade: StatusUpdate | null): Record<string, any> {
    if (!handMade) return details;
    const typed = handMade.details || {};
    const next = { ...details };
    let carried = false;

    const serviceCharge = parseAmount(typed.serviceChargeOnReturn ?? typed.repairCost);
    if (parseAmount(details.serviceChargeOnReturn ?? details.repairCost) <= 0 && serviceCharge > 0) {
        next.serviceChargeOnReturn = serviceCharge;
        next.repairCost = serviceCharge;
        // What was repaired belongs to the charge: the bill and the delivery challan name it from the same row.
        const lines = readRepairLines(typed.partsAndServices);
        if (lines.length > 0 && repairLinesTotal(lines) === serviceCharge) next.partsAndServices = lines;
        carried = true;
    }
    const courierCharge = parseAmount(typed.inboundCourierCharge ?? typed.courierCharge);
    if (parseAmount(details.inboundCourierCharge ?? details.courierCharge) <= 0 && courierCharge > 0) {
        next.inboundCourierCharge = courierCharge;
        next.courierCharge = courierCharge;
        // The docket and courier belong to the charge: kept where the receive form left them empty.
        if (!next.inboundDocketNumber && typed.inboundDocketNumber) next.inboundDocketNumber = typed.inboundDocketNumber;
        if (!next.docketNumber && (typed.inboundDocketNumber || typed.docketNumber)) next.docketNumber = typed.inboundDocketNumber || typed.docketNumber;
        if (!next.courierName && typed.courierName) next.courierName = typed.courierName;
        carried = true;
    }
    if (carried) next.carriedFromUpdateId = String(handMade._id);
    // The payer staff chose on the hand-made row stands for this return. Amounts carried from a row that names
    // no payer were billed to the customer, and stay so.
    const chosen = readChargeTo(typed.chargeTo);
    if (chosen) next.chargeTo = chosen;
    else if (carried) next.chargeTo = "customer";
    return next;
}

// --- NEW FUNCTION: Handling "Receive" Actions ---
type ReceivedChallanItem = {
    originChallanId: string;
    serialNumber: string;
    action: "repaired" | "replaced" | "returned_unrepaired";
    repairCost: string;
    newSerialNumber: string;
    remarks: string;
};

export async function receiveTransportChallanItems(
    firmId: string,
    userId: string,
    receivedItems: ReceivedChallanItem[],
    logistics?: TransportLogisticsInput | null
) {
    // RMA id -> serials back from service, added only once a challan's receive has committed.
    const backFromService = new Map<string, Set<string>>();
    try {
        return await receiveChallanItems(firmId, userId, receivedItems, logistics, backFromService);
    } finally {
        // After the save, so a retried or failed transaction never messages a customer; one message per RMA.
        await notifyCustomersItemsBackFromService(firmId, backFromService);
    }
}

async function receiveChallanItems(
    firmId: string,
    userId: string,
    receivedItems: ReceivedChallanItem[],
    logistics: TransportLogisticsInput | null | undefined,
    backFromService: Map<string, Set<string>>
) {
    const { client, db } = await connectToDatabase();
    const receivedAt = new Date();
    const anchorMode = await getAnchorMode(firmId);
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

        const session = client.startSession();
        // The transaction callback can run again after a write conflict. Anchor links are therefore only collected in it (and
        // written after the commit), and the RMA status update, which is written outside the transaction, runs once per item.
        let pendingLinks: Array<Parameters<typeof linkReplacement>[0]> = [];
        const statusAlreadyWritten = new Set<string>();
        const backOnThisChallan = new Map<string, Set<string>>();
        try {
            await session.withTransaction(async () => {
                pendingLinks = [];
                for (const item of items) {
                    const originalItem = challan.items.find((i) => normalizeSerial(i.serialNumber) === normalizeSerial(item.serialNumber));
                    if (!originalItem) continue;
                    if (originalItem.received) {
                        throw new Error(
                            `Serial ${item.serialNumber} is already marked received on challan ${challan.challanNumber}.`
                        );
                    }

                    const subject = await subjectForItem(db, firmId, originalItem);
                    const share = allocatedShares[item._shareIndex] || 0;
                    const returnedSerialNumber = getReturnedSerialNumber(item);

                    // Snapshot a stock-sourced item's pre-receive state so a later
                    // reversal can restore it exactly.
                    let preReceiveStockSnapshot: { status: string; serialNumber: string } | null = null;
                    if (subject.kind === "replacement_stock") {
                        const stockDoc = await getReplacementStockItemForFirm(subject.replacementStockId.toString(), firmId);
                        if (!stockDoc) throw new Error(`Replacement stock item for serial ${item.serialNumber} not found.`);
                        preReceiveStockSnapshot = { status: stockDoc.status, serialNumber: stockDoc.serialNumber };
                    }

                    // Closes the exact repair cycle this challan opened for this
                    // subject — this is what replaces the old cross-challan
                    // "already received" scan, so a legitimately re-sent item
                    // (its earlier cycle already closed on a different challan)
                    // is never confused with this new, still-open cycle.
                    await closeCycle({
                        firmId,
                        userId,
                        subject,
                        challanId: challanOid,
                        action: item.action,
                        resultingSerialNumber: returnedSerialNumber,
                        repairCost: parseFloat(item.repairCost) || 0,
                        remarks: item.remarks || "",
                        receiveMode: normalized.mode,
                        courierName: normalized.courierName,
                        docketNumber: normalized.docketNumber,
                        personName: normalized.personName,
                        inboundCourierCharge: share,
                        preReceiveStockSnapshot,
                        session,
                    });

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
                        { _id: challanOid, "items.serialNumber": originalItem.serialNumber },
                        {
                            $set: {
                                "items.$.received": true,
                                "items.$.receiveDetails": receiveDetails,
                            },
                        },
                        { session }
                    );

                    if (subject.kind === "replacement_stock") {
                        // Track 2: a standalone replacement-stock item re-sent for
                        // repair. No RMA/customer is billed for this — it's a
                        // firm-internal maintenance trip.
                        if (!returnedSerialNumber) {
                            throw new Error(`A new serial number is required for replaced item ${item.serialNumber}.`);
                        }
                        await applyReceiveToStockItem({
                            firmId,
                            stockItemId: subject.replacementStockId,
                            action: item.action,
                            newSerialNumber: item.newSerialNumber,
                            session,
                        });
                        continue;
                    }

                    // Track 1: a live RMA line item.
                    const serviceRequestId = originalItem.serviceRequestId!;
                    const serviceRequest = withUnitStatuses(await db.collection<ServiceRequest>("serviceRequests").findOne(
                        { _id: serviceRequestId },
                        { session }
                    ));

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
                                isLiveUpdate(u) &&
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
                        // What the service center did (e.g. parts changed); printed on the delivery challan.
                        ...(item.remarks?.trim() ? { serviceCenterRemarks: item.remarks.trim() } : {}),
                    };

                    if (wasReplacement || isCurrentlyTerminal || startedAsTerminal || hasTerminalStatusHistory) {
                        if (!returnedSerialNumber) {
                            throw new Error(`A new serial number is required for replaced item ${item.serialNumber}.`);
                        }

                        const stockBefore = await getReturnedItemStockRecord({
                            firmId,
                            serviceRequestId,
                            originalSerialNumber: originalItem.serialNumber,
                            session,
                        });
                        const stocked = await addReturnedItemToReplacementStock({
                            firmId,
                            userId,
                            productId: product.productId.toString(),
                            productName: product.productName,
                            modelNo: (product as any).modelNo || (product as any).model || "",
                            companyName: product.companyName,
                            serialNumber: returnedSerialNumber,
                            action: item.action,
                            serviceRequestId: serviceRequestId.toString(),
                            originalSerialNumber: originalItem.serialNumber,
                            session,
                        });
                        // Which stock record this receive wrote, and what it looked like before: a reversal acts on it alone.
                        await db.collection("transportChallans").updateOne(
                            { _id: challanOid, "items.serialNumber": originalItem.serialNumber },
                            {
                                $set: {
                                    "items.$.receiveDetails.stockRecordId": stocked._id,
                                    "items.$.receiveDetails.stockRecordCreated": !stockBefore,
                                    "items.$.receiveDetails.stockRecordBefore": stockBefore
                                        ? {
                                              status: stockBefore.status,
                                              serialNumber: stockBefore.serialNumber,
                                              repairCycleCount: stockBefore.repairCycleCount ?? 0,
                                          }
                                        : null,
                                },
                            },
                            { session }
                        );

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
                                    // The customer already has their unit back (or a replacement): the company bears this.
                                    chargeTo: "company",
                                    note: `Transport challan ${challan.challanNumber} receive charge allocated for replacement/terminal unit.`,
                                    changes: "Transport challan inbound courier/service charge recorded. Borne by the company: the unit was already final.",
                                },
                            });
                        }

                        console.log(
                            `Terminal/replacement item ${item.serialNumber} (current: ${serviceItem.status}, starting: ${originalItem.startingStatus || "unknown"}) was received into replacement stock as ${returnedSerialNumber}.`
                        );
                    } else {
                        // The service center sent a different unit: the RMA shows which one the customer gets, and the
                        // new serial inherits the purchase date of the one it replaces.
                        const swapped = anchorMode !== "off" && item.action === "replaced" && !!returnedSerialNumber;
                        // Only mode on shows the new serial on the RMA; shadow writes nothing to jobs.
                        const showNewSerial = swapped && anchorMode === "on";
                        const statusKey = normalizeSerial(item.serialNumber);
                        if (!statusAlreadyWritten.has(statusKey)) {
                            const handMade = handMadeBackRowSinceDispatch(serviceRequest, serviceItem.status, challan, item.serialNumber);
                            // Who pays the return: the company for a unit under warranty with no damage marked, else the customer.
                            const receiveRow = { ...logisticsDetails, chargeTo: defaultChargeTo(serviceItem) };
                            const rowDetails = carryHandMadeReturnCharges(
                                showNewSerial ? { ...receiveRow, newSerialNumber: returnedSerialNumber } : receiveRow,
                                handMade
                            );
                            await updateServiceRequestItemStatus(
                                serviceRequestId.toString(),
                                item.serialNumber,
                                firmId,
                                userId,
                                "back_from_service",
                                rowDetails,
                                undefined,
                                false,
                                "transport_challan_receive"
                            );
                            statusAlreadyWritten.add(statusKey);
                            const requestKey = serviceRequestId.toString();
                            backOnThisChallan.set(requestKey, (backOnThisChallan.get(requestKey) ?? new Set()).add(item.serialNumber));
                        }
                        if (swapped) {
                            const contact = await db.collection("contacts").findOne({ _id: serviceRequest.contactId }, { projection: { name: 1, phone: 1 }, session });
                            pendingLinks.push({
                                firmId,
                                oldSerial: serviceItem.serialNumber,
                                newSerial: returnedSerialNumber!,
                                ref: { kind: "rma_service_center", ref: scSwapRef(challanOid, returnedSerialNumber!), id: serviceRequest._id.toString(), code: serviceRequest.rmaCode },
                                eventAt: receivedAt,
                                oldItem: {
                                    purchaseDate: serviceItem.purchaseDate,
                                    job: { kind: "rma", id: serviceRequest._id.toString(), code: serviceRequest.rmaCode },
                                    companyId: product.companyId,
                                    companyName: product.companyName,
                                    productId: product.productId,
                                    productName: product.productName,
                                },
                                ctx: { mode: anchorMode, userId, owner: { contactId: serviceRequest.contactId, phoneDigits: localPhoneDigits(contact?.phone), name: String(contact?.name ?? "") } },
                            });
                        }
                    }
                }
            });
        } finally {
            await session.endSession();
        }

        for (const [requestKey, serials] of backOnThisChallan) {
            const all = backFromService.get(requestKey) ?? new Set<string>();
            serials.forEach((serial) => all.add(serial));
            backFromService.set(requestKey, all);
        }

        // The receive is committed; recording the swap in the anchors can never undo it.
        for (const link of pendingLinks) {
            try {
                const result = await linkReplacement(link);
                if (!result.linked && result.reason === "cycle") {
                    console.warn(`[serial-anchor] service center swap ${link.oldSerial} -> ${link.newSerial} on ${link.ref.code} was not linked: it would loop`);
                }
            } catch (error) {
                console.error(`[serial-anchor] could not record the service center swap ${link.oldSerial} -> ${link.newSerial} on ${link.ref.code}:`, error);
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
    let pendingUnlink: { serial: string; ref: string } | null = null;

    try {
        await session.withTransaction(async () => {
            pendingUnlink = null;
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

            const subject = await subjectForItem(db, firmId, challanItem);

            // Reopens the exact repair cycle this challan closed. This must
            // happen for every reversal (both subject kinds) so the repair-cycle
            // collection — the single source of truth for "is this item
            // currently out for repair" — stays in sync with the challan item's
            // `received` flag; otherwise a later legitimate receive would find
            // no open cycle and be rejected.
            const reopenedCycle = await reopenCycle({ firmId, userId, subject, challanId: challan._id, reason, session });

            if (subject.kind === "replacement_stock") {
                if (reopenedCycle.preReceiveStockSnapshot) {
                    await restoreReplacementStockSnapshot(
                        firmId,
                        subject.replacementStockId,
                        reopenedCycle.preReceiveStockSnapshot,
                        challan._id,
                        session
                    );
                } else {
                    await setStockItemChallan(firmId, subject.replacementStockId, challan._id, session);
                }

                const reversalLog: TransportChallanItemReceiveReversal = {
                    reversedAt: now,
                    reversedByUserId: new ObjectId(userId),
                    reason: reason || "",
                    previousReceiveDetails: challanItem.receiveDetails,
                };
                await db.collection<TransportChallan>("transportChallans").updateOne(
                    { _id: challan._id, firmId: new ObjectId(firmId), "items.serialNumber": challanItem.serialNumber },
                    {
                        $set: { "items.$.received": false, updatedAt: now },
                        $unset: { "items.$.receiveDetails": "" },
                        $push: { "items.$.receiveReversalHistory": reversalLog },
                    },
                    { session }
                );

                const refreshedChallan = await db.collection<TransportChallan>("transportChallans").findOne(
                    { _id: challan._id, firmId: new ObjectId(firmId) },
                    { session }
                );
                if (refreshedChallan) {
                    const status = deriveTransportChallanReceiveStatus(refreshedChallan.items || [], refreshedChallan.status);
                    await db.collection<TransportChallan>("transportChallans").updateOne(
                        { _id: refreshedChallan._id, firmId: new ObjectId(firmId) },
                        { $set: { status, updatedAt: now } },
                        { session }
                    );
                }
                return; // stock-sourced subject: nothing else to do
            }

            const serviceRequest = withUnitStatuses(await db.collection<ServiceRequest>("serviceRequests").findOne(
                { _id: challanItem.serviceRequestId, firmId: new ObjectId(firmId) },
                { session }
            ));
            if (!serviceRequest) throw new Error("Linked service request not found.");

            const swappedSerial = challanItem.receiveDetails.action === "replaced" ? challanItem.receiveDetails.newSerialNumber?.trim() : "";
            if (swappedSerial) pendingUnlink = { serial: swappedSerial, ref: scSwapRef(challan._id, swappedSerial) };

            const productIndex = serviceRequest.servicedProducts.findIndex((p) =>
                p.items.some((i) => normalizeSerial(i.serialNumber) === normalizeSerial(serialNumber))
            );
            if (productIndex < 0) throw new Error("Service item not found in linked request.");

            const itemIndex = serviceRequest.servicedProducts[productIndex].items.findIndex(
                (i) => normalizeSerial(i.serialNumber) === normalizeSerial(serialNumber)
            );
            const currentItem = serviceRequest.servicedProducts[productIndex].items[itemIndex];

            // Only restore the RMA item's status if this was the most recent
            // repair cycle for it — if a newer cycle has since started (or even
            // closed), the item has moved on and this reversal should only
            // undo the challan-level receive record, not rewind live status.
            const allCycles = await getCyclesForSubject(firmId, subject, session);
            const maxCycleNumber = allCycles.reduce((max, c) => Math.max(max, c.cycleNumber), 0);
            const isLatestCycle = reopenedCycle.cycleNumber === maxCycleNumber;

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
            // Units that share a serial were moved together by the receive, so they go back together.
            const unitKey = normalizeSerial(serialNumber);
            const wasMovedByReceive = (item: { serialNumber: string; status: ServiceStatus }) =>
                normalizeSerial(item.serialNumber) === unitKey && item.status === "back_from_service";
            const canRestoreServiceStatus =
                isLatestCycle &&
                serviceRequest.servicedProducts.some((product) => product.items.some(wasMovedByReceive)) &&
                !!latestBackUpdate;

            let updatedServicedProducts = serviceRequest.servicedProducts;
            let nextOverallStatus = serviceRequest.status;

            // A closed or replaced unit was received into replacement stock: it is out again, so it leaves the shelf.
            // Only the stock record this receive wrote is touched, and only when this was the unit's last trip.
            const received = challanItem.receiveDetails;
            if (received.stockRecordId) {
                if (isLatestCycle) {
                    await removeReturnedItemFromReplacementStock({
                        firmId,
                        serviceRequestId: serviceRequest._id,
                        originalSerialNumber: challanItem.serialNumber,
                        challanId: challan._id,
                        recorded: {
                            stockRecordId: received.stockRecordId,
                            created: received.stockRecordCreated === true,
                            before: received.stockRecordBefore ?? null,
                            receivedAt: received.receivedAt,
                        },
                        session,
                    });
                }
            } else if (isLatestCycle && relatedBackUpdates.length === 0) {
                // A receive made before the stock record was written down: it stocked the unit only if it wrote no "back" row.
                await removeReturnedItemFromReplacementStock({
                    firmId,
                    serviceRequestId: serviceRequest._id,
                    originalSerialNumber: challanItem.serialNumber,
                    challanId: challan._id,
                    session,
                });
            }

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

            const previousStatus = (latestBackUpdate?.details?.from as ServiceStatus) || "gone_for_service";
            if (canRestoreServiceStatus && previousStatus === "back_from_service") {
                // Staff had already marked the unit back by hand before this receive: it stays Back from Service, and
                // the row they wrote is the newest live one again. No status row is added, so that row is the one billed.
                updatedStatusUpdates.push({
                    _id: new ObjectId(),
                    status: "informationUpdated",
                    updatedAt: now,
                    updatedByUserId: new ObjectId(userId),
                    details: {
                        item: serialNumber,
                        note: `Transport receive entry reversed for challan ${challan.challanNumber}. ${serialNumber} stays Back from Service, as it was marked before the receive.`,
                        reversalReason: reason || "",
                        reversalOfReceiveAt: challanItem.receiveDetails.receivedAt,
                        changes: "Transport challan receive reversed.",
                    },
                });
            } else if (canRestoreServiceStatus) {
                const allowedPrevious: ServiceStatus[] = ["gone_for_service", "in_house_repair", "in_for_service"];
                const restoreStatus = allowedPrevious.includes(previousStatus) ? previousStatus : "gone_for_service";

                updatedServicedProducts = serviceRequest.servicedProducts.map((product) => ({
                    ...product,
                    items: product.items.map((item) => (wasMovedByReceive(item) ? { ...item, status: restoreStatus } : item)),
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
                { _id: challan._id, firmId: new ObjectId(firmId), "items.serialNumber": challanItem.serialNumber },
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

    // Undoing the swap in the anchors happens after the reversal is committed and never fails it.
    const undo = pendingUnlink as { serial: string; ref: string } | null;
    if (undo) {
        try {
            const mode = await getAnchorMode(firmId);
            if (mode !== "off") await unlink({ firmId, serial: undo.serial, ref: undo.ref, reason: "service center receive reversed", ctx: { mode, userId } });
        } catch (error) {
            console.error(`[serial-anchor] could not undo the service center swap of ${undo.serial}:`, error);
        }
    }

    return true;
}
