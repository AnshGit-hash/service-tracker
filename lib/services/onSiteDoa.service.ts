import { moduleAllowsSideEffect, requireModuleForAction } from "@/lib/entitlements/firm-checks";
import { ObjectId } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import type { DecodedToken } from "@/lib/models/user.model";
import type { DoaRequest, OnSiteRequest } from "@/lib/models/onSiteRequest.model";
import { cancelActivePartRequest, getAuthorizedOnSiteRequest } from "@/lib/services/onSiteRequest.service";
import { OnSiteFlowError } from "@/lib/services/on-site-flow-error";
import { PUBLIC_URL_BASE } from "@/lib/services/upload.service";
import { getAvailableReplacementStock, reserveReplacementStockForOnSite } from "@/lib/services/replacementStock.service";
import { availableBranchUnits, reserveBranchUnit } from "@/lib/services/branchStock.service";
import { releaseDoaReplacement } from "@/lib/services/onSiteDoaCleanup";
import { serialRegex } from "@/lib/services/serviceRequest.service";
import { notifyDoaApproved, notifyDoaDeclined, notifyDoaRequested } from "@/lib/services/notification-events";
import { assertOnsiteUploadUrl } from "@/lib/utils/on-site-visit";
import { effectiveWarrantyDecision } from "@/lib/utils/on-site-warranty";
import { ACTIVE_DOA_STATUSES, activeDoa } from "@/lib/utils/on-site-doa";

/**
 * "Dead on arrival": the engineer visited, found the product beyond repair and
 * asks for a new unit.
 *
 *   engineer: request DOA (reason + photos) ─▶ ticket goes to "doa"
 *   office:   approve (pick the replacement unit from stock) / reject
 *   engineer: hands the unit over and closes the job with the customer's OTP
 *             (see closeOnSiteRequest, which finishes the DOA)
 *
 * The replacement unit is taken out of stock when the office approves, so two
 * tickets can never be promised the same unit; it goes back on the shelf if the
 * DOA is called off before the handover. A ticket that belongs to an on-site
 * service center is served from that center's own units, any other from the
 * firm's replacement stock.
 */

type Actor = Pick<DecodedToken, "id" | "role" | "firmId" | "name" | "branchId">;

export { OnSiteFlowError };

const FIRM_ROLES = ["firmAdmin", "employee", "branchManager"];
const WORKING_STATUSES = ["work_in_progress", "on_hold", "awaiting_part"];
const MAX_PHOTOS = 10;

const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);

async function load(requestId: string, actor: Actor): Promise<OnSiteRequest> {
    try {
        return await getAuthorizedOnSiteRequest(requestId, actor);
    } catch (e: any) {
        throw new OnSiteFlowError(e?.message || "Request not found.");
    }
}

function requireRole(actor: Actor, roles: string[], message: string) {
    if (!roles.includes(actor.role)) throw new OnSiteFlowError(message);
}

function findDoa(request: OnSiteRequest, doaId: string): DoaRequest {
    const doa = ObjectId.isValid(doaId) ? (request.doaRequests ?? []).find((d) => d._id.toString() === doaId) : undefined;
    if (!doa) throw new OnSiteFlowError("That DOA request wasn't found.");
    return doa;
}

function photoList(value: unknown): string[] {
    if (!Array.isArray(value) || value.length === 0) throw new OnSiteFlowError("Add at least one photo showing why the product can't be repaired.");
    if (value.length > MAX_PHOTOS) throw new OnSiteFlowError(`At most ${MAX_PHOTOS} photos can be added.`);
    try {
        return value.map((u) => assertOnsiteUploadUrl(u, PUBLIC_URL_BASE, "photo"));
    } catch (e: any) {
        throw new OnSiteFlowError(e.message);
    }
}

export type DoaRequestInput = { reason?: unknown; notes?: unknown; photos?: unknown; faultySerialNumber?: unknown };

/** The engineer asks for a replacement unit. The ticket goes to "doa" until the office decides and the unit is handed over. */
export async function requestOnSiteDoa(requestId: string, actor: Actor, data: DoaRequestInput) {
    requireRole(actor, ["engineer"], "Only the assigned engineer can request a DOA.");
    const request = await load(requestId, actor);

    if (activeDoa(request)) throw new OnSiteFlowError("A DOA request is already open for this job.");
    if (!WORKING_STATUSES.includes(request.status)) {
        throw new OnSiteFlowError(request.status === "doa" ? "A DOA request is already open for this job." : "Start work before requesting a DOA.");
    }
    if (!request.warranty) throw new OnSiteFlowError("Check the warranty first, so the office knows whether the product can be replaced.");
    if (effectiveWarrantyDecision(request.warranty) === "out_of_warranty") {
        throw new OnSiteFlowError("This product is out of warranty, so it can't be replaced as a DOA. Ask the office to review the warranty decision if that is wrong.");
    }

    const reason = text(data.reason, 1000);
    if (reason.length < 5) throw new OnSiteFlowError("Explain why the product can't be repaired.");
    const photos = photoList(data.photos);
    const faultySerialNumber = text(data.faultySerialNumber, 100) || text(request.productDetails?.serialNumber, 100);
    if (!faultySerialNumber) throw new OnSiteFlowError("Enter the serial number of the faulty unit.");
    const notes = text(data.notes, 500);

    const now = new Date();
    const doa: DoaRequest = {
        _id: new ObjectId(),
        status: "requested",
        reason,
        ...(notes ? { notes } : {}),
        photos,
        faultySerialNumber,
        productName: request.productDetails?.name ?? "",
        ...(request.productDetails?.model ? { modelNo: request.productDetails.model } : {}),
        requestedByUserId: new ObjectId(actor.id),
        requestedAt: now,
        replacement: null,
    };

    const { db } = await connectToDatabase();
    const res = await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        {
            _id: request._id,
            status: { $in: WORKING_STATUSES as any },
            doaRequests: { $not: { $elemMatch: { status: { $in: ACTIVE_DOA_STATUSES } } } },
        },
        {
            $set: { status: "doa", updatedAt: now },
            $push: {
                doaRequests: doa,
                logs: {
                    status: "doa",
                    updatedAt: now,
                    updatedByUserId: new ObjectId(actor.id),
                    notes: `DOA requested: ${reason}`,
                    metadata: { doaRequestId: doa._id, faultySerialNumber },
                },
            },
        }
    );
    if (res.matchedCount === 0) throw new OnSiteFlowError("This job changed while you were requesting. Please refresh and try again.");

    if (request.status === "awaiting_part") await cancelActivePartRequest(db, request, actor.id, "A DOA was requested for this job.");

    await notifyDoaRequested(request, actor.id, faultySerialNumber);
    return { id: doa._id.toString() };
}

export type DoaApproveInput = {
    /** A unit from the firm's replacement stock. */
    stockItemId?: unknown;
    /** Otherwise, a unit sent from elsewhere (e.g. directly by the manufacturer). */
    serialNumber?: unknown;
    productName?: unknown;
    modelNo?: unknown;
    notes?: unknown;
};

/**
 * Units the office can pick from when approving, best matches first: the ticket's service center's own
 * units, or the firm's available replacement stock for a ticket that doesn't belong to a center.
 */
export async function listDoaStockOptions(requestId: string, actor: Actor) {
    requireRole(actor, FIRM_ROLES, "Only the office can choose the replacement unit.");
    const request = await load(requestId, actor);
    let branchName: string | null = null;
    let units: { id: string; serialNumber: string; productName: string; modelNo?: string; companyName?: string }[];
    // The unit comes from the service center's shelf (Branches) or the firm's replacement stock (Stock); with that module off there is nothing to offer.
    if (!(await moduleAllowsSideEffect(request.firmId, request.branchId ? "branches" : "stock", "doa-stock-options"))) {
        units = [];
    } else if (request.branchId) {
        const { db } = await connectToDatabase();
        branchName = (await db.collection("onSiteBranches").findOne({ _id: request.branchId }, { projection: { name: 1 } }))?.name ?? null;
        units = await availableBranchUnits(db, request.branchId, request.firmId);
    } else {
        units = await getAvailableReplacementStock(actor.firmId!);
    }
    const name = String(request.productDetails?.name ?? "").trim().toLowerCase();
    const model = String(request.productDetails?.model ?? "").trim().toLowerCase();
    const options = units.map((u) => ({
        id: u.id,
        serialNumber: u.serialNumber,
        productName: u.productName,
        modelNo: u.modelNo,
        companyName: u.companyName,
        suggested: (!!name && u.productName.trim().toLowerCase() === name) || (!!model && (u.modelNo ?? "").trim().toLowerCase() === model),
    }));
    options.sort((a, b) => Number(b.suggested) - Number(a.suggested));
    return { options, source: request.branchId ? ("branch" as const) : ("firm" as const), branchId: request.branchId?.toString() ?? null, branchName };
}

/** The office approves the DOA and says which unit the engineer hands over. */
export async function approveOnSiteDoa(requestId: string, doaId: string, actor: Actor, data: DoaApproveInput) {
    requireRole(actor, FIRM_ROLES, "Only the office can approve a DOA.");
    const request = await load(requestId, actor);
    const doa = findDoa(request, doaId);
    if (doa.status !== "requested" || request.status !== "doa") throw new OnSiteFlowError("This DOA request can't be approved any more.");

    const { db } = await connectToDatabase();
    const now = new Date();
    const notes = text(data.notes, 500);
    let reservedStockId: ObjectId | null = null;
    let replacement: NonNullable<DoaRequest["replacement"]>;
    const branchId = request.branchId ?? null;

    if (data.stockItemId) {
        await requireModuleForAction(request.firmId, branchId ? "branches" : "stock", "doa-replacement-from-stock");
        const id = String(data.stockItemId);
        if (!ObjectId.isValid(id)) throw new OnSiteFlowError("Choose a unit from stock.");
        const unit = branchId
            ? await reserveBranchUnit(db, {
                  unitId: id,
                  firmId: request.firmId,
                  branchId,
                  request,
                  originalSerialNumber: doa.faultySerialNumber,
                  customerName: request.customerDetails?.name ?? "",
                  by: { id: actor.id, name: actor.name },
              })
            : await reserveReplacementStockForOnSite({
                  stockItemId: id,
                  firmId: actor.firmId!,
                  onSiteRequestId: request._id,
                  originalSerialNumber: doa.faultySerialNumber,
                  customerName: request.customerDetails?.name ?? "",
              });
        if (!unit) throw new OnSiteFlowError("That unit isn't available any more. Choose another one.");
        reservedStockId = unit._id;
        replacement = {
            stockItemId: unit._id,
            stockSource: branchId ? "branch" : "firm",
            ...(branchId ? { branchId } : {}),
            serialNumber: unit.serialNumber,
            productName: unit.productName,
            modelNo: unit.modelNo,
            companyName: unit.companyName,
            ...(notes ? { notes } : {}),
            approvedByUserId: new ObjectId(actor.id),
            approvedAt: now,
        };
    } else {
        const serialNumber = text(data.serialNumber, 100);
        const productName = text(data.productName, 120);
        if (!serialNumber) throw new OnSiteFlowError("Choose a unit from stock, or enter the serial number of the new unit.");
        if (productName.length < 2) throw new OnSiteFlowError("Enter the product name of the new unit.");
        const inStock = await db.collection("replacementStock").findOne({ firmId: request.firmId, serialNumber: serialRegex(serialNumber) }, { projection: { _id: 1 } });
        if (inStock) throw new OnSiteFlowError("That serial number is already in your replacement stock. Pick it from the list instead.");
        const atCenter = await db.collection("branchUnits").findOne({ firmId: request.firmId, serialNumber: serialRegex(serialNumber) }, { projection: { _id: 1 } });
        if (atCenter) throw new OnSiteFlowError("That serial number is already in a service center's stock. Pick it from the list instead.");
        const modelNo = text(data.modelNo, 120);
        replacement = {
            stockItemId: null,
            serialNumber,
            productName,
            ...(modelNo ? { modelNo } : {}),
            ...(notes ? { notes } : {}),
            approvedByUserId: new ObjectId(actor.id),
            approvedAt: now,
        };
    }

    const releaseOnFailure = async () => {
        if (reservedStockId) await releaseDoaReplacement(db, request, replacement, actor.id);
    };

    if (replacement.serialNumber.trim().toLowerCase() === doa.faultySerialNumber.trim().toLowerCase()) {
        await releaseOnFailure();
        throw new OnSiteFlowError("The new unit can't have the same serial number as the faulty one.");
    }
    // The same unit must never be promised to two jobs.
    const taken = await db.collection<OnSiteRequest>("onSiteRequests").findOne(
        {
            firmId: request.firmId,
            _id: { $ne: request._id },
            doaRequests: { $elemMatch: { status: { $in: ["approved", "delivered"] }, "replacement.serialNumber": serialRegex(replacement.serialNumber) } },
        },
        { projection: { ticketId: 1 } }
    );
    if (taken) {
        await releaseOnFailure();
        throw new OnSiteFlowError(`That unit is already assigned to ticket ${taken.ticketId}.`);
    }

    const res = await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: request._id, status: "doa", doaRequests: { $elemMatch: { _id: doa._id, status: "requested" } } },
        {
            $set: { "doaRequests.$.status": "approved", "doaRequests.$.replacement": replacement, updatedAt: now },
            $push: {
                logs: {
                    status: "doa",
                    updatedAt: now,
                    updatedByUserId: new ObjectId(actor.id),
                    notes: `DOA approved. Replacement unit ${replacement.serialNumber}.`,
                    metadata: { doaRequestId: doa._id, replacementSerial: replacement.serialNumber },
                },
            },
        }
    );
    if (res.matchedCount === 0) {
        await releaseOnFailure();
        throw new OnSiteFlowError("This DOA request changed. Please refresh and try again.");
    }

    await notifyDoaApproved(request, actor.id, replacement.serialNumber);
    return { replacementSerial: replacement.serialNumber };
}

/** The office turns the DOA down. The job goes back to work in progress. */
export async function rejectOnSiteDoa(requestId: string, doaId: string, actor: Actor, data: { reason?: unknown }) {
    requireRole(actor, FIRM_ROLES, "Only the office can reject a DOA.");
    const request = await load(requestId, actor);
    const doa = findDoa(request, doaId);
    if (doa.status !== "requested" || request.status !== "doa") throw new OnSiteFlowError("This DOA request can't be rejected any more.");
    const reason = text(data.reason, 500);
    if (reason.length < 3) throw new OnSiteFlowError("Give a reason so the engineer knows why.");

    const now = new Date();
    const { db } = await connectToDatabase();
    const res = await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: request._id, status: "doa", doaRequests: { $elemMatch: { _id: doa._id, status: "requested" } } },
        {
            $set: {
                status: "work_in_progress",
                "doaRequests.$.status": "rejected",
                "doaRequests.$.rejectedAt": now,
                "doaRequests.$.rejectedByUserId": new ObjectId(actor.id),
                "doaRequests.$.rejectReason": reason,
                updatedAt: now,
            },
            $push: {
                logs: { status: "work_in_progress", updatedAt: now, updatedByUserId: new ObjectId(actor.id), notes: `DOA rejected: ${reason}`, metadata: { doaRequestId: doa._id } },
            },
        }
    );
    if (res.matchedCount === 0) throw new OnSiteFlowError("This DOA request changed. Please refresh and try again.");

    await notifyDoaDeclined(request, actor, "DOA rejected", reason);
    return true;
}

/**
 * Calls off a DOA. The engineer can withdraw one the office hasn't approved yet;
 * the office can cancel at any point before the handover (a reserved unit goes
 * back to stock). The job goes back to work in progress.
 */
export async function cancelOnSiteDoa(requestId: string, doaId: string, actor: Actor, data: { reason?: unknown }) {
    requireRole(actor, ["engineer", ...FIRM_ROLES], "You can't cancel this DOA request.");
    const request = await load(requestId, actor);
    const doa = findDoa(request, doaId);
    if (!ACTIVE_DOA_STATUSES.includes(doa.status) || request.status !== "doa") throw new OnSiteFlowError("This DOA request is already finished.");
    if (actor.role === "engineer" && doa.status !== "requested") {
        throw new OnSiteFlowError("The office has already approved this DOA. Ask them to cancel it.");
    }
    const reason = text(data.reason, 500);
    if (actor.role !== "engineer" && reason.length < 3) throw new OnSiteFlowError("Give a reason so the engineer knows why.");

    const now = new Date();
    const { db } = await connectToDatabase();
    const res = await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: request._id, status: "doa", doaRequests: { $elemMatch: { _id: doa._id, status: { $in: ACTIVE_DOA_STATUSES } } } },
        {
            $set: {
                status: "work_in_progress",
                "doaRequests.$.status": "cancelled",
                "doaRequests.$.cancelledAt": now,
                "doaRequests.$.cancelledByUserId": new ObjectId(actor.id),
                "doaRequests.$.cancelReason": reason || "Withdrawn by the engineer.",
                updatedAt: now,
            },
            $push: {
                logs: {
                    status: "work_in_progress",
                    updatedAt: now,
                    updatedByUserId: new ObjectId(actor.id),
                    notes: `DOA cancelled: ${reason || "Withdrawn by the engineer."}`,
                    metadata: { doaRequestId: doa._id },
                },
            },
        }
    );
    if (res.matchedCount === 0) throw new OnSiteFlowError("This DOA request changed. Please refresh and try again.");

    await releaseDoaReplacement(db, request, doa.replacement, actor.id);

    await notifyDoaDeclined(request, actor, "DOA request cancelled", reason);
    return true;
}
