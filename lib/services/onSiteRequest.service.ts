import { canSendFirmWhatsApp } from "@/lib/entitlements/firm-checks";
import { connectToDatabase } from "@/lib/mongodb";
import {
    notifyOnSiteAssigned,
    notifyOnSiteBranchAssigned,
    notifyOnSiteClosed,
    notifyOnSiteCreated,
    notifyOnSiteStatus,
} from "@/lib/services/notification-events";
import { ObjectId, type Db } from "mongodb";
import { generateFieldServiceReport } from "@/lib/pdf-utils";
import { DecodedToken } from "@/lib/models/user.model";
import { DoaRequest, OnSiteFulfilledBy, OnSiteRequest, OnSiteStatus } from "@/lib/models/onSiteRequest.model";
import { storageUrlBases } from "@/lib/storage/config";
import { validateVisitPhotos } from "@/lib/utils/on-site-visit";
import { otpMatches } from "@/lib/security/otp";
import { OnSiteFlowError, OnSiteForbiddenError, OnSiteNotFoundError, OnSiteUpstreamError } from "@/lib/services/on-site-flow-error";
import { cleanAssignment, cleanPurchaseDate, cleanTicketExtras, ISSUE_CATEGORIES, PRIORITIES, SERVICE_TYPES, TIME_SLOTS } from "@/lib/utils/on-site-ticket";
import { localPhoneDigits, phoneMatchFilter } from "@/lib/utils/phone";
import { cleanDamagedItems, computeOnSiteBilling, validatePayment, type PaymentInput } from "@/lib/utils/on-site-billing";
import { cancelActiveDoa } from "@/lib/services/onSiteDoaCleanup";
import { carryOverFromAnchor, resolveWarrantyCarryOver } from "@/lib/services/serialHistory.service";
import {
    anchorJobFields,
    assertRegistrationPossible,
    getAnchor,
    getAnchorMode,
    isAnchorable,
    parseTypedDate,
    linkReplacement,
    releaseAnchorIfOrphan,
    resolveForEdit,
    resolveForRegistration,
    type AnchorCtx,
    type JobRef,
} from "@/lib/services/serialAnchor.service";
import { HttpError } from "@/lib/security/validation";
import { dayString, sameDay, serialKeyOf } from "@/lib/utils/serial-key";
import { stockFaultyUnitFromOnSite } from "@/lib/services/replacementStock.service";
import { collectFaultyParts, restockIssuedParts, stockFaultyUnitAtBranch } from "@/lib/services/branchStock.service";
import { engineerScope, resolveTicketBranch } from "@/lib/services/onSiteBranch.service";
import { branchTicketScope, isFirmStaff, isOnSiteOffice } from "@/lib/utils/on-site-roles";
import { activeDoa, approvedDoa } from "@/lib/utils/on-site-doa";
import {
    notifyOnSiteCreation,
    notifyEngineerAssigned,
    notifyEngineerAssignmentDetails,
    notifyOnSiteOtp,
    notifyOnSiteClosure,
} from "@/lib/whatsapp-utils";
import { isFirmAdminRole } from "@/lib/auth/roles";

const OTP_EXPIRY_MINUTES = 15;
const OTP_RESEND_COOLDOWN_SECONDS = 60;
const OTP_MAX_RESENDS = 3;
const OTP_MAX_ATTEMPTS = 5;

type OnSiteActor = Pick<DecodedToken, "id" | "role" | "firmId" | "name" | "branchId">;
export type OnSiteNotificationEvent = "created" | "assigned" | "closed";

export type NotificationResult = {
    notificationSent: boolean;
    notificationReason?: string;
};

type CloseRequestData = {
    otp?: string;
    faultyParts?: string;
    replacedParts?: string;
    /** Only used when no part was needed. On a parts job the office's approved amounts are used. */
    serviceCharge?: unknown;
    /** What the engineer found damaged. */
    damagedItems?: unknown;
    /** How the customer paid (required from engineers whenever something is due). */
    payment?: PaymentInput | null;
    resolutionSummary?: string;
    followUpRequired?: boolean;
    followUpNotes?: string;
};

function splitToList(value?: string): string[] {
    if (!value) return [];
    return value
        .split(/\r?\n|,/)
        .map((item) => item.trim())
        .filter(Boolean);
}

function generateOtp(): string {
    return Math.floor(100000 + Math.random() * 900000).toString();
}

async function getFirmWhatsAppState(firmId: ObjectId | string): Promise<{ enabled: boolean; reason?: string; firmName?: string }> {
    const { db } = await connectToDatabase();
    const firm = await db.collection("firms").findOne(
        { _id: typeof firmId === "string" ? new ObjectId(firmId) : firmId },
        { projection: { enableWhatsApp: 1, name: 1 } }
    );
    if (!firm) {
        return { enabled: false, reason: "Firm details not found." };
    }
    if (!(await canSendFirmWhatsApp(firm._id, "on-site", firm.enableWhatsApp))) {
        return { enabled: false, reason: "WhatsApp messages are disabled for this firm.", firmName: firm.name };
    }
    return { enabled: true, firmName: firm.name };
}

function normalizePhoneDigits(phone?: string | null): string {
    return String(phone || "").replace(/\D/g, "");
}

function assertValidPhone(phone?: string | null, label = "Phone number") {
    const digits = normalizePhoneDigits(phone);
    const local = digits.startsWith("91") && digits.length === 12 ? digits.slice(2) : digits.startsWith("0") ? digits.slice(1) : digits;
    if (local.length !== 10) {
        throw new OnSiteFlowError(`Please enter a valid 10-digit ${label.toLowerCase()}.`);
    }
    return phone!.trim();
}

async function getNextTicketId(firmId: string): Promise<string> {
    const { db } = await connectToDatabase();
    const year = new Date().getFullYear();
    const counterId = `on-site:${firmId}:${year}`;
    const counters = db.collection<{ _id: string; sequenceValue: number }>("counters");
    const counter = await counters.findOneAndUpdate(
        { _id: counterId },
        {
            $inc: { sequenceValue: 1 },
            $setOnInsert: { createdAt: new Date() },
            $set: { updatedAt: new Date() },
        },
        { upsert: true, returnDocument: "after" }
    );

    const sequenceValue = counter?.sequenceValue ?? 1;
    return `OS-${year}-${String(sequenceValue).padStart(4, "0")}`;
}

function assertAllowedStatusTransition(currentStatus: OnSiteStatus, newStatus: OnSiteStatus) {
    // Starting work is no longer a plain status change: the engineer checks in
    // with photos (see checkInOnSiteRequest). "Start travel" is gone; tickets
    // already marked en route can still be checked in or put on hold.
    if (newStatus === "work_in_progress" && (currentStatus === "assigned" || currentStatus === "engineer_en_route")) {
        throw new OnSiteFlowError("Check in with the serial number, product and issue photos to start work.");
    }

    const allowedTransitions: Partial<Record<OnSiteStatus, OnSiteStatus[]>> = {
        open: ["assigned"],
        assigned: [],
        engineer_en_route: ["on_hold"],
        work_in_progress: ["on_hold"],
        on_hold: ["work_in_progress"],
        awaiting_part: [],
    };
    if (currentStatus === "awaiting_part") {
        throw new OnSiteFlowError("This job is waiting for a part. Mark the part as received to continue.");
    }
    if (currentStatus === "doa") {
        throw new OnSiteFlowError("A DOA request is open for this job. Wait for the office's decision, then hand over the new unit and close the job.");
    }
    if (newStatus === "doa") {
        throw new OnSiteFlowError("Use \"Request DOA\" to ask for a replacement unit.");
    }

    const nextStatuses = allowedTransitions[currentStatus] || [];
    if (!nextStatuses.includes(newStatus)) {
        throw new OnSiteFlowError(`Invalid status transition from ${currentStatus} to ${newStatus}.`);
    }
}

const OPERATOR_EDITABLE_ON_SITE_STATUSES: OnSiteStatus[] = [
    "open",
    "assigned",
    "engineer_en_route",
    "work_in_progress",
    "on_hold",
    "closed",
    "cancelled",
];

export async function getAuthorizedOnSiteRequest(
    requestId: string,
    actor: OnSiteActor
): Promise<OnSiteRequest> {
    if (!actor.firmId) {
        throw new OnSiteForbiddenError("Firm information is missing.");
    }

    const { db } = await connectToDatabase();
    const request = await db.collection<OnSiteRequest>("onSiteRequests").findOne({
        _id: new ObjectId(requestId),
        firmId: new ObjectId(actor.firmId),
        // A service center's manager only reaches their own center's tickets.
        ...branchTicketScope(actor),
    });

    if (!request) {
        throw new OnSiteNotFoundError("Request not found or access denied.");
    }

    if (actor.role === "engineer") {
        if (!request.assignedEngineerId || request.assignedEngineerId.toString() !== actor.id) {
            throw new OnSiteForbiddenError("This request is not assigned to you.");
        }
    }

    return request;
}

export async function getOnSiteRequestsForActor(actor: OnSiteActor) {
    if (!actor.firmId) {
        throw new OnSiteForbiddenError("Firm information is missing.");
    }

    const { db } = await connectToDatabase();
    const matchStage: any = { firmId: new ObjectId(actor.firmId), ...branchTicketScope(actor) };

    if (actor.role === "engineer") {
        matchStage.assignedEngineerId = new ObjectId(actor.id);
    }

    const requests = await db.collection<OnSiteRequest>("onSiteRequests").aggregate([
        { $match: matchStage },
        {
            $lookup: {
                from: "users",
                localField: "assignedEngineerId",
                foreignField: "_id",
                as: "assignedEngineer",
            },
        },
        {
            $unwind: {
                path: "$assignedEngineer",
                preserveNullAndEmptyArrays: true,
            },
        },
        {
            $lookup: {
                from: "onSiteBranches",
                localField: "branchId",
                foreignField: "_id",
                as: "branch",
                pipeline: [{ $project: { name: 1, code: 1 } }],
            },
        },
        { $unwind: { path: "$branch", preserveNullAndEmptyArrays: true } },
        {
            $addFields: {
                // Closed tickets keep the center's name as it was when the job was done.
                branchName: { $ifNull: ["$branch.name", "$fulfilledBy.branchName"] },
                assignedEngineerName: { $ifNull: ["$assignedEngineer.name", { $ifNull: ["$assignmentDetails.engineerName", "Unassigned"] }] },
                assignedEngineerPhone: { $ifNull: ["$assignedEngineer.phone", "$assignmentDetails.engineerPhone"] },
                assignedEngineerArea: { $ifNull: ["$assignedEngineer.area", "$assignmentDetails.engineerArea"] },
                assignedEngineerPincode: { $ifNull: ["$assignedEngineer.pincode", "$assignmentDetails.engineerPincode"] },
            },
        },
        {
            $project: {
                assignedEngineer: 0,
                branch: 0,
                // The customer's closure OTP must never reach the engineer or office staff who are asked to collect it.
                // The UI only needs to know that one was sent and when it expires.
                "pendingOtp.code": 0,
                "pendingOtp.generatedByUserId": 0,
            },
        },
        { $sort: { createdAt: -1 } },
    ]).toArray();

    // Prefill for the engineer's warranty check: the warranty months of the firm's
    // catalogue product with the same name (and model, when both have one).
    const products = await db
        .collection("products")
        .find({ firmId: new ObjectId(actor.firmId) }, { projection: { name: 1, modelNo: 1, warranty: 1 } })
        .toArray();
    const norm = (v: unknown) => String(v ?? "").trim().toLowerCase();
    const byNameAndModel = new Map<string, number>();
    const byName = new Map<string, number>();
    for (const p of products) {
        if (typeof p.warranty !== "number" || !p.name) continue;
        byNameAndModel.set(`${norm(p.name)}|${norm(p.modelNo)}`, p.warranty);
        if (!byName.has(norm(p.name))) byName.set(norm(p.name), p.warranty);
    }

    return requests.map((r: any) => ({
        ...r,
        suggestedWarrantyMonths:
            byNameAndModel.get(`${norm(r.productDetails?.name)}|${norm(r.productDetails?.model)}`) ?? byName.get(norm(r.productDetails?.name)) ?? null,
    }));
}

/** The warranty carry-over for [serial], or null. A failed lookup never blocks logging the call. */
async function findCarryOver(firmId: string, serial: unknown, customerPhone: string) {
    const trimmed = String(serial ?? "").trim();
    if (trimmed.length < 3) return null;
    try {
        return await resolveWarrantyCarryOver(firmId, trimmed, customerPhone);
    } catch (error) {
        console.error("Could not look up the warranty carry-over:", error);
        return null;
    }
}

/** A purchase-date problem raised by the anchor service, as the on-site flows report it (400 with a code). */
function asFlowError(error: unknown): never {
    if (error instanceof HttpError) {
        const code = typeof error.extra.code === "string" ? error.extra.code : undefined;
        throw new OnSiteFlowError(error.message, error.status, code);
    }
    throw error;
}

type TicketDate = {
    purchaseDate: Date | null;
    carryOver: Awaited<ReturnType<typeof findCarryOver>>;
    /** Extra billingDetails fields (source, anchor key, ...); empty when anchoring is off. */
    fields: Record<string, unknown>;
    /** The anchor decided the date (mode on, real serial): the billing date is always written. */
    anchored: boolean;
};

type TicketDateArgs = { actor: OnSiteActor; body: any; customerPhone: string; job: JobRef; previous?: OnSiteRequest };

/** What is decided before anything is saved (and before a ticket number is taken): the checks that can refuse the request. */
type PreparedDate = {
    mode: "off" | "shadow" | "on";
    /** Modes off and shadow: today's rules (carry-over for the same customer, else the typed date). */
    legacy: { carryOver: Awaited<ReturnType<typeof findCarryOver>>; purchaseDate: Date | null } | null;
    /** Mode on: the typed date, strictly parsed (null for a placeholder serial, which keeps today's rules in `placeholderDate`). */
    typed: Date | null;
    placeholderDate: Date | null;
    anchorable: boolean;
};

function anchorCtxFor({ actor, body, customerPhone }: TicketDateArgs, mode: "shadow" | "on"): AnchorCtx {
    return {
        mode,
        userId: actor.id,
        owner: { phoneDigits: localPhoneDigits(customerPhone), name: String(body.customerDetails?.name ?? "") },
        productName: String(body.productDetails?.name ?? ""),
    };
}

/**
 * Step 1 of the purchase date: validates it without writing anything. Mode off: today's rules. Shadow: the same. On: a real serial
 * needs a valid date unless it is already anchored (400 with a code), judged on the IST day, and a placeholder serial keeps
 * today's rules.
 */
async function prepareTicketPurchaseDate(args: TicketDateArgs): Promise<PreparedDate> {
    const { actor, body, customerPhone, previous } = args;
    const firmId = actor.firmId!;
    const serial = String(body.productDetails?.serialNumber ?? "");
    const mode = await getAnchorMode(firmId);
    const rawDate = body.billingDetails?.billingDate;
    const legacy = async () => {
        const carryOver = await findCarryOver(firmId, serial, customerPhone);
        return { carryOver, purchaseDate: carryOver ? carryOver.originalPurchaseDate : cleanPurchaseDate(rawDate) };
    };
    if (mode !== "on") return { mode, legacy: await legacy(), typed: null, placeholderDate: null, anchorable: false };

    const anchorable = await isAnchorable(firmId, serial);
    if (!anchorable) return { mode, legacy: null, typed: null, placeholderDate: cleanPurchaseDate(rawDate), anchorable };
    try {
        const typed = parseTypedDate(rawDate, true);
        if (!previous) await assertRegistrationPossible(firmId, serial, rawDate, anchorCtxFor(args, "on"));
        return { mode, legacy: null, typed, placeholderDate: null, anchorable };
    } catch (error) {
        return asFlowError(error);
    }
}

/**
 * Step 2: the anchor is written and the date the ticket stores is decided. Shadow: the anchor is written and differences are
 * recorded, an anchor error never fails the ticket. On: the anchored date; an inherited date also fills `warrantyCarryOver`
 * for older clients and the PDF.
 */
async function resolveTicketPurchaseDate(prepared: PreparedDate, args: TicketDateArgs): Promise<TicketDate> {
    const { actor, body, job, previous } = args;
    const firmId = actor.firmId!;
    const serial = String(body.productDetails?.serialNumber ?? "");
    if (prepared.mode === "off") return { ...prepared.legacy!, fields: {}, anchored: false };

    if (prepared.mode === "shadow") {
        const old = prepared.legacy!;
        try {
            const result = await resolveForRegistration({ firmId, serial, typedDate: old.purchaseDate ?? null, job, ctx: anchorCtxFor(args, "shadow") });
            if (result.anchorDate && old.purchaseDate && !sameDay(result.anchorDate, old.purchaseDate)) {
                console.warn(`[serial-anchor] shadow mismatch firm=${firmId} serial=${serialKeyOf(serial)} anchor=${dayString(result.anchorDate)} used=${dayString(old.purchaseDate)} ticket=${job.code}`);
            }
            return { ...old, fields: anchorJobFields(result), anchored: false };
        } catch (error) {
            console.error("Serial anchor shadow check failed:", error);
            return { ...old, fields: {}, anchored: false };
        }
    }

    // mode on
    if (!prepared.anchorable) return { purchaseDate: prepared.placeholderDate, carryOver: null, fields: {}, anchored: false };
    const typed = prepared.typed;
    const ctx = anchorCtxFor(args, "on");
    try {
        const sameSerial = !!previous && serialKeyOf(previous.productDetails?.serialNumber) === serialKeyOf(serial);
        const result = previous && sameSerial
            ? await resolveForEdit({
                  firmId,
                  serial,
                  typedDate: typed ?? previous.billingDetails?.billingDate ?? null,
                  storedDate: previous.billingDetails?.billingDate ?? null,
                  job,
                  existedBefore: true,
                  closed: false,
                  ctx,
              })
            : await resolveForRegistration({ firmId, serial, typedDate: typed, job, ctx });
        if (result.status === "placeholder" || (result.status === "existing" && !result.anchorKey)) {
            return { purchaseDate: result.status === "placeholder" ? typed : result.jobDate ?? typed, carryOver: null, fields: {}, anchored: false };
        }
        const carryOver = result.kind === "replacement" ? await carryOverFromAnchor(firmId, serial) : null;
        return { purchaseDate: result.jobDate, carryOver, fields: anchorJobFields(result), anchored: true };
    } catch (error) {
        return asFlowError(error);
    }
}

/** The replacement unit handed over on a DOA inherits the purchase date of the faulty one (mode shadow/on). Never fails the closing. */
async function linkDoaReplacement(request: OnSiteRequest, doa: DoaRequest, replacementSerial: string, deliveredAt: Date, userId: string) {
    try {
        const firmId = request.firmId.toString();
        const mode = await getAnchorMode(firmId);
        if (mode === "off") return;
        const result = await linkReplacement({
            firmId,
            oldSerial: doa.faultySerialNumber,
            newSerial: replacementSerial,
            ref: { kind: "onsite_doa", ref: `doa:${doa._id}`, id: request._id.toString(), code: request.ticketId, stockItemId: doa.replacement?.stockItemId ?? null },
            eventAt: deliveredAt,
            oldItem: {
                purchaseDate: request.warranty?.saleDate ?? request.billingDetails?.billingDate ?? null,
                job: { kind: "on_site", id: request._id.toString(), code: request.ticketId },
                productName: doa.productName || request.productDetails?.name,
            },
            ctx: { mode, userId, owner: { phoneDigits: localPhoneDigits(request.customerDetails?.phone), name: String(request.customerDetails?.name ?? "") } },
        });
        if (!result.linked && result.reason === "cycle") {
            console.warn(`[serial-anchor] DOA ${request.ticketId}: ${doa.faultySerialNumber} -> ${replacementSerial} was not linked: it would loop`);
        }
    } catch (error) {
        console.error(`Could not record the DOA replacement of ${request.ticketId} in the serial anchors:`, error);
    }
}

/**
 * Which center a ticket ends up with once an engineer is picked. A ticket that belongs to a center only takes
 * that center's engineers; a firm-level ticket given to a center's engineer goes to that center.
 */
async function branchForEngineer(db: Db, ticketBranchId: ObjectId | null, engineerBranchId: ObjectId | null): Promise<ObjectId | null> {
    if (ticketBranchId) {
        if (!engineerBranchId || !ticketBranchId.equals(engineerBranchId)) {
            throw new OnSiteFlowError(
                engineerBranchId
                    ? "That engineer belongs to a different service center than this ticket."
                    : "This ticket belongs to a service center. Choose one of its engineers, or move the ticket back to the firm first."
            );
        }
        return ticketBranchId;
    }
    if (engineerBranchId) {
        const branch = await db.collection("onSiteBranches").findOne({ _id: engineerBranchId }, { projection: { status: 1, name: 1 } });
        if (!branch || branch.status !== "active") throw new OnSiteFlowError("That engineer's service center is inactive.");
        return engineerBranchId;
    }
    return null;
}

export async function createOnSiteRequest(actor: OnSiteActor, body: any) {
    if (!actor.firmId) {
        throw new OnSiteForbiddenError("Firm information is missing.");
    }

    if (!body.customerDetails?.name || !body.customerDetails?.phone || !body.customerDetails?.address) {
        throw new OnSiteFlowError("Customer name, phone, and address are required.");
    }

    if (!body.productDetails?.name || !body.productDetails?.problemDescription) {
        throw new OnSiteFlowError("Product name and reported issue are required.");
    }

    const customerPhone = assertValidPhone(body.customerDetails.phone, "customer phone");
    if (body.customerDetails.alternatePhone) {
        assertValidPhone(body.customerDetails.alternatePhone, "alternate phone");
    }

    // Everything that can be wrong with the new fields is found before anything is saved.
    const extras = cleanTicketExtras(body, storageUrlBases());
    const dateArgs = { actor, body, customerPhone };
    const preparedDate = await prepareTicketPurchaseDate({ ...dateArgs, job: { kind: "on_site", id: "", code: "" } });
    const assignment = cleanAssignment(body.assignment);
    if (assignment && actor.role === "engineer") {
        throw new OnSiteFlowError("Only the office can assign an engineer.");
    }
    const notifyCustomer = body.notifyCustomer !== false;

    const { db } = await connectToDatabase();
    const firmObjectId = new ObjectId(actor.firmId);
    // Which on-site service center (if any) takes the call: a center's own manager / engineer log it for
    // their center, the firm may pick one or leave it with its own team.
    const ticketBranch = await resolveTicketBranch(db, actor, body.branchId);
    let ticketBranchId: ObjectId | null = ticketBranch?._id ?? null;
    if (assignment) {
        const engineer = await db.collection("users").findOne(
            { _id: new ObjectId(assignment.engineerId), ...engineerScope(actor), status: "active" },
            { projection: { _id: 1, branchId: 1 } }
        );
        if (!engineer) throw new OnSiteFlowError("Invalid engineer selected.");
        ticketBranchId = await branchForEngineer(db, ticketBranchId, engineer.branchId ?? null);
    }
    const ticketId = await getNextTicketId(actor.firmId);
    const requestId = new ObjectId();
    const anchorJob: JobRef = { kind: "on_site", id: requestId.toString(), code: ticketId };
    // A replaced unit keeps the purchase date of the one it replaced; a serial seen before keeps its first date.
    const { purchaseDate, carryOver, fields: dateFields } = await resolveTicketPurchaseDate(preparedDate, { ...dateArgs, job: anchorJob });

    const newRequest: Omit<OnSiteRequest, "_id"> = {
        firmId: firmObjectId,
        ticketId,
        customerDetails: {
            name: body.customerDetails.name,
            phone: customerPhone,
            alternatePhone: body.customerDetails.alternatePhone || "",
            address: body.customerDetails.address,
            pincode: body.customerDetails.pincode || "",
        },
        productDetails: {
            name: body.productDetails.name,
            model: body.productDetails.model || "",
            serialNumber: body.productDetails.serialNumber || "",
            problemDescription: body.productDetails.problemDescription,
        },
        billingDetails: {
            billerName: body.billingDetails?.billerName || "",
            billingDate: purchaseDate,
            ...dateFields,
            ...(extras.warrantyMonths !== null ? { warrantyMonths: extras.warrantyMonths } : {}),
            ...(extras.invoiceUrl ? { invoiceUrl: extras.invoiceUrl } : {}),
        },
        serviceType: extras.serviceType,
        priority: extras.priority,
        issueCategory: extras.issueCategory,
        siteDetails: extras.siteDetails,
        branchId: ticketBranchId,
        branchAssignedAt: ticketBranchId ? new Date() : null,
        branchAssignedByUserId: ticketBranchId ? new ObjectId(actor.id) : null,
        assignedEngineerId: null,
        assignmentDetails: null,
        status: "open",
        closureDetails: {},
        pendingOtp: null,
        logs: [{
            status: "open",
            updatedAt: new Date(),
            updatedByUserId: new ObjectId(actor.id),
            notes: ticketBranch ? `Request created for ${ticketBranch.name}.` : "Request created.",
        }],
        createdAt: new Date(),
        updatedAt: new Date(),
        createdByUserId: new ObjectId(actor.id),
        fsrUrl: null,
        ...(carryOver ? { warrantyCarryOver: carryOver } : {}),
    };

    let result;
    try {
        result = await db.collection("onSiteRequests").insertOne({ ...newRequest, _id: requestId });
    } catch (error) {
        await releaseAnchorIfOrphan(actor.firmId, body.productDetails.serialNumber, anchorJob);
        throw error;
    }

    await notifyOnSiteCreated({ ...newRequest, _id: result.insertedId }, actor.id);

    if (body.saveContact === true) {
        await saveCustomerAsContact(db, firmObjectId, body.customerDetails.name, customerPhone, body.customerDetails.address);
    }

    const whatsapp = await getFirmWhatsAppState(firmObjectId);
    let notificationSent = false;
    let notificationReason: string | undefined;

    if (!notifyCustomer) {
        notificationReason = "The customer was not messaged, as chosen.";
    } else if (!whatsapp.enabled) {
        notificationReason = whatsapp.reason;
    } else {
        try {
            notificationSent = await notifyOnSiteCreation(
                customerPhone,
                body.customerDetails.name,
                ticketId,
                whatsapp.firmName || ""
            );
            if (!notificationSent) {
                notificationReason = "WhatsApp API failed to send the creation notification.";
            }
        } catch (error) {
            console.error(`Failed to notify customer for on-site ticket ${ticketId}:`, error);
            notificationReason = "WhatsApp notification failed unexpectedly.";
        }
    }

    let assigned = false;
    let assignmentError: string | undefined;
    if (assignment) {
        try {
            await assignEngineerToOnSiteRequest(
                result.insertedId.toString(),
                actor,
                assignment.engineerId,
                assignment.expectedVisitAt ? assignment.expectedVisitAt.toISOString() : undefined,
                assignment.notes,
                { notifyCustomer }
            );
            assigned = true;
        } catch (error: any) {
            console.error(`Could not assign the engineer while creating ${ticketId}:`, error);
            assignmentError = error?.message || "The engineer could not be assigned.";
        }
    }

    return {
        id: result.insertedId,
        ticketId,
        notificationSent,
        notificationReason,
        assigned,
        assignmentError,
        purchaseDate: purchaseDate ? purchaseDate.toISOString().slice(0, 10) : null,
        purchaseDateSource: (dateFields.purchaseDateSource as string | undefined) ?? null,
    };
}

/** Adds the customer to the firm's Contacts unless that phone number is already there. Never throws. */
async function saveCustomerAsContact(db: Db, firmId: ObjectId, name: string, phone: string, address: string) {
    try {
        const exists = await db.collection("contacts").findOne({ firmId, ...phoneMatchFilter(phone) }, { projection: { _id: 1 } });
        if (exists) return;
        await db.collection("contacts").insertOne({ firmId, name, phone, type: "customer", email: "", address, createdAt: new Date() });
    } catch (error) {
        console.error("Could not save the on-site customer as a contact:", error);
    }
}

/** Open tickets for the same phone number or serial number, so the office can avoid logging a job twice. */
export async function findOpenDuplicates(actor: OnSiteActor, query: { phone?: string; serial?: string; excludeId?: string }) {
    if (!actor.firmId) throw new OnSiteForbiddenError("Firm information is missing.");
    const { db } = await connectToDatabase();

    const phone = String(query.phone ?? "").trim();
    const serial = String(query.serial ?? "").trim();
    const filters: any[] = [];
    if (localPhoneDigits(phone).length === 10) filters.push(phoneMatchFilter(phone, "customerDetails.phone"));
    if (serial.length >= 3) filters.push({ "productDetails.serialNumber": { $regex: `^\\s*${serial.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`, $options: "i" } });
    if (filters.length === 0) return [];

    const match: any = { firmId: new ObjectId(actor.firmId), status: { $nin: ["closed", "cancelled"] }, $or: filters };
    if (query.excludeId && ObjectId.isValid(query.excludeId)) match._id = { $ne: new ObjectId(query.excludeId) };
    const rows = await db.collection<OnSiteRequest>("onSiteRequests").find(match).sort({ createdAt: -1 }).limit(5).toArray();

    return rows.map((r) => {
        const matchedOn: string[] = [];
        if (localPhoneDigits(phone).length === 10 && localPhoneDigits(r.customerDetails?.phone) === localPhoneDigits(phone)) matchedOn.push("phone");
        if (serial.length >= 3 && String(r.productDetails?.serialNumber ?? "").trim().toLowerCase() === serial.toLowerCase()) matchedOn.push("serial");
        return {
            id: r._id.toString(),
            ticketId: r.ticketId,
            status: r.status,
            customerName: r.customerDetails?.name ?? "",
            productName: r.productDetails?.name ?? "",
            serialNumber: r.productDetails?.serialNumber ?? "",
            createdAt: r.createdAt,
            matchedOn,
        };
    });
}

/** The choices the new-ticket form offers, plus whether the customer will actually be messaged. */
export async function getOnSiteCreateOptions(actor: OnSiteActor) {
    if (!actor.firmId) throw new OnSiteForbiddenError("Firm information is missing.");
    const whatsapp = await getFirmWhatsAppState(actor.firmId);
    return {
        whatsappEnabled: whatsapp.enabled,
        whatsappNote: whatsapp.enabled ? "" : whatsapp.reason || "",
        firmName: whatsapp.firmName || "",
        serviceTypes: SERVICE_TYPES,
        priorities: PRIORITIES,
        issueCategories: ISSUE_CATEGORIES,
        timeSlots: TIME_SLOTS.map(({ value, label, startHour }) => ({ value, label, startHour })),
    };
}

export async function updateOnSiteRequestDetails(requestId: string, actor: OnSiteActor, body: any) {
    if (!actor.firmId) {
        throw new OnSiteForbiddenError("Firm information is missing.");
    }

    if (!isOnSiteOffice(actor.role)) {
        throw new OnSiteForbiddenError("You are not allowed to edit on-site request details.");
    }

    const request = await getAuthorizedOnSiteRequest(requestId, actor);

    if (request.status === "closed" || request.status === "cancelled") {
        throw new OnSiteFlowError("Completed requests cannot be edited.");
    }

    if (!body.customerDetails?.name || !body.customerDetails?.phone || !body.customerDetails?.address) {
        throw new OnSiteFlowError("Customer name, phone, and address are required.");
    }

    if (!body.productDetails?.name || !body.productDetails?.problemDescription) {
        throw new OnSiteFlowError("Product name and reported issue are required.");
    }

    const customerPhone = assertValidPhone(body.customerDetails.phone, "customer phone");
    if (body.customerDetails.alternatePhone) {
        assertValidPhone(body.customerDetails.alternatePhone, "alternate phone");
    }

    // The new fields are only touched when the caller sent them, so an older client can't wipe them.
    const extras = cleanTicketExtras(body, storageUrlBases());
    const anchorJob: JobRef = { kind: "on_site", id: request._id.toString(), code: request.ticketId };
    const dateArgs = { actor, body, customerPhone, job: anchorJob, previous: request };
    const { purchaseDate, carryOver, fields: dateFields, anchored } = await resolveTicketPurchaseDate(await prepareTicketPurchaseDate(dateArgs), dateArgs);
    const has = (key: string) => body[key] !== undefined;
    const hasBilling = (key: string) => body.billingDetails?.[key] !== undefined;

    const { db } = await connectToDatabase();
    const now = new Date();

    await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: request._id, firmId: new ObjectId(actor.firmId) },
        {
            $set: {
                ...(has("serviceType") ? { serviceType: extras.serviceType } : {}),
                ...(has("priority") ? { priority: extras.priority } : {}),
                ...(has("issueCategory") ? { issueCategory: extras.issueCategory } : {}),
                ...(has("siteDetails") ? { siteDetails: extras.siteDetails } : {}),
                customerDetails: {
                    name: body.customerDetails.name,
                    phone: customerPhone,
                    alternatePhone: body.customerDetails.alternatePhone || "",
                    address: body.customerDetails.address,
                    pincode: body.customerDetails.pincode || "",
                },
                productDetails: {
                    name: body.productDetails.name,
                    model: body.productDetails.model || "",
                    serialNumber: body.productDetails.serialNumber || "",
                    problemDescription: body.productDetails.problemDescription,
                },
                billingDetails: {
                    ...(request.billingDetails ?? {}),
                    ...(hasBilling("billerName") ? { billerName: body.billingDetails.billerName || "" } : {}),
                    ...(carryOver || anchored || hasBilling("billingDate") ? { billingDate: purchaseDate } : {}),
                    ...(anchored || Object.keys(dateFields).length > 0 ? { typedPurchaseDate: null, anchorCheck: null, ...dateFields } : {}),
                    ...(hasBilling("warrantyMonths") ? { warrantyMonths: extras.warrantyMonths } : {}),
                    ...(hasBilling("invoiceUrl") ? { invoiceUrl: extras.invoiceUrl } : {}),
                },
                warrantyCarryOver: carryOver,
                updatedAt: now,
            },
            $push: {
                logs: {
                    status: request.status,
                    updatedAt: now,
                    updatedByUserId: new ObjectId(actor.id),
                    notes: "On-site request details edited.",
                    metadata: {
                        editedFields: ["customerDetails", "productDetails", "billingDetails", ...["serviceType", "priority", "issueCategory", "siteDetails"].filter(has)],
                    },
                },
            },
        }
    );

    if (serialKeyOf(request.productDetails?.serialNumber) !== serialKeyOf(body.productDetails.serialNumber)) {
        await releaseAnchorIfOrphan(actor.firmId, request.productDetails?.serialNumber, anchorJob);
    }

    return {
        purchaseDate: purchaseDate ? purchaseDate.toISOString().slice(0, 10) : null,
        purchaseDateSource: (dateFields.purchaseDateSource as string | undefined) ?? null,
        locked: anchored,
    };
}

const CLOSED_CORRECTION_FIELDS = ["serialNumber", "purchaseDate", "reason"];

const refuseCorrection = (message: string, code: string, status = 422): never => {
    throw new OnSiteFlowError(message, status, code);
};

/** The only two fields a closed ticket lets a firm admin change, and the reason for it. Anything else is refused, not ignored. */
function cleanClosedCorrection(body: any) {
    if (!body || typeof body !== "object" || Array.isArray(body)) refuseCorrection("Send a JSON object.", "BODY_INVALID");
    const extra = Object.keys(body).filter((k) => !CLOSED_CORRECTION_FIELDS.includes(k));
    if (extra.length > 0) refuseCorrection(`A closed ticket only allows the serial number and the purchase date to be corrected. Not allowed: ${extra.join(", ")}.`, "FIELD_NOT_ALLOWED");
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    if (reason.length < 10 || reason.length > 300) refuseCorrection("Give a reason of 10 to 300 characters.", "REASON_REQUIRED");
    let serial: string | undefined;
    if (body.serialNumber !== undefined) {
        serial = typeof body.serialNumber === "string" ? body.serialNumber.trim().replace(/\s+/g, " ") : "";
        if (!serial || serial.length > 120) refuseCorrection("The serial number must be 1 to 120 characters.", "SERIAL_INVALID");
    }
    if (body.purchaseDate !== undefined && (typeof body.purchaseDate !== "string" || !body.purchaseDate.trim())) {
        refuseCorrection("The purchase date must be a date (YYYY-MM-DD).", "PURCHASE_DATE_INVALID");
    }
    if (serial === undefined && body.purchaseDate === undefined) refuseCorrection("Send the serial number, the purchase date, or both.", "NOTHING_TO_CORRECT");
    return { serial, rawDate: body.purchaseDate as string | undefined, reason };
}

/** The serial and billing date the ticket stores after the correction, decided by the firm's anchor mode. */
async function decideClosedCorrection(request: OnSiteRequest, actor: OnSiteActor, input: { serial: string; rawDate: string | undefined; keyChanged: boolean }) {
    const firmId = actor.firmId!;
    const job: JobRef = { kind: "on_site", id: request._id.toString(), code: request.ticketId };
    const current = request.billingDetails?.billingDate ?? null;
    const mode = await getAnchorMode(firmId);
    const parseLegacy = () => {
        try {
            return input.rawDate === undefined ? current : parseTypedDate(input.rawDate, true);
        } catch (error) {
            return refuseCorrection((error as Error).message, "PURCHASE_DATE_INVALID", 400);
        }
    };
    if (mode === "off") return { billingDate: parseLegacy(), fields: {} as Record<string, unknown>, locked: false };

    const ctx: AnchorCtx = { mode, userId: actor.id, owner: { phoneDigits: localPhoneDigits(request.customerDetails?.phone), name: String(request.customerDetails?.name ?? "") }, productName: String(request.productDetails?.name ?? "") };
    if (mode === "shadow") {
        const billingDate = parseLegacy();
        if (!input.keyChanged) return { billingDate, fields: {}, locked: false };
        try {
            return { billingDate, fields: anchorJobFields(await resolveForRegistration({ firmId, serial: input.serial, typedDate: billingDate, job, ctx })), locked: false };
        } catch (error) {
            console.error("Serial anchor shadow check failed:", error);
            return { billingDate, fields: {}, locked: false };
        }
    }

    // Mode on. A placeholder serial has no anchor, so its date is free text as before.
    if (!(await isAnchorable(firmId, input.serial))) return { billingDate: parseLegacy(), fields: {}, locked: false };
    const anchored = !input.keyChanged && (await getAnchor(firmId, input.serial)) !== null;
    if (anchored && input.rawDate !== undefined) {
        return refuseCorrection("The purchase date of this serial is locked. Correct it with the purchase-date correction (POST /api/firm-admin/serial-anchors/correct).", "DATE_LOCKED", 409);
    }
    // Only the letter case or spacing differs: the anchor key is the same, so the anchor stays and only the display serial changes.
    if (anchored && input.rawDate === undefined) return { billingDate: current, fields: {}, locked: true };
    try {
        const result = await resolveForRegistration({ firmId, serial: input.serial, typedDate: input.rawDate ?? current, job, ctx });
        return { billingDate: result.jobDate, fields: anchorJobFields(result), locked: result.status !== "placeholder" };
    } catch (error) {
        return asFlowError(error);
    }
}

/**
 * A firm admin corrects the serial number and/or the purchase date of a CLOSED ticket, with a reason. Nothing else on a closed
 * ticket changes. Mode on: the serial goes through the anchor (the anchored date wins, a locked serial's date is corrected only
 * with the anchor correction); modes off and shadow store what was typed. The change is written to the ticket's logs.
 */
export async function correctClosedOnSiteRequest(requestId: string, actor: OnSiteActor, body: any) {
    if (!actor.firmId) throw new OnSiteForbiddenError("Firm information is missing.");
    if (!isFirmAdminRole(actor.role)) throw new OnSiteForbiddenError("Only a firm admin can correct a closed ticket.");

    const { serial: typedSerial, rawDate, reason } = cleanClosedCorrection(body);
    const request = await getAuthorizedOnSiteRequest(requestId, actor);
    if (request.status !== "closed") refuseCorrection("Only a closed ticket is corrected this way. Use the normal edit for an open ticket.", "NOT_CLOSED", 409);

    const oldSerial = request.productDetails?.serialNumber ?? "";
    const oldDate = request.billingDetails?.billingDate ?? null;
    const serial = typedSerial ?? oldSerial;
    // Serials are stored as typed, so a case-only fix is a real change. The anchor key ignores case, so it only counts for the anchor.
    const serialChanged = typedSerial !== undefined && typedSerial !== oldSerial.trim().replace(/\s+/g, " ");
    const keyChanged = typedSerial !== undefined && serialKeyOf(typedSerial) !== serialKeyOf(oldSerial);
    if (!serialChanged && rawDate === undefined) refuseCorrection("Nothing to change: the serial number is already this value.", "NO_CHANGE");
    const { billingDate, fields, locked } = await decideClosedCorrection(request, actor, { serial, rawDate, keyChanged });
    const dateChanged = (billingDate?.getTime() ?? null) !== (oldDate ? new Date(oldDate).getTime() : null);
    if (!serialChanged && !dateChanged) refuseCorrection("Nothing to change: the serial number and purchase date are already these values.", "NO_CHANGE");

    const { db } = await connectToDatabase();
    const byName = (await db.collection("users").findOne({ _id: new ObjectId(actor.id), firmId: new ObjectId(actor.firmId) }, { projection: { name: 1 } }))?.name ?? actor.name ?? "";
    const changes = [
        ...(serialChanged ? [{ field: "serialNumber", from: oldSerial, to: serial }] : []),
        ...(dateChanged ? [{ field: "purchaseDate", from: oldDate ? dayString(new Date(oldDate)) : null, to: billingDate ? dayString(billingDate) : null }] : []),
    ];
    const summary = changes.map((c) => `${c.field === "serialNumber" ? "serial number" : "purchase date"} ${c.from ?? "(none)"} -> ${c.to ?? "(none)"}`).join("; ");
    const now = new Date();
    const updated = await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: request._id, firmId: request.firmId, status: "closed", "productDetails.serialNumber": request.productDetails?.serialNumber },
        {
            $set: {
                ...(serialChanged ? { "productDetails.serialNumber": serial } : {}),
                "billingDetails.billingDate": billingDate,
                ...(Object.keys(fields).length > 0 ? { "billingDetails.typedPurchaseDate": null, "billingDetails.anchorCheck": null, ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [`billingDetails.${k}`, v])) } : {}),
                updatedAt: now,
            },
            $push: {
                logs: {
                    status: "closed",
                    updatedAt: now,
                    updatedByUserId: new ObjectId(actor.id),
                    notes: `Closed ticket corrected by ${byName}: ${summary}. Reason: ${reason}`,
                    metadata: { closedCorrection: true, reason, changes, byName },
                },
            },
        } as any
    );
    if (updated.matchedCount !== 1) refuseCorrection("This ticket was changed by someone else. Reload and try again.", "TICKET_CHANGED", 409);

    if (keyChanged) {
        await releaseAnchorIfOrphan(actor.firmId, oldSerial, { kind: "on_site", id: request._id.toString(), code: request.ticketId });
    }
    return {
        serialNumber: serial,
        purchaseDate: billingDate ? dayString(billingDate) : null,
        purchaseDateSource: (fields.purchaseDateSource as string | undefined) ?? null,
        locked,
        changes,
    };
}

export async function assignEngineerToOnSiteRequest(
    requestId: string,
    actor: OnSiteActor,
    engineerId: string,
    expectedVisitAt?: string,
    assignmentNotes?: string,
    opts: { notifyCustomer?: boolean } = {}
) {
    if (!actor.firmId) {
        throw new OnSiteForbiddenError("Firm information is missing.");
    }

    const { db } = await connectToDatabase();
    const firmObjectId = new ObjectId(actor.firmId);
    const engineer = await db.collection("users").findOne({
        _id: new ObjectId(engineerId),
        ...engineerScope(actor),
        status: "active",
    });

    if (!engineer) {
        throw new OnSiteFlowError("Invalid engineer selected.");
    }

    const request = await db.collection<OnSiteRequest>("onSiteRequests").findOne({
        _id: new ObjectId(requestId),
        firmId: firmObjectId,
        ...branchTicketScope(actor),
    });

    if (!request) {
        throw new OnSiteNotFoundError("Request not found.");
    }

    if (request.status === "closed" || request.status === "cancelled") {
        throw new OnSiteFlowError("Closed requests cannot be reassigned.");
    }
    if (activeDoa(request)) {
        throw new OnSiteFlowError("A DOA request is open for this job. Cancel it before changing the engineer.");
    }

    const ticketBranchId = request.branchId ?? null;
    const resultingBranchId = await branchForEngineer(db, ticketBranchId, engineer.branchId ?? null);
    const branchChanged = !!resultingBranchId && !ticketBranchId;

    const expectedVisitDate = expectedVisitAt ? new Date(expectedVisitAt) : null;
    const nextStatus: OnSiteStatus = "assigned";

    await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: new ObjectId(requestId), firmId: firmObjectId },
        {
            $set: {
                ...(branchChanged
                    ? { branchId: resultingBranchId, branchAssignedAt: new Date(), branchAssignedByUserId: new ObjectId(actor.id) }
                    : {}),
                assignedEngineerId: new ObjectId(engineerId),
                assignmentDetails: {
                    assignedAt: new Date(),
                    assignedByUserId: new ObjectId(actor.id),
                    expectedVisitAt: expectedVisitDate,
                    assignmentNotes: assignmentNotes || "",
                    engineerName: engineer.name,
                    engineerPhone: engineer.phone,
                    engineerArea: engineer.area || "",
                    engineerPincode: engineer.pincode || "",
                },
                status: nextStatus,
                updatedAt: new Date(),
            },
            $push: {
                logs: {
                    status: nextStatus,
                    updatedAt: new Date(),
                    updatedByUserId: new ObjectId(actor.id),
                    notes: `Assigned to engineer ${engineer.name}.`,
                    metadata: {
                        expectedVisitAt: expectedVisitDate,
                        assignmentNotes: assignmentNotes || "",
                        engineerArea: engineer.area || "",
                        engineerPincode: engineer.pincode || "",
                    },
                },
            },
        }
    );

    await notifyOnSiteAssigned(request, actor.id, new ObjectId(engineerId), engineer.name, expectedVisitDate, engineer.phone);

    const whatsapp = await getFirmWhatsAppState(firmObjectId);
    let customerNotified = false;
    let engineerNotified = false;
    let notificationReason: string | undefined;

    if (!whatsapp.enabled) {
        notificationReason = whatsapp.reason;
    } else {
        try {
            customerNotified = opts.notifyCustomer === false ? false : await notifyEngineerAssigned(
                request.customerDetails.phone,
                request.customerDetails.name,
                engineer.name,
                engineer.phone,
                request.ticketId,
                whatsapp.firmName || ""
            );
        } catch (error) {
            console.error(`Customer assignment notification failed for ${request.ticketId}:`, error);
        }

        try {
            engineerNotified = await notifyEngineerAssignmentDetails(
                engineer.phone,
                engineer.name,
                request.customerDetails.name,
                request.ticketId,
                request.customerDetails.address,
                expectedVisitDate ? expectedVisitDate.toISOString() : null,
                whatsapp.firmName || ""
            );
        } catch (error) {
            console.error(`Engineer assignment notification failed for ${request.ticketId}:`, error);
        }

        if (!customerNotified || !engineerNotified) {
            const parts: string[] = [];
            if (!customerNotified && opts.notifyCustomer !== false) parts.push("customer");
            if (!engineerNotified) parts.push("engineer");
            notificationReason = `WhatsApp notification failed for: ${parts.join(" and ")}.`;
        }
    }

    return {
        engineer,
        request,
        expectedVisitAt: expectedVisitDate,
        customerNotified,
        engineerNotified,
        notificationSent: customerNotified || engineerNotified,
        notificationReason,
    };
}

/**
 * The firm sends a ticket to an on-site service center (or takes it back, with `branchId` null). Only possible
 * before the engineer starts the visit. An engineer who doesn't belong to the new owner is taken off the job.
 */
export async function assignBranchToOnSiteRequest(requestId: string, actor: OnSiteActor, branchId: string | null, opts: { notes?: string } = {}) {
    if (!actor.firmId) throw new OnSiteForbiddenError("Firm information is missing.");
    if (!isFirmStaff(actor.role)) throw new OnSiteFlowError("Only the firm can move a ticket between service centers.");

    const { db } = await connectToDatabase();
    const request = await getAuthorizedOnSiteRequest(requestId, actor);
    if (request.status === "closed" || request.status === "cancelled") throw new OnSiteFlowError("A completed ticket can't be moved.");
    if (request.status !== "open" && request.status !== "assigned") {
        throw new OnSiteFlowError("A ticket can only be moved before the engineer starts the visit. Put it back to open first.");
    }
    if (activeDoa(request) || (request.partRequests ?? []).some((p) => ACTIVE_PART_REQUEST_STATUSES.includes(p.status))) {
        throw new OnSiteFlowError("This ticket has a part or DOA request in progress. Cancel it before moving the ticket.");
    }

    const target = branchId ? await resolveTicketBranch(db, actor, branchId) : null;
    const targetId = target?._id ?? null;
    if ((request.branchId?.toString() ?? null) === (targetId?.toString() ?? null)) {
        return { changed: false, engineerRemoved: false, branchName: target?.name ?? null };
    }

    let engineerRemoved = false;
    if (request.assignedEngineerId) {
        const engineer = await db.collection("users").findOne({ _id: request.assignedEngineerId }, { projection: { branchId: 1 } });
        const engineerBranch = engineer?.branchId?.toString() ?? null;
        engineerRemoved = engineerBranch !== (targetId?.toString() ?? null);
    }

    const now = new Date();
    const nextStatus: OnSiteStatus = engineerRemoved ? "open" : request.status;
    const notes = target
        ? `Sent to ${target.name}.${engineerRemoved && request.assignmentDetails?.engineerName ? ` ${request.assignmentDetails.engineerName} was taken off the job.` : ""}`
        : `Moved back to the firm.${engineerRemoved && request.assignmentDetails?.engineerName ? ` ${request.assignmentDetails.engineerName} was taken off the job.` : ""}`;
    const moved = await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: request._id, status: request.status, branchId: request.branchId ?? null },
        {
            $set: {
                branchId: targetId,
                branchAssignedAt: targetId ? now : null,
                branchAssignedByUserId: targetId ? new ObjectId(actor.id) : null,
                updatedAt: now,
                ...(engineerRemoved ? { status: nextStatus, assignedEngineerId: null, assignmentDetails: null, pendingOtp: null } : {}),
            },
            $push: {
                logs: {
                    status: nextStatus,
                    updatedAt: now,
                    updatedByUserId: new ObjectId(actor.id),
                    notes: opts.notes ? `${notes} ${opts.notes}` : notes,
                    metadata: { branchId: targetId, previousBranchId: request.branchId ?? null },
                },
            },
        }
    );
    if (moved.matchedCount === 0) throw new OnSiteFlowError("This ticket changed while you were moving it. Refresh and try again.");

    await notifyOnSiteBranchAssigned(request, actor.id, target ? { id: target._id, name: target.name } : null, engineerRemoved ? request.assignedEngineerId ?? null : null);
    return { changed: true, engineerRemoved, branchName: target?.name ?? null };
}

export async function updateOnSiteStatus(
    requestId: string,
    actor: OnSiteActor,
    newStatus: OnSiteStatus,
    notes?: string,
    holdReason?: string
) {
    const { db } = await connectToDatabase();
    const request = await getAuthorizedOnSiteRequest(requestId, actor);

    if (request.status === "closed" || request.status === "cancelled") {
        throw new OnSiteFlowError("This request is already completed.");
    }

    const canOverrideStatusFlow = isOnSiteOffice(actor.role);

    if (newStatus === "closed") {
        if (canOverrideStatusFlow) {
            throw new OnSiteFlowError("Use the closure flow to close this request.");
        }

        throw new OnSiteFlowError("Use the customer OTP closure flow to close this request.");
    }

    if (canOverrideStatusFlow) {
        if (newStatus === "awaiting_part") {
            throw new OnSiteFlowError("A job goes to \"awaiting part\" when the engineer requests a part.");
        }
        if (!OPERATOR_EDITABLE_ON_SITE_STATUSES.includes(newStatus)) {
            throw new OnSiteFlowError("This status cannot be set from the operator dashboard.");
        }
    } else {
        assertAllowedStatusTransition(request.status, newStatus);
    }

    // Putting a job on hold always needs a reason, so the office knows why it stalled.
    const reason = newStatus === "on_hold" ? String(holdReason || notes || "").trim() : "";
    if (newStatus === "on_hold" && reason.length < 3) {
        throw new OnSiteFlowError("Give a reason for putting the job on hold.");
    }

    const metadata = newStatus === "on_hold" ? { holdReason: reason } : undefined;
    const updatePayload: any = {
        status: newStatus,
        updatedAt: new Date(),
    };

    if (newStatus === "on_hold") {
        updatePayload["closureDetails.holdReason"] = reason;
    }

    await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: request._id },
        {
            $set: updatePayload,
            $push: {
                logs: {
                    status: newStatus,
                    updatedAt: new Date(),
                    updatedByUserId: new ObjectId(actor.id),
                    notes: notes || "",
                    ...(metadata ? { metadata } : {}),
                },
            },
        }
    );

    // The office moved a job that was waiting for a part: that request is off.
    if (request.status === "awaiting_part" && newStatus !== "awaiting_part") {
        await cancelActivePartRequest(db, request, actor.id, "Job status changed by the office.");
    }
    // Likewise a DOA: a unit already set aside for it goes back to stock.
    if (request.status === "doa" && newStatus !== "doa") {
        await cancelActiveDoa(db, request, actor.id, newStatus === "cancelled" ? "The job was cancelled." : "Job status changed by the office.");
    }

    await notifyOnSiteStatus(request, actor, newStatus, newStatus === "on_hold" ? reason : notes);

    return true;
}

const ACTIVE_PART_REQUEST_STATUSES = ["requested", "quoted", "sent"];

/** Marks any open part request on [request] as cancelled (its ticket status is set by the caller). */
export async function cancelActivePartRequest(db: Db, request: OnSiteRequest, byUserId: string, reason: string) {
    const active = (request.partRequests ?? []).find((p) => ACTIVE_PART_REQUEST_STATUSES.includes(p.status));
    if (!active) return;
    const cancelled = await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: request._id, partRequests: { $elemMatch: { _id: active._id, status: { $in: ACTIVE_PART_REQUEST_STATUSES } } } },
        {
            $set: {
                "partRequests.$.status": "cancelled",
                "partRequests.$.cancelledAt": new Date(),
                "partRequests.$.cancelledByUserId": new ObjectId(byUserId),
                "partRequests.$.cancelReason": reason,
            },
        }
    );
    if (cancelled.modifiedCount > 0) await restockCancelledPartRequest(db, request, active, byUserId);
}

/** Parts a center already handed over for a request that is now off go back on its shelf. */
export async function restockCancelledPartRequest(
    db: Db,
    request: Pick<OnSiteRequest, "_id" | "firmId" | "ticketId">,
    part: NonNullable<OnSiteRequest["partRequests"]>[number],
    byUserId: string
) {
    const issued = part.issuedFromStock;
    if (!issued || issued.restockedAt) return;
    try {
        const by = { id: byUserId, name: (await db.collection("users").findOne({ _id: new ObjectId(byUserId) }, { projection: { name: 1 } }))?.name ?? "User" };
        await restockIssuedParts(db, { firmId: request.firmId, issued, request, by });
        await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
            { _id: request._id, "partRequests._id": part._id },
            { $set: { "partRequests.$.issuedFromStock.restockedAt": new Date() } }
        );
    } catch (error) {
        console.error(`Could not put the issued parts of ${request.ticketId} back in stock:`, error);
    }
}

/**
 * The engineer has reached the customer: they upload photos of the serial
 * number, the product and the fault, and work starts. Only the assigned
 * engineer can do this, and only before work has begun.
 */
export async function checkInOnSiteRequest(requestId: string, actor: OnSiteActor, data: { photos: unknown; notes?: string }) {
    if (actor.role !== "engineer") {
        throw new OnSiteForbiddenError("Only the assigned engineer can check in.");
    }
    const request = await getAuthorizedOnSiteRequest(requestId, actor);

    if (request.status !== "assigned" && request.status !== "engineer_en_route") {
        throw new OnSiteFlowError(
            request.status === "work_in_progress" || request.status === "on_hold"
                ? "You have already started this job."
                : "This job can't be started in its current state."
        );
    }

    let photos: ReturnType<typeof validateVisitPhotos>;
    try {
        photos = validateVisitPhotos(data.photos, storageUrlBases());
    } catch (e: any) {
        throw new OnSiteFlowError(e?.message || "Check the photos and try again.");
    }
    const now = new Date();
    const notes = String(data.notes ?? "").trim().slice(0, 1000);
    const { db } = await connectToDatabase();

    // Only one check-in wins if the app sends it twice.
    const updated = await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: request._id, status: { $in: ["assigned", "engineer_en_route"] } },
        {
            $set: {
                status: "work_in_progress",
                updatedAt: now,
                visit: {
                    checkedInAt: now,
                    checkedInByUserId: new ObjectId(actor.id),
                    photos: photos.map((p) => ({ ...p, uploadedAt: now })),
                    ...(notes ? { notes } : {}),
                },
            },
            $push: {
                logs: {
                    status: "work_in_progress",
                    updatedAt: now,
                    updatedByUserId: new ObjectId(actor.id),
                    notes: notes || "Checked in at the site and started work.",
                    metadata: { checkIn: true, photoCount: photos.length },
                },
            },
        }
    );
    if (updated.matchedCount === 0) {
        throw new OnSiteFlowError("You have already started this job.");
    }

    await notifyOnSiteStatus(request, actor, "work_in_progress", "Photos uploaded");
    return true;
}

export async function generateAndSendClosureOtp(requestId: string, actor: OnSiteActor) {
    const { db } = await connectToDatabase();
    const request = await getAuthorizedOnSiteRequest(requestId, actor);

    if (request.status === "closed" || request.status === "cancelled") {
        throw new OnSiteFlowError("OTP cannot be generated for a completed request.");
    }

    const canOperatorRequestClosureOtp = isOnSiteOffice(actor.role);
    const doaHandover = request.status === "doa" && !!approvedDoa(request);
    if (request.status === "doa" && !doaHandover) {
        throw new OnSiteFlowError("The office hasn't approved the DOA yet. The customer's OTP is needed once the new unit is handed over.");
    }
    if (!canOperatorRequestClosureOtp && !doaHandover && !["work_in_progress", "on_hold"].includes(request.status)) {
        throw new OnSiteFlowError("OTP can only be generated after work has started.");
    }

    const whatsapp = await getFirmWhatsAppState(request.firmId);
    if (!whatsapp.enabled) {
        throw new OnSiteFlowError(whatsapp.reason || "WhatsApp messages are disabled for this firm.");
    }

    if (!request.customerDetails?.phone) {
        throw new OnSiteFlowError("Customer phone number is missing. Cannot send OTP.");
    }

    const existingOtp = request.pendingOtp;
    const now = new Date();

    if (existingOtp?.generatedAt) {
        const elapsedSeconds = Math.floor((now.getTime() - new Date(existingOtp.generatedAt).getTime()) / 1000);
        if (elapsedSeconds < OTP_RESEND_COOLDOWN_SECONDS) {
            throw new OnSiteFlowError(`Please wait ${OTP_RESEND_COOLDOWN_SECONDS - elapsedSeconds} seconds before resending OTP.`);
        }
    }

    if ((existingOtp?.resendCount ?? 0) >= OTP_MAX_RESENDS) {
        throw new OnSiteFlowError("OTP resend limit reached. Please contact the admin if you still need to close this request.");
    }

    const otp = generateOtp();
    const expiry = new Date(now);
    expiry.setMinutes(expiry.getMinutes() + OTP_EXPIRY_MINUTES);

    const otpSent = await notifyOnSiteOtp(
        request.customerDetails.phone,
        request.customerDetails.name,
        otp,
        request.ticketId
    );

    if (!otpSent) {
        throw new OnSiteUpstreamError("Failed to send OTP via WhatsApp. Please try again.");
    }

    await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: request._id },
        {
            $set: {
                pendingOtp: {
                    code: otp,
                    expiry,
                    generatedAt: now,
                    generatedByUserId: new ObjectId(actor.id),
                    resendCount: (existingOtp?.resendCount ?? 0) + 1,
                    attempts: 0,
                },
                updatedAt: now,
            },
            $push: {
                logs: {
                    status: request.status,
                    updatedAt: now,
                    updatedByUserId: new ObjectId(actor.id),
                    notes: "Closure OTP generated and sent to customer.",
                },
            },
        }
    );

    return { success: true, notificationSent: true };
}

/** Who did the job, frozen at closing so reports stay right if an engineer is removed or a center renamed. */
async function buildFulfilledBy(db: Db, request: OnSiteRequest, closedAt: Date): Promise<OnSiteFulfilledBy> {
    const [branch, engineer] = await Promise.all([
        request.branchId ? db.collection("onSiteBranches").findOne({ _id: request.branchId }, { projection: { name: 1 } }) : null,
        request.assignedEngineerId ? db.collection("users").findOne({ _id: request.assignedEngineerId }, { projection: { name: 1, phone: 1 } }) : null,
    ]);
    return {
        branchId: request.branchId ?? null,
        branchName: branch?.name ?? null,
        engineerId: request.assignedEngineerId ?? null,
        engineerName: engineer?.name ?? request.assignmentDetails?.engineerName ?? null,
        engineerPhone: engineer?.phone ?? request.assignmentDetails?.engineerPhone ?? null,
        closedAt,
    };
}

export async function closeOnSiteRequest(requestId: string, actor: OnSiteActor, data: CloseRequestData) {
    const { db } = await connectToDatabase();
    const request = await getAuthorizedOnSiteRequest(requestId, actor);

    if (request.status === "closed") {
        throw new OnSiteFlowError("Request is already closed.");
    }

    if (request.status === "cancelled") {
        throw new OnSiteFlowError("Cancelled requests cannot be closed.");
    }

    if (request.status === "awaiting_part") {
        throw new OnSiteFlowError("This job is waiting for a part. Receive or cancel the part request before closing it.");
    }

    // A DOA job closes once the new unit is handed over, and only after the office has approved the replacement.
    const doa = request.status === "doa" ? approvedDoa(request) : undefined;
    if (request.status === "doa" && !doa) {
        throw new OnSiteFlowError("This job is waiting for the office to approve the DOA. It can be closed once the new unit is handed over.");
    }
    const doaReplacement = doa?.replacement ?? null;
    if (doa && !doaReplacement) {
        throw new OnSiteFlowError("The DOA has no replacement unit recorded. Ask the office to approve it again.");
    }

    // What the customer owes and how they paid are checked before the OTP, so a
    // mistake here never uses up one of the customer's OTP attempts.
    const isEngineer = actor.role === "engineer";
    let billing, damagedItems, payment;
    try {
        billing = computeOnSiteBilling(request, { serviceCharge: data.serviceCharge, enforceWarranty: isEngineer, doa: !!doa });
        // On a DOA the whole product is the damaged item.
        damagedItems = doa ? [{ name: doa.productName || request.productDetails.name, note: "Beyond repair, replaced (DOA)" }] : cleanDamagedItems(data.damagedItems);
        if (!doa && isEngineer && damagedItems.length === 0 && !String(data.faultyParts ?? "").trim()) {
            throw new OnSiteFlowError("Record what was damaged.");
        }
        payment = validatePayment(data.payment, billing.amountDue, { required: isEngineer, publicUrlBase: storageUrlBases() });
    } catch (e: any) {
        throw new OnSiteFlowError(e?.message || "Check the closing details.");
    }

    const isFirmAdminOtpBypass = isFirmAdminRole(actor.role) && !data.otp;

    if (!isFirmAdminOtpBypass && !request.pendingOtp) {
        throw new OnSiteFlowError("No OTP requested for this job closure.");
    }

    if (!isFirmAdminOtpBypass) {
        const requests = db.collection<OnSiteRequest>("onSiteRequests");
        const invalidate = () => requests.updateOne({ _id: request._id }, { $set: { pendingOtp: null, updatedAt: new Date() } });
        // Count the attempt atomically BEFORE comparing, so parallel guesses cannot get more than the cap between them.
        const counted = await requests.findOneAndUpdate(
            { _id: request._id, pendingOtp: { $ne: null } },
            { $inc: { "pendingOtp.attempts": 1 }, $set: { "pendingOtp.lastAttemptAt": new Date() } },
            { returnDocument: "after", projection: { pendingOtp: 1 } }
        );
        const pendingOtp = counted?.pendingOtp;
        if (!pendingOtp) throw new OnSiteFlowError("No OTP requested for this job closure.");

        const attempts = pendingOtp.attempts ?? 0;
        if (attempts > OTP_MAX_ATTEMPTS) {
            await invalidate();
            throw new OnSiteFlowError("OTP attempt limit reached. Please generate a new OTP.", 429);
        }
        if (!otpMatches(pendingOtp.code, data.otp)) {
            if (attempts >= OTP_MAX_ATTEMPTS) {
                await invalidate();
                throw new OnSiteFlowError("OTP attempt limit reached. Please generate a new OTP.", 429);
            }
            throw new OnSiteFlowError("Invalid OTP provided.");
        }
        if (new Date() > new Date(pendingOtp.expiry)) {
            await invalidate();
            throw new OnSiteFlowError("OTP has expired. Please request a new one.");
        }
    }

    const firm = await db.collection("firms").findOne({ _id: request.firmId });
    if (!firm) throw new OnSiteFlowError("Firm details not found.");

    const engineer = await db.collection("users").findOne({ _id: new ObjectId(actor.id) });
    const engineerName = engineer?.name || actor.name || "Unknown Engineer";

    // Damaged items and replaced parts feed the older text fields too, so reports and the PDF keep working.
    const faultyParts = doa ? damagedItems[0].name : String(data.faultyParts ?? "").trim() || damagedItems.map((d) => d.name).join(", ");
    const partsSummary = billing.parts.map((p) => `${p.name}${p.quantity > 1 ? ` x${p.quantity}` : ""}`).join(", ");
    const replacedParts = doa
        ? `${doaReplacement!.productName} (new unit, S/N ${doaReplacement!.serialNumber})`
        : String(data.replacedParts ?? "").trim() || partsSummary;

    const closureDetails = {
        ...request.closureDetails,
        faultyParts,
        replacedParts,
        faultyPartsList: damagedItems.length > 0 ? damagedItems.map((d) => d.name) : splitToList(faultyParts),
        replacedPartsList: billing.parts.length > 0 && !String(data.replacedParts ?? "").trim() ? billing.parts.map((p) => p.name) : splitToList(replacedParts),
        damagedItems,
        // What the customer owes for the visit (kept under the old name for existing reports).
        serviceCharge: billing.amountDue,
        closureOtpUsed: isFirmAdminOtpBypass ? "FIRM_ADMIN_BYPASS" : data.otp,
        resolutionSummary:
            data.resolutionSummary ||
            (doa ? `Product beyond repair (DOA). Replaced with a new unit, serial ${doaReplacement!.serialNumber}.` : ""),
        visitOutcome: doa ? ("doa_replaced" as const) : ("resolved_on_site" as const),
        followUpRequired: Boolean(data.followUpRequired),
        followUpNotes: data.followUpNotes || "",
    };

    const paymentRecord = payment ? { ...payment, collectedByUserId: new ObjectId(actor.id), collectedAt: new Date() } : null;

    const closedAt = new Date();
    const fulfilledBy = await buildFulfilledBy(db, request, closedAt);
    const completedRequest = {
        ...request,
        status: "closed" as OnSiteStatus,
        closureDetails,
        billing,
        payment: paymentRecord,
        doaRequests: (request.doaRequests ?? []).map((d) => (doa && d._id.equals(doa._id) ? { ...d, status: "delivered" as const, deliveredAt: closedAt } : d)),
    };

    const fsrUrl = await generateFieldServiceReport(firm, completedRequest, engineerName);

    // Only one closure wins, and not if the job moved on (e.g. a DOA was requested) since it was loaded.
    const closed = await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        {
            _id: request._id,
            status: request.status,
            ...(doa ? { doaRequests: { $elemMatch: { _id: doa._id, status: "approved" } } } : {}),
        },
        {
            $set: {
                status: "closed",
                closureDetails,
                billing,
                payment: paymentRecord,
                fsrUrl,
                fulfilledBy,
                pendingOtp: null,
                updatedAt: closedAt,
                ...(doa
                    ? {
                          "doaRequests.$[d].status": "delivered",
                          "doaRequests.$[d].deliveredAt": closedAt,
                          "doaRequests.$[d].deliveredByUserId": new ObjectId(actor.id),
                      }
                    : {}),
            },
            $push: {
                logs: {
                    status: "closed",
                    updatedAt: new Date(),
                    updatedByUserId: new ObjectId(actor.id),
                    notes: isFirmAdminOtpBypass
                        ? "Job closed directly by firm admin without OTP verification."
                        : "Job closed successfully with OTP verification.",
                    metadata: {
                        serviceCharge: closureDetails.serviceCharge,
                        amountDue: billing.amountDue,
                        amountCollected: paymentRecord?.amountCollected ?? 0,
                        paymentMode: paymentRecord?.mode ?? null,
                        resolutionSummary: closureDetails.resolutionSummary,
                        otpBypassedByFirmAdmin: isFirmAdminOtpBypass,
                        ...(doa ? { doaRequestId: doa._id, replacementSerial: doaReplacement!.serialNumber } : {}),
                    },
                },
            },
        },
        doa ? { arrayFilters: [{ "d._id": doa._id, "d.status": "approved" }] } : {}
    );
    if (closed.matchedCount === 0) {
        throw new OnSiteFlowError("This job changed while it was being closed. Please refresh and try again.");
    }

    // The unit handed over inherits the purchase date of the faulty one: the warranty never restarts.
    if (doa && doaReplacement) await linkDoaReplacement(request, doa, doaReplacement.serialNumber, closedAt, actor.id);

    // The dead unit comes back with the engineer: record it as faulty stock so it can be sent for repair.
    // A unit handed over from a service center's shelf is that center's faulty stock; any other goes into the firm's.
    if (doa) {
        try {
            const atBranch = doaReplacement?.stockSource === "branch" && !!doaReplacement.branchId;
            const stocked = atBranch
                ? await stockFaultyUnitAtBranch(db, {
                      firmId: request.firmId,
                      branchId: doaReplacement!.branchId!,
                      request,
                      serialNumber: doa.faultySerialNumber,
                      productName: doa.productName || request.productDetails.name,
                      modelNo: doa.modelNo,
                      by: { id: actor.id, name: engineerName },
                  })
                : await stockFaultyUnitFromOnSite({
                      firmId: actor.firmId!,
                      userId: actor.id,
                      onSiteRequestId: request._id,
                      serialNumber: doa.faultySerialNumber,
                      productName: doa.productName || request.productDetails.name,
                      modelNo: doa.modelNo,
                  });
            if (stocked) {
                await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
                    { _id: request._id },
                    { $set: { [atBranch ? "doaRequests.$[d].faultyUnitStockedAtBranch" : "doaRequests.$[d].faultyUnitStocked"]: true } },
                    { arrayFilters: [{ "d._id": doa._id }] }
                );
            }
        } catch (error) {
            console.error(`Could not stock the faulty unit of DOA ${request.ticketId}:`, error);
        }
    }

    // Parts a center issued from its own stock have been swapped on site: the replaced ones come back as faulty stock.
    try {
        for (const part of request.partRequests ?? []) {
            if (part.status !== "received" || !part.issuedFromStock || part.faultyCollected) continue;
            const collected = await collectFaultyParts(db, {
                firmId: request.firmId,
                issued: part.issuedFromStock,
                request,
                by: { id: actor.id, name: engineerName },
            });
            await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
                { _id: request._id, "partRequests._id": part._id },
                { $set: { "partRequests.$.faultyCollected": collected } }
            );
        }
    } catch (error) {
        console.error(`Could not collect the faulty parts of ${request.ticketId}:`, error);
    }

    await notifyOnSiteClosed(request, actor.id, engineerName, paymentRecord ? `Collected ₹${paymentRecord.amountCollected.toLocaleString("en-IN")} (${paymentRecord.mode})${paymentRecord.balance > 0 ? `, ₹${paymentRecord.balance.toLocaleString("en-IN")} still due` : ""}` : billing.amountDue > 0 ? `₹${billing.amountDue.toLocaleString("en-IN")} due, not collected` : undefined);

    let notificationSent = false;
    let notificationReason: string | undefined;

    if (!fsrUrl) {
        notificationReason = "FSR PDF was not generated, so the closure WhatsApp could not be sent.";
    } else {
        const whatsapp = await getFirmWhatsAppState(request.firmId);
        if (!whatsapp.enabled) {
            notificationReason = whatsapp.reason;
        } else {
            try {
                notificationSent = await notifyOnSiteClosure(
                    request.customerDetails.phone,
                    request.customerDetails.name,
                    request.ticketId,
                    fsrUrl
                );
                if (!notificationSent) {
                    notificationReason = "WhatsApp API failed to send the closure notification.";
                }
            } catch (error) {
                console.error(`Closure WhatsApp failed for ${request.ticketId}:`, error);
                notificationReason = "WhatsApp notification failed unexpectedly.";
            }
        }
    }

    return { success: true, fsrUrl, notificationSent, notificationReason };
}

export async function resendOnSiteWhatsAppNotification(
    requestId: string,
    actor: OnSiteActor,
    event?: OnSiteNotificationEvent
): Promise<NotificationResult & { event: OnSiteNotificationEvent }> {
    if (!isOnSiteOffice(actor.role)) {
        throw new OnSiteForbiddenError("You are not allowed to resend on-site notifications.");
    }

    const request = await getAuthorizedOnSiteRequest(requestId, actor);
    const whatsapp = await getFirmWhatsAppState(request.firmId);
    if (!whatsapp.enabled) {
        throw new OnSiteFlowError(whatsapp.reason || "WhatsApp messages are disabled for this firm.");
    }

    if (!request.customerDetails?.phone) {
        throw new OnSiteFlowError("Customer does not have a phone number.");
    }

    const resolvedEvent: OnSiteNotificationEvent = event || (
        request.status === "closed"
            ? "closed"
            : request.assignedEngineerId
                ? "assigned"
                : "created"
    );

    let notificationSent = false;

    if (resolvedEvent === "created") {
        notificationSent = await notifyOnSiteCreation(
            request.customerDetails.phone,
            request.customerDetails.name,
            request.ticketId,
            whatsapp.firmName || ""
        );
    } else if (resolvedEvent === "assigned") {
        if (!request.assignedEngineerId && !request.assignmentDetails?.engineerName) {
            throw new OnSiteFlowError("This request has not been assigned to an engineer yet.");
        }

        const engineerName = request.assignmentDetails?.engineerName || "Engineer";
        const engineerPhone = request.assignmentDetails?.engineerPhone || "";
        notificationSent = await notifyEngineerAssigned(
            request.customerDetails.phone,
            request.customerDetails.name,
            engineerName,
            engineerPhone,
            request.ticketId,
            whatsapp.firmName || ""
        );

        if (engineerPhone) {
            await notifyEngineerAssignmentDetails(
                engineerPhone,
                engineerName,
                request.customerDetails.name,
                request.ticketId,
                request.customerDetails.address,
                request.assignmentDetails?.expectedVisitAt
                    ? new Date(request.assignmentDetails.expectedVisitAt).toISOString()
                    : null,
                whatsapp.firmName || ""
            );
        }
    } else if (resolvedEvent === "closed") {
        if (request.status !== "closed") {
            throw new OnSiteFlowError("This request has not been closed yet.");
        }
        if (!request.fsrUrl) {
            throw new OnSiteFlowError("FSR PDF is missing, so the closure notification cannot be resent.");
        }
        notificationSent = await notifyOnSiteClosure(
            request.customerDetails.phone,
            request.customerDetails.name,
            request.ticketId,
            request.fsrUrl
        );
    }

    if (!notificationSent) {
        throw new OnSiteUpstreamError("Failed to send WhatsApp notification.");
    }

    return { notificationSent: true, event: resolvedEvent };
}
