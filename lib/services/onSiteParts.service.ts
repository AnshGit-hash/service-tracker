import { moduleAllowsSideEffect, requireModuleForAction } from "@/lib/entitlements/firm-checks";
import { ObjectId, type Db } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import type { DecodedToken } from "@/lib/models/user.model";
import type { OnSiteRequest, OnSiteWarranty, PartIssuedFromStock, PartRequest, PartRequestItem, PartRequestStatus } from "@/lib/models/onSiteRequest.model";
import { getAuthorizedOnSiteRequest, restockCancelledPartRequest } from "@/lib/services/onSiteRequest.service";
import { issuePartsFromBranchStock, restockIssuedParts, stockOptionsForRequest } from "@/lib/services/branchStock.service";
import { carryOverFromAnchor, resolveWarrantyCarryOver } from "@/lib/services/serialHistory.service";
import { getAnchorMode, isAnchorable, parseTypedDate, resolveEffectiveDate, resolveForRegistration } from "@/lib/services/serialAnchor.service";
import { dayString } from "@/lib/utils/serial-key";
import { OnSiteFlowError } from "@/lib/services/on-site-flow-error";
import { PUBLIC_URL_BASE } from "@/lib/services/upload.service";
import {
    notifyPartCancelled,
    notifyPartQuoted,
    notifyPartReceived,
    notifyPartRequested,
    notifyPartSent,
    notifyWarrantyOverridden,
} from "@/lib/services/notification-events";
import { assertOnsiteUploadUrl } from "@/lib/utils/on-site-visit";
import {
    amountToCollect,
    assessWarranty,
    effectiveWarrantyDecision,
    parseMoney,
    parseSaleDate,
    type WarrantyDecision,
    type WarrantyExclusion,
} from "@/lib/utils/on-site-warranty";

/**
 * The warranty check and the "I need a part" loop for on-site jobs.
 *
 *   engineer: assess warranty ─▶ request part ─┐
 *   office:   quote (cost + amount to collect) ─▶ mark sent
 *   engineer: part received ─▶ work resumes
 *
 * While a part is being sorted out the ticket is "awaiting_part". Only one
 * part request is open at a time.
 */

type Actor = Pick<DecodedToken, "id" | "role" | "firmId" | "name" | "branchId">;

export { OnSiteFlowError };

/** Everyone who works the office side of a job: the firm's staff and the manager of the center the job belongs to. */
const FIRM_ROLES = ["firmAdmin", "employee", "branchManager"];
/** Only the firm itself decides the warranty. */
const FIRM_STAFF_ROLES = ["firmAdmin", "employee"];
const WORKING_STATUSES = ["work_in_progress", "on_hold", "awaiting_part"];
const ACTIVE_PART_STATUSES: PartRequestStatus[] = ["requested", "quoted", "sent"];
const MAX_ITEMS = 20;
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

const activePart = (request: OnSiteRequest) => (request.partRequests ?? []).find((p) => ACTIVE_PART_STATUSES.includes(p.status));

function findPart(request: OnSiteRequest, partId: string): PartRequest {
    const part = ObjectId.isValid(partId) ? (request.partRequests ?? []).find((p) => p._id.toString() === partId) : undefined;
    if (!part) throw new OnSiteFlowError("That part request wasn't found.");
    return part;
}

function urlList(value: unknown, what: string, max: number): string[] {
    if (value === undefined || value === null) return [];
    if (!Array.isArray(value)) throw new OnSiteFlowError(`Invalid ${what}.`);
    if (value.length > max) throw new OnSiteFlowError(`At most ${max} ${what} can be added.`);
    try {
        return value.map((u) => assertOnsiteUploadUrl(u, PUBLIC_URL_BASE, what.replace(/s$/, "")));
    } catch (e: any) {
        throw new OnSiteFlowError(e.message);
    }
}

/* ------------------------------------------------------------------ */
/* Warranty                                                            */
/* ------------------------------------------------------------------ */

export type WarrantyInput = {
    saleDate?: unknown;
    warrantyMonths?: unknown;
    exclusions?: unknown;
    noInvoice?: unknown;
    invoiceUrl?: unknown;
    evidencePhotos?: unknown;
    notes?: unknown;
};

/**
 * The engineer checks the warranty: sale date and period from the invoice, and
 * whether the failure came from water, physical damage or high voltage. The
 * decision is worked out here from those answers.
 */
export async function assessOnSiteWarranty(requestId: string, actor: Actor, data: WarrantyInput) {
    requireRole(actor, ["engineer"], "Only the assigned engineer can check the warranty.");
    const request = await load(requestId, actor);
    if (!WORKING_STATUSES.includes(request.status)) {
        throw new OnSiteFlowError("Start work before checking the warranty.");
    }
    if (request.warranty?.override) {
        throw new OnSiteFlowError("The office has already decided the warranty for this job.");
    }
    const active = activePart(request);
    if (active && (active.status === "quoted" || active.status === "sent")) {
        throw new OnSiteFlowError("The office has already priced a part. Ask them to change the warranty decision.");
    }

    // A known serial keeps its first purchase date: the sale date is the one on record (the anchor, or for a replaced unit the
    // original purchase), from our own records, and no invoice has to be shown for it.
    const serial = String(request.productDetails?.serialNumber ?? "").trim();
    const firmId = String(request.firmId);
    const anchorMode = await getAnchorMode(firmId);
    let carryOver = anchorMode === "on" ? null : request.warrantyCarryOver ?? null;
    let forcedDate: Date | null = null;
    if (anchorMode === "on") {
        if (serial.length >= 3) {
            const known = await resolveEffectiveDate(firmId, serial);
            forcedDate = known.date;
            if (known.anchor?.kind === "replacement" && known.date) carryOver = await carryOverFromAnchor(firmId, serial);
        }
    } else {
        if (!carryOver && serial.length >= 3) {
            try {
                carryOver = await resolveWarrantyCarryOver(firmId, serial, request.customerDetails?.phone ?? "");
            } catch (error) {
                console.error("Could not look up the warranty carry-over:", error);
            }
        }
        forcedDate = carryOver ? parseSaleDate(carryOver.originalPurchaseDate) : null;
    }

    const exclusions = (Array.isArray(data.exclusions) ? data.exclusions : []) as WarrantyExclusion[];
    const forced = !!forcedDate;
    const noInvoice = forced ? false : data.noInvoice === true;
    // Mode on has no "purchase date unknown" answer for a real serial: its date is on record or the engineer gives it.
    if (anchorMode === "on" && !forced && noInvoice && serial.length >= 3 && (await isAnchorable(firmId, serial))) {
        throw new OnSiteFlowError("This unit's purchase date is required. Enter the sale date from the invoice.", 400, "PURCHASE_DATE_REQUIRED");
    }
    let saleDate = forced ? forcedDate : parseSaleDate(data.saleDate);
    if (anchorMode === "on" && !forced && data.saleDate && serial.length >= 3 && (await isAnchorable(firmId, serial))) {
        try {
            saleDate = parseTypedDate(data.saleDate, true); // the date that will date the serial: a real day, not in the future (IST)
        } catch (error: any) {
            throw new OnSiteFlowError(error.message, 400, "PURCHASE_DATE_INVALID");
        }
    }
    if (!forced && data.saleDate && !saleDate) throw new OnSiteFlowError("The sale date isn't a valid date.");
    const monthsRaw = data.warrantyMonths;
    const warrantyMonths = monthsRaw === null || monthsRaw === undefined || monthsRaw === "" ? null : Number(monthsRaw);

    let result;
    try {
        result = assessWarranty({ saleDate, warrantyMonths, exclusions, noInvoice });
    } catch (e: any) {
        throw new OnSiteFlowError(e.message);
    }

    if (!forced && !noInvoice && !data.invoiceUrl) {
        throw new OnSiteFlowError("Upload a photo of the invoice, or mark that there is no invoice.");
    }
    const invoiceUrl = data.invoiceUrl ? urlList([data.invoiceUrl], "invoice photos", 1)[0] : null;
    const evidencePhotos = urlList(data.evidencePhotos, "evidence photos", MAX_PHOTOS);
    if (exclusions.length > 0 && evidencePhotos.length === 0) {
        throw new OnSiteFlowError("Add a photo showing the damage that makes this product out of warranty.");
    }

    const now = new Date();
    const warranty: OnSiteWarranty = {
        decision: result.decision,
        reasons: result.reasons,
        saleDate,
        warrantyMonths,
        expiresOn: result.expiresOn,
        exclusions: [...new Set(exclusions)],
        noInvoice,
        invoiceUrl,
        evidencePhotos,
        notes: text(data.notes, 1000) || undefined,
        assessedByUserId: new ObjectId(actor.id),
        assessedAt: now,
        override: null,
    };

    const { db } = await connectToDatabase();
    const res = await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: request._id, status: { $in: WORKING_STATUSES as any }, "warranty.override": null },
        {
            $set: { warranty, updatedAt: now, ...(carryOver ? { warrantyCarryOver: carryOver } : {}) },
            $push: {
                logs: {
                    status: request.status,
                    updatedAt: now,
                    updatedByUserId: new ObjectId(actor.id),
                    notes: `Warranty checked: ${result.decision === "in_warranty" ? "in warranty" : "out of warranty"}${forced ? ` (counted from the ${carryOver ? "original" : "first recorded"} purchase on ${dayString(forcedDate)})` : ""}.`,
                    metadata: { warranty: true, reasons: result.reasons, ...(carryOver ? { carryOverReference: carryOver.reference } : {}) },
                },
            },
        }
    );
    if (res.matchedCount === 0) throw new OnSiteFlowError("This job changed while you were checking. Please try again.");

    // The engineer's invoice date is the first date on record for a serial nobody dated yet: it dates the root (a later visit then
    // finds it). Never blocks the check.
    if (!forced && anchorMode !== "off" && saleDate && !noInvoice && serial.length >= 3) {
        try {
            await resolveForRegistration({
                firmId,
                serial,
                typedDate: saleDate,
                job: { kind: "on_site", id: request._id.toString(), code: request.ticketId },
                ctx: { mode: anchorMode, userId: actor.id, owner: { phoneDigits: request.customerDetails?.phone, name: String(request.customerDetails?.name ?? "") }, productName: request.productDetails?.name },
            });
        } catch (error) {
            console.error("Could not record the sale date in the serial anchors:", error);
        }
    }
    return { decision: result.decision, reasons: result.reasons, expiresOn: result.expiresOn, purchaseDate: dayString(saleDate), anchored: forced };
}

/** The office disagrees with the engineer's warranty decision (with a reason). Any priced part is recalculated. */
export async function overrideOnSiteWarranty(requestId: string, actor: Actor, data: { decision?: unknown; reason?: unknown }) {
    requireRole(actor, FIRM_STAFF_ROLES, "Only the firm can change the warranty decision.");
    const request = await load(requestId, actor);
    if (request.status === "closed" || request.status === "cancelled") throw new OnSiteFlowError("This job is already finished.");
    if (!request.warranty) throw new OnSiteFlowError("The engineer hasn't checked the warranty yet.");

    const decision = data.decision as WarrantyDecision;
    if (decision !== "in_warranty" && decision !== "out_of_warranty") throw new OnSiteFlowError("Choose in warranty or out of warranty.");
    const reason = text(data.reason, 500);
    if (reason.length < 3) throw new OnSiteFlowError("Give a reason for changing the warranty decision.");
    if (effectiveWarrantyDecision(request.warranty) === decision) throw new OnSiteFlowError("That is already the decision for this job.");

    const now = new Date();
    const { db } = await connectToDatabase();
    await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: request._id },
        {
            $set: { "warranty.override": { decision, reason, byUserId: new ObjectId(actor.id), at: now }, updatedAt: now },
            $push: {
                logs: {
                    status: request.status,
                    updatedAt: now,
                    updatedByUserId: new ObjectId(actor.id),
                    notes: `Warranty ${decision === "in_warranty" ? "approved" : "declined"} by the office: ${reason}`,
                    metadata: { warrantyOverride: true, decision },
                },
            },
        }
    );

    // A part already priced follows the new decision, unless the office typed the amount themselves.
    for (const part of request.partRequests ?? []) {
        if ((part.status === "quoted" || part.status === "sent") && part.quote && !part.quote.manualAmount) {
            await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
                { _id: request._id, "partRequests._id": part._id },
                {
                    $set: {
                        "partRequests.$.quote.collectFromCustomer": amountToCollect(decision, part.quote.partsCost, part.quote.serviceCharge),
                        "partRequests.$.quote.warrantyDecision": decision,
                    },
                }
            );
        }
    }

    await notifyWarrantyOverridden(request, actor.id, decision === "in_warranty", reason);
    return { decision };
}

/* ------------------------------------------------------------------ */
/* Part requests                                                       */
/* ------------------------------------------------------------------ */

export type PartRequestInput = { items?: unknown; notes?: unknown; photos?: unknown };

function cleanItems(value: unknown): PartRequestItem[] {
    if (!Array.isArray(value) || value.length === 0) throw new OnSiteFlowError("List the part(s) you need.");
    if (value.length > MAX_ITEMS) throw new OnSiteFlowError(`At most ${MAX_ITEMS} parts per request.`);
    return value.map((raw: any) => {
        const name = text(raw?.name, 120);
        const quantity = Number(raw?.quantity ?? 1);
        if (name.length < 2) throw new OnSiteFlowError("Each part needs a name.");
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > 99) throw new OnSiteFlowError("Part quantity must be a whole number from 1 to 99.");
        const notes = text(raw?.notes, 200);
        return { name, quantity, ...(notes ? { notes } : {}) };
    });
}

/** The engineer needs a part. The ticket goes to "awaiting_part" until it arrives. */
export async function createPartRequest(requestId: string, actor: Actor, data: PartRequestInput) {
    requireRole(actor, ["engineer"], "Only the assigned engineer can request a part.");
    const request = await load(requestId, actor);
    if (request.status === "awaiting_part") throw new OnSiteFlowError("You already have a part request open for this job.");
    if (request.status !== "work_in_progress" && request.status !== "on_hold") throw new OnSiteFlowError("Start work before requesting a part.");
    if (!request.warranty) throw new OnSiteFlowError("Check the warranty first, so the office can price the part.");

    const items = cleanItems(data.items);
    const photos = urlList(data.photos, "photos", 5);
    const notes = text(data.notes, 1000);
    const now = new Date();
    const part: PartRequest = {
        _id: new ObjectId(),
        status: "requested",
        items,
        ...(notes ? { notes } : {}),
        photos,
        requestedByUserId: new ObjectId(actor.id),
        requestedAt: now,
        quote: null,
    };
    const summary = items.map((i) => `${i.name}${i.quantity > 1 ? ` ×${i.quantity}` : ""}`).join(", ");

    const { db } = await connectToDatabase();
    const res = await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        {
            _id: request._id,
            status: { $in: ["work_in_progress", "on_hold"] },
            warranty: { $ne: null },
            partRequests: { $not: { $elemMatch: { status: { $in: ACTIVE_PART_STATUSES } } } },
        },
        {
            $set: { status: "awaiting_part", updatedAt: now },
            $push: {
                partRequests: part,
                logs: { status: "awaiting_part", updatedAt: now, updatedByUserId: new ObjectId(actor.id), notes: `Part requested: ${summary}`, metadata: { partRequestId: part._id } },
            },
        }
    );
    if (res.matchedCount === 0) throw new OnSiteFlowError("You already have a part request open for this job.");

    await notifyPartRequested(request, actor.id, summary);
    return { id: part._id.toString() };
}

export type QuoteInput = { partsCost?: unknown; serviceCharge?: unknown; collectFromCustomer?: unknown; notes?: unknown };

/** The office prices the part and says how much the engineer collects from the customer. */
export async function quotePartRequest(requestId: string, partId: string, actor: Actor, data: QuoteInput) {
    requireRole(actor, FIRM_ROLES, "Only the office can price a part.");
    const request = await load(requestId, actor);
    const part = findPart(request, partId);
    if (part.status !== "requested" && part.status !== "quoted") throw new OnSiteFlowError("This part request can't be priced any more.");
    if (!request.warranty) throw new OnSiteFlowError("The engineer hasn't checked the warranty yet.");

    let partsCost: number, serviceCharge: number, manual: number | null = null;
    try {
        partsCost = parseMoney(data.partsCost, "Part cost");
        serviceCharge = parseMoney(data.serviceCharge ?? 0, "Service charge");
        if (data.collectFromCustomer !== undefined && data.collectFromCustomer !== null && data.collectFromCustomer !== "") {
            manual = parseMoney(data.collectFromCustomer, "Amount to collect");
        }
    } catch (e: any) {
        throw new OnSiteFlowError(e.message);
    }

    const decision = effectiveWarrantyDecision(request.warranty)!;
    const collect = manual ?? amountToCollect(decision, partsCost, serviceCharge);
    const now = new Date();
    const notes = text(data.notes, 500);
    const quote = {
        partsCost,
        serviceCharge,
        collectFromCustomer: collect,
        manualAmount: manual !== null,
        warrantyDecision: decision,
        ...(notes ? { notes } : {}),
        quotedByUserId: new ObjectId(actor.id),
        quotedAt: now,
    };

    const { db } = await connectToDatabase();
    const res = await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: request._id, status: "awaiting_part", partRequests: { $elemMatch: { _id: part._id, status: { $in: ["requested", "quoted"] } } } },
        {
            $set: { "partRequests.$.status": "quoted", "partRequests.$.quote": quote, updatedAt: now },
            $push: { logs: { status: "awaiting_part", updatedAt: now, updatedByUserId: new ObjectId(actor.id), notes: `Part priced. Collect ₹${collect} from the customer.`, metadata: { partRequestId: part._id, collect } } },
        }
    );
    if (res.matchedCount === 0) throw new OnSiteFlowError("This part request changed. Please refresh and try again.");

    await notifyPartQuoted(request, actor.id, collect);
    return { collectFromCustomer: collect, warrantyDecision: decision };
}

/** The office has sent the part to the engineer. */
export async function dispatchPartRequest(
    requestId: string,
    partId: string,
    actor: Actor,
    data: { expectedAt?: unknown; notes?: unknown; issueFromStock?: unknown }
) {
    requireRole(actor, FIRM_ROLES, "Only the office can mark a part as sent.");
    const request = await load(requestId, actor);
    const part = findPart(request, partId);
    if (part.status !== "quoted") throw new OnSiteFlowError(part.status === "requested" ? "Price the part before sending it." : "This part request can't be marked sent.");

    let expectedAt: Date | null = null;
    if (data.expectedAt) {
        expectedAt = new Date(String(data.expectedAt));
        if (Number.isNaN(expectedAt.getTime())) throw new OnSiteFlowError("The expected date isn't a valid date.");
    }
    const now = new Date();
    const notes = text(data.notes, 500);
    const { db } = await connectToDatabase();

    // A service center can hand the part over from its own shelf. The stock is taken first (all or nothing)
    // and put back if the request turns out to have changed in the meantime.
    const wanted = Array.isArray(data.issueFromStock) ? data.issueFromStock : [];
    let issued: PartIssuedFromStock | null = null;
    if (wanted.length > 0) {
        await requireModuleForAction(request.firmId, "branches", "parts-from-branch-stock");
        if (!request.branchId) throw new OnSiteFlowError("Only a ticket that belongs to a service center can use that center's stock.");
        issued = await issuePartsFromBranchStock(db, {
            firmId: request.firmId,
            branchId: request.branchId,
            items: wanted as { partId: unknown; quantity: unknown }[],
            request,
            by: { id: actor.id, name: actor.name },
        });
    }

    const issuedSummary = issued ? issued.items.map((i) => `${i.name}${i.quantity > 1 ? ` ×${i.quantity}` : ""}`).join(", ") : "";
    const res = await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: request._id, status: "awaiting_part", partRequests: { $elemMatch: { _id: part._id, status: "quoted" } } },
        {
            $set: {
                "partRequests.$.status": "sent",
                "partRequests.$.sentAt": now,
                "partRequests.$.sentByUserId": new ObjectId(actor.id),
                "partRequests.$.expectedAt": expectedAt,
                ...(notes ? { "partRequests.$.sentNotes": notes } : {}),
                ...(issued ? { "partRequests.$.issuedFromStock": issued } : {}),
                updatedAt: now,
            },
            $push: {
                logs: {
                    status: "awaiting_part",
                    updatedAt: now,
                    updatedByUserId: new ObjectId(actor.id),
                    notes: issued ? `Part issued from the center's stock (${issuedSummary}) and sent to the engineer.` : "Part sent to the engineer.",
                    metadata: { partRequestId: part._id, ...(issued ? { issuedFromStock: true } : {}) },
                },
            },
        }
    );
    if (res.matchedCount === 0) {
        if (issued) {
            await restockIssuedParts(db, { firmId: request.firmId, issued, request, by: { id: actor.id, name: actor.name } }).catch((e) =>
                console.error(`Could not put the parts of ${request.ticketId} back after a failed dispatch:`, e)
            );
        }
        throw new OnSiteFlowError("This part request changed. Please refresh and try again.");
    }

    await notifyPartSent(request, actor.id);
    return true;
}

/** The engineer has the part: the request closes and work resumes. */
export async function receivePartRequest(requestId: string, partId: string, actor: Actor) {
    requireRole(actor, ["engineer"], "Only the assigned engineer can mark a part as received.");
    const request = await load(requestId, actor);
    const part = findPart(request, partId);
    if (part.status !== "sent" && part.status !== "quoted") {
        throw new OnSiteFlowError(part.status === "requested" ? "The office hasn't priced this part yet." : "This part request is already finished.");
    }
    const now = new Date();
    const { db } = await connectToDatabase();
    // A part that reached the engineer before the office pressed "sent" still counts.
    const res = await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: request._id, status: "awaiting_part", partRequests: { $elemMatch: { _id: part._id, status: { $in: ["quoted", "sent"] } } } },
        {
            $set: { status: "work_in_progress", "partRequests.$.status": "received", "partRequests.$.receivedAt": now, "partRequests.$.receivedByUserId": new ObjectId(actor.id), updatedAt: now },
            $push: { logs: { status: "work_in_progress", updatedAt: now, updatedByUserId: new ObjectId(actor.id), notes: "Part received. Work resumed.", metadata: { partRequestId: part._id } } },
        }
    );
    if (res.matchedCount === 0) throw new OnSiteFlowError("This part request changed. Please refresh and try again.");

    await notifyPartReceived(request, actor.id);
    return true;
}

/**
 * Calls off a part request. The engineer can withdraw one the office hasn't
 * priced yet; the office can cancel one at any point. Work resumes.
 */
export async function cancelPartRequest(requestId: string, partId: string, actor: Actor, data: { reason?: unknown }) {
    requireRole(actor, ["engineer", ...FIRM_ROLES], "You can't cancel this part request.");
    const request = await load(requestId, actor);
    const part = findPart(request, partId);
    if (!ACTIVE_PART_STATUSES.includes(part.status)) throw new OnSiteFlowError("This part request is already finished.");
    if (actor.role === "engineer" && part.status !== "requested") {
        throw new OnSiteFlowError("The office has already priced this part. Ask them to cancel it.");
    }
    const reason = text(data.reason, 300);
    if (actor.role !== "engineer" && reason.length < 3) throw new OnSiteFlowError("Give a reason so the engineer knows why.");

    const { db } = await connectToDatabase();
    const ok = await cancelPart(db, request, part._id, actor.id, reason || "Withdrawn by the engineer.");
    if (!ok) throw new OnSiteFlowError("This part request changed. Please refresh and try again.");
    // Parts the center had already handed over for this request go back on its shelf.
    await restockCancelledPartRequest(db, request, part, actor.id);

    await notifyPartCancelled(request, actor, reason);
    return true;
}

async function cancelPart(db: Db, request: OnSiteRequest, partId: ObjectId, byUserId: string, reason: string) {
    const now = new Date();
    const res = await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: request._id, partRequests: { $elemMatch: { _id: partId, status: { $in: ACTIVE_PART_STATUSES } } } },
        {
            $set: {
                "partRequests.$.status": "cancelled",
                "partRequests.$.cancelledAt": now,
                "partRequests.$.cancelledByUserId": new ObjectId(byUserId),
                "partRequests.$.cancelReason": reason,
                ...(request.status === "awaiting_part" ? { status: "work_in_progress" as const } : {}),
                updatedAt: now,
            },
            $push: { logs: { status: "work_in_progress", updatedAt: now, updatedByUserId: new ObjectId(byUserId), notes: `Part request cancelled: ${reason}`, metadata: { partRequestId: partId } } },
        }
    );
    return res.matchedCount > 0;
}

/**
 * What the ticket's service center has on its shelf, with a best guess at which stocked part matches each
 * requested one. Empty for a ticket that belongs to the firm itself.
 */
export async function getPartStockOptions(requestId: string, partId: string, actor: Actor) {
    requireRole(actor, FIRM_ROLES, "Only the office can issue parts from stock.");
    const request = await load(requestId, actor);
    const part = findPart(request, partId);
    if (!request.branchId || !(await moduleAllowsSideEffect(request.firmId, "branches", "part-stock-options"))) return { branchId: null, branchName: null, parts: [], suggestions: [] };
    const { db } = await connectToDatabase();
    const branch = await db.collection("onSiteBranches").findOne({ _id: request.branchId }, { projection: { name: 1 } });
    const options = await stockOptionsForRequest(request.branchId, part.items.map((i) => ({ name: i.name, quantity: i.quantity })));
    return { branchId: request.branchId.toString(), branchName: branch?.name ?? null, ...options };
}
