import { connectToDatabase } from "@/lib/mongodb";
import {
    notifyOnSiteAssigned,
    notifyOnSiteClosed,
    notifyOnSiteCreated,
    notifyOnSiteEscalated,
    notifyOnSiteStatus,
} from "@/lib/services/notification-events";
import { ObjectId, type Db } from "mongodb";
import { generateFieldServiceReport } from "@/lib/pdf-utils";
import { DecodedToken } from "@/lib/models/user.model";
import { OnSiteRequest, OnSiteStatus } from "@/lib/models/onSiteRequest.model";
import { PUBLIC_URL_BASE } from "@/lib/services/upload.service";
import { validateVisitPhotos } from "@/lib/utils/on-site-visit";
import { OnSiteFlowError } from "@/lib/services/on-site-flow-error";
import { cleanAssignment, cleanPurchaseDate, cleanTicketExtras, ISSUE_CATEGORIES, PRIORITIES, SERVICE_TYPES, TIME_SLOTS } from "@/lib/utils/on-site-ticket";
import { localPhoneDigits, phoneMatchFilter } from "@/lib/utils/phone";
import { cleanDamagedItems, computeOnSiteBilling, validatePayment, type PaymentInput } from "@/lib/utils/on-site-billing";
import {
    notifyOnSiteCreation,
    notifyEngineerAssigned,
    notifyEngineerAssignmentDetails,
    notifyOnSiteOtp,
    notifyOnSiteClosure,
    notifyOnSiteEscalatedToRma,
} from "@/lib/whatsapp-utils";

const OTP_EXPIRY_MINUTES = 15;
const OTP_RESEND_COOLDOWN_SECONDS = 60;
const OTP_MAX_RESENDS = 3;
const OTP_MAX_ATTEMPTS = 5;

type OnSiteActor = Pick<DecodedToken, "id" | "role" | "firmId" | "name">;
export type OnSiteNotificationEvent = "created" | "assigned" | "closed" | "escalated";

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

type EscalationData = {
    reason: string;
    notes?: string;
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

function generateEscalationCode(): string {
    return `RMA-${new Date().getFullYear()}-${new ObjectId().toString().slice(-6).toUpperCase()}`;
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
    if (!firm.enableWhatsApp) {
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
        throw new Error(`Please enter a valid 10-digit ${label.toLowerCase()}.`);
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
        throw new Error("Check in with the serial number, product and issue photos to start work.");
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
        throw new Error("This job is waiting for a part. Mark the part as received to continue.");
    }

    const nextStatuses = allowedTransitions[currentStatus] || [];
    if (!nextStatuses.includes(newStatus)) {
        throw new Error(`Invalid status transition from ${currentStatus} to ${newStatus}.`);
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
        throw new Error("Firm information is missing.");
    }

    const { db } = await connectToDatabase();
    const request = await db.collection<OnSiteRequest>("onSiteRequests").findOne({
        _id: new ObjectId(requestId),
        firmId: new ObjectId(actor.firmId),
    });

    if (!request) {
        throw new Error("Request not found or access denied.");
    }

    if (actor.role === "engineer") {
        if (!request.assignedEngineerId || request.assignedEngineerId.toString() !== actor.id) {
            throw new Error("This request is not assigned to you.");
        }
    }

    return request;
}

export async function getOnSiteRequestsForActor(actor: OnSiteActor) {
    if (!actor.firmId) {
        throw new Error("Firm information is missing.");
    }

    const { db } = await connectToDatabase();
    const matchStage: any = { firmId: new ObjectId(actor.firmId) };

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
            $addFields: {
                assignedEngineerName: { $ifNull: ["$assignedEngineer.name", { $ifNull: ["$assignmentDetails.engineerName", "Unassigned"] }] },
                assignedEngineerPhone: { $ifNull: ["$assignedEngineer.phone", "$assignmentDetails.engineerPhone"] },
                assignedEngineerArea: { $ifNull: ["$assignedEngineer.area", "$assignmentDetails.engineerArea"] },
                assignedEngineerPincode: { $ifNull: ["$assignedEngineer.pincode", "$assignmentDetails.engineerPincode"] },
            },
        },
        {
            $project: {
                assignedEngineer: 0,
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

export async function createOnSiteRequest(actor: OnSiteActor, body: any) {
    if (!actor.firmId) {
        throw new Error("Firm information is missing.");
    }

    if (!body.customerDetails?.name || !body.customerDetails?.phone || !body.customerDetails?.address) {
        throw new Error("Customer name, phone, and address are required.");
    }

    if (!body.productDetails?.name || !body.productDetails?.problemDescription) {
        throw new Error("Product name and reported issue are required.");
    }

    const customerPhone = assertValidPhone(body.customerDetails.phone, "customer phone");
    if (body.customerDetails.alternatePhone) {
        assertValidPhone(body.customerDetails.alternatePhone, "alternate phone");
    }

    // Everything that can be wrong with the new fields is found before anything is saved.
    const extras = cleanTicketExtras(body, PUBLIC_URL_BASE);
    const purchaseDate = cleanPurchaseDate(body.billingDetails?.billingDate);
    const assignment = cleanAssignment(body.assignment);
    if (assignment && actor.role === "engineer") {
        throw new OnSiteFlowError("Only the office can assign an engineer.");
    }
    const notifyCustomer = body.notifyCustomer !== false;

    const { db } = await connectToDatabase();
    const firmObjectId = new ObjectId(actor.firmId);
    if (assignment) {
        const engineer = await db.collection("users").findOne(
            { _id: new ObjectId(assignment.engineerId), role: "engineer", firmId: firmObjectId, status: "active" },
            { projection: { _id: 1 } }
        );
        if (!engineer) throw new OnSiteFlowError("Invalid engineer selected.");
    }
    const ticketId = await getNextTicketId(actor.firmId);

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
            ...(extras.warrantyMonths !== null ? { warrantyMonths: extras.warrantyMonths } : {}),
            ...(extras.invoiceUrl ? { invoiceUrl: extras.invoiceUrl } : {}),
        },
        serviceType: extras.serviceType,
        priority: extras.priority,
        issueCategory: extras.issueCategory,
        siteDetails: extras.siteDetails,
        assignedEngineerId: null,
        assignmentDetails: null,
        status: "open",
        closureDetails: {},
        pendingOtp: null,
        logs: [{
            status: "open",
            updatedAt: new Date(),
            updatedByUserId: new ObjectId(actor.id),
            notes: "Request created.",
        }],
        createdAt: new Date(),
        updatedAt: new Date(),
        createdByUserId: new ObjectId(actor.id),
        fsrUrl: null,
        escalatedToRma: null,
        escalationDetails: null,
    };

    const result = await db.collection("onSiteRequests").insertOne(newRequest);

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

    return { id: result.insertedId, ticketId, notificationSent, notificationReason, assigned, assignmentError };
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
    if (!actor.firmId) throw new Error("Firm information is missing.");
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
    if (!actor.firmId) throw new Error("Firm information is missing.");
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
        throw new Error("Firm information is missing.");
    }

    if (actor.role !== "firmAdmin" && actor.role !== "employee") {
        throw new Error("You are not allowed to edit on-site request details.");
    }

    const request = await getAuthorizedOnSiteRequest(requestId, actor);

    if (request.status === "closed" || request.status === "cancelled") {
        throw new Error("Completed requests cannot be edited.");
    }

    if (!body.customerDetails?.name || !body.customerDetails?.phone || !body.customerDetails?.address) {
        throw new Error("Customer name, phone, and address are required.");
    }

    if (!body.productDetails?.name || !body.productDetails?.problemDescription) {
        throw new Error("Product name and reported issue are required.");
    }

    const customerPhone = assertValidPhone(body.customerDetails.phone, "customer phone");
    if (body.customerDetails.alternatePhone) {
        assertValidPhone(body.customerDetails.alternatePhone, "alternate phone");
    }

    // The new fields are only touched when the caller sent them, so an older client can't wipe them.
    const extras = cleanTicketExtras(body, PUBLIC_URL_BASE);
    const purchaseDate = cleanPurchaseDate(body.billingDetails?.billingDate);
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
                    ...(hasBilling("billingDate") ? { billingDate: purchaseDate } : {}),
                    ...(hasBilling("warrantyMonths") ? { warrantyMonths: extras.warrantyMonths } : {}),
                    ...(hasBilling("invoiceUrl") ? { invoiceUrl: extras.invoiceUrl } : {}),
                },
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

    return true;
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
        throw new Error("Firm information is missing.");
    }

    const { db } = await connectToDatabase();
    const firmObjectId = new ObjectId(actor.firmId);
    const engineer = await db.collection("users").findOne({
        _id: new ObjectId(engineerId),
        role: "engineer",
        firmId: firmObjectId,
        status: "active",
    });

    if (!engineer) {
        throw new Error("Invalid engineer selected.");
    }

    const request = await db.collection<OnSiteRequest>("onSiteRequests").findOne({
        _id: new ObjectId(requestId),
        firmId: firmObjectId,
    });

    if (!request) {
        throw new Error("Request not found.");
    }

    if (request.status === "closed" || request.status === "cancelled") {
        throw new Error("Closed requests cannot be reassigned.");
    }

    const expectedVisitDate = expectedVisitAt ? new Date(expectedVisitAt) : null;
    const nextStatus: OnSiteStatus = "assigned";

    await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: new ObjectId(requestId), firmId: firmObjectId },
        {
            $set: {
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
        throw new Error("This request is already completed.");
    }

    const canOverrideStatusFlow = actor.role === "firmAdmin" || actor.role === "employee";

    if (newStatus === "closed") {
        if (canOverrideStatusFlow) {
            throw new Error("Use the closure flow to close this request.");
        }

        throw new Error("Use the customer OTP closure flow to close this request.");
    }

    if (canOverrideStatusFlow) {
        if (newStatus === "awaiting_part") {
            throw new Error("A job goes to \"awaiting part\" when the engineer requests a part.");
        }
        if (!OPERATOR_EDITABLE_ON_SITE_STATUSES.includes(newStatus)) {
            throw new Error("This status cannot be set from the operator dashboard.");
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

    await notifyOnSiteStatus(request, actor, newStatus, newStatus === "on_hold" ? reason : notes);

    return true;
}

const ACTIVE_PART_REQUEST_STATUSES = ["requested", "quoted", "sent"];

/** Marks any open part request on [request] as cancelled (its ticket status is set by the caller). */
export async function cancelActivePartRequest(db: Db, request: OnSiteRequest, byUserId: string, reason: string) {
    const active = (request.partRequests ?? []).find((p) => ACTIVE_PART_REQUEST_STATUSES.includes(p.status));
    if (!active) return;
    await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: request._id, "partRequests._id": active._id },
        {
            $set: {
                "partRequests.$.status": "cancelled",
                "partRequests.$.cancelledAt": new Date(),
                "partRequests.$.cancelledByUserId": new ObjectId(byUserId),
                "partRequests.$.cancelReason": reason,
            },
        }
    );
}

/**
 * The engineer has reached the customer: they upload photos of the serial
 * number, the product and the fault, and work starts. Only the assigned
 * engineer can do this, and only before work has begun.
 */
export async function checkInOnSiteRequest(requestId: string, actor: OnSiteActor, data: { photos: unknown; notes?: string }) {
    if (actor.role !== "engineer") {
        throw new Error("Only the assigned engineer can check in.");
    }
    const request = await getAuthorizedOnSiteRequest(requestId, actor);

    if (request.status !== "assigned" && request.status !== "engineer_en_route") {
        throw new Error(
            request.status === "work_in_progress" || request.status === "on_hold"
                ? "You have already started this job."
                : "This job can't be started in its current state."
        );
    }

    const photos = validateVisitPhotos(data.photos, PUBLIC_URL_BASE);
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
        throw new Error("You have already started this job.");
    }

    await notifyOnSiteStatus(request, actor, "work_in_progress", "Photos uploaded");
    return true;
}

export async function generateAndSendClosureOtp(requestId: string, actor: OnSiteActor) {
    const { db } = await connectToDatabase();
    const request = await getAuthorizedOnSiteRequest(requestId, actor);

    if (request.status === "closed" || request.status === "cancelled") {
        throw new Error("OTP cannot be generated for a completed request.");
    }

    const canOperatorRequestClosureOtp = actor.role === "firmAdmin" || actor.role === "employee";
    if (!canOperatorRequestClosureOtp && !["work_in_progress", "on_hold"].includes(request.status)) {
        throw new Error("OTP can only be generated after work has started.");
    }

    const whatsapp = await getFirmWhatsAppState(request.firmId);
    if (!whatsapp.enabled) {
        throw new Error(whatsapp.reason || "WhatsApp messages are disabled for this firm.");
    }

    if (!request.customerDetails?.phone) {
        throw new Error("Customer phone number is missing. Cannot send OTP.");
    }

    const existingOtp = request.pendingOtp;
    const now = new Date();

    if (existingOtp?.generatedAt) {
        const elapsedSeconds = Math.floor((now.getTime() - new Date(existingOtp.generatedAt).getTime()) / 1000);
        if (elapsedSeconds < OTP_RESEND_COOLDOWN_SECONDS) {
            throw new Error(`Please wait ${OTP_RESEND_COOLDOWN_SECONDS - elapsedSeconds} seconds before resending OTP.`);
        }
    }

    if ((existingOtp?.resendCount ?? 0) >= OTP_MAX_RESENDS) {
        throw new Error("OTP resend limit reached. Please contact the admin if you still need to close this request.");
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
        throw new Error("Failed to send OTP via WhatsApp. Please try again.");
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

export async function closeOnSiteRequest(requestId: string, actor: OnSiteActor, data: CloseRequestData) {
    const { db } = await connectToDatabase();
    const request = await getAuthorizedOnSiteRequest(requestId, actor);

    if (request.status === "closed") {
        throw new Error("Request is already closed.");
    }

    if (request.status === "cancelled") {
        throw new Error("Cancelled requests cannot be closed.");
    }

    if (request.status === "awaiting_part") {
        throw new Error("This job is waiting for a part. Receive or cancel the part request before closing it.");
    }

    // What the customer owes and how they paid are checked before the OTP, so a
    // mistake here never uses up one of the customer's OTP attempts.
    const isEngineer = actor.role === "engineer";
    let billing, damagedItems, payment;
    try {
        billing = computeOnSiteBilling(request, { serviceCharge: data.serviceCharge, enforceWarranty: isEngineer });
        damagedItems = cleanDamagedItems(data.damagedItems);
        if (isEngineer && damagedItems.length === 0 && !String(data.faultyParts ?? "").trim()) {
            throw new Error("Record what was damaged.");
        }
        payment = validatePayment(data.payment, billing.amountDue, { required: isEngineer, publicUrlBase: PUBLIC_URL_BASE });
    } catch (e: any) {
        throw new OnSiteFlowError(e?.message || "Check the closing details.");
    }

    const isFirmAdminOtpBypass = actor.role === "firmAdmin" && !data.otp;

    if (!isFirmAdminOtpBypass && !request.pendingOtp) {
        throw new Error("No OTP requested for this job closure.");
    }

    const pendingOtp = request.pendingOtp;
    const attemptCount = (pendingOtp?.attempts ?? 0) + 1;

    if (!isFirmAdminOtpBypass && pendingOtp?.code !== data.otp) {
        const shouldInvalidate = attemptCount >= OTP_MAX_ATTEMPTS;
        await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
            { _id: request._id },
            {
                $set: shouldInvalidate
                    ? { pendingOtp: null, updatedAt: new Date() }
                    : {
                        "pendingOtp.attempts": attemptCount,
                        "pendingOtp.lastAttemptAt": new Date(),
                        updatedAt: new Date(),
                    },
            }
        );
        throw new Error(
            shouldInvalidate
                ? "OTP attempt limit reached. Please generate a new OTP."
                : "Invalid OTP provided."
        );
    }

    if (!isFirmAdminOtpBypass && pendingOtp && new Date() > new Date(pendingOtp.expiry)) {
        await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
            { _id: request._id },
            { $set: { pendingOtp: null, updatedAt: new Date() } }
        );
        throw new Error("OTP has expired. Please request a new one.");
    }

    const firm = await db.collection("firms").findOne({ _id: request.firmId });
    if (!firm) throw new Error("Firm details not found.");

    const engineer = await db.collection("users").findOne({ _id: new ObjectId(actor.id) });
    const engineerName = engineer?.name || actor.name || "Unknown Engineer";

    // Damaged items and replaced parts feed the older text fields too, so reports and the PDF keep working.
    const faultyParts = String(data.faultyParts ?? "").trim() || damagedItems.map((d) => d.name).join(", ");
    const partsSummary = billing.parts.map((p) => `${p.name}${p.quantity > 1 ? ` x${p.quantity}` : ""}`).join(", ");
    const replacedParts = String(data.replacedParts ?? "").trim() || partsSummary;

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
        resolutionSummary: data.resolutionSummary || "",
        visitOutcome: "resolved_on_site" as const,
        followUpRequired: Boolean(data.followUpRequired),
        followUpNotes: data.followUpNotes || "",
    };

    const paymentRecord = payment ? { ...payment, collectedByUserId: new ObjectId(actor.id), collectedAt: new Date() } : null;

    const completedRequest = {
        ...request,
        status: "closed" as OnSiteStatus,
        closureDetails,
        billing,
        payment: paymentRecord,
    };

    const fsrUrl = await generateFieldServiceReport(firm, completedRequest, engineerName);

    await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: request._id },
        {
            $set: {
                status: "closed",
                closureDetails,
                billing,
                payment: paymentRecord,
                fsrUrl,
                pendingOtp: null,
                updatedAt: new Date(),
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
                    },
                },
            },
        }
    );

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

export async function escalateOnSiteRequestToRma(
    requestId: string,
    actor: OnSiteActor,
    data: EscalationData
) {
    const { db } = await connectToDatabase();
    const request = await getAuthorizedOnSiteRequest(requestId, actor);

    if (request.status === "closed") {
        throw new Error("Closed requests cannot be escalated.");
    }

    if (request.escalatedToRma) {
        throw new Error(`This request is already escalated with code ${request.escalatedToRma}.`);
    }

    const escalationCode = generateEscalationCode();
    const escalationDetails = {
        escalationCode,
        reason: data.reason,
        notes: data.notes || "",
        escalatedAt: new Date(),
        escalatedByUserId: new ObjectId(actor.id),
    };

    await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: request._id },
        {
            $set: {
                status: "on_hold",
                escalatedToRma: escalationCode,
                escalationDetails,
                "closureDetails.visitOutcome": "escalated_to_rma",
                "closureDetails.holdReason": data.reason,
                updatedAt: new Date(),
            },
            $push: {
                logs: {
                    status: "on_hold",
                    updatedAt: new Date(),
                    updatedByUserId: new ObjectId(actor.id),
                    notes: `Escalated to RMA with code ${escalationCode}.`,
                    metadata: escalationDetails,
                },
            },
        }
    );

    if (request.status === "awaiting_part") {
        await cancelActivePartRequest(db, request, actor.id, "Job escalated to an RMA.");
    }

    await notifyOnSiteEscalated(request, actor.id, escalationCode);

    let notificationSent = false;
    let notificationReason: string | undefined;
    const whatsapp = await getFirmWhatsAppState(request.firmId);

    if (!whatsapp.enabled) {
        notificationReason = whatsapp.reason;
    } else {
        try {
            notificationSent = await notifyOnSiteEscalatedToRma(
                request.customerDetails.phone,
                request.customerDetails.name,
                request.ticketId,
                escalationCode
            );
            if (!notificationSent) {
                notificationReason = "WhatsApp API failed to send the escalation notification.";
            }
        } catch (error) {
            console.error(`Escalation WhatsApp failed for ${request.ticketId}:`, error);
            notificationReason = "WhatsApp notification failed unexpectedly.";
        }
    }

    return { success: true, escalationCode, notificationSent, notificationReason };
}

export async function resendOnSiteWhatsAppNotification(
    requestId: string,
    actor: OnSiteActor,
    event?: OnSiteNotificationEvent
): Promise<NotificationResult & { event: OnSiteNotificationEvent }> {
    if (actor.role !== "firmAdmin" && actor.role !== "employee") {
        throw new Error("You are not allowed to resend on-site notifications.");
    }

    const request = await getAuthorizedOnSiteRequest(requestId, actor);
    const whatsapp = await getFirmWhatsAppState(request.firmId);
    if (!whatsapp.enabled) {
        throw new Error(whatsapp.reason || "WhatsApp messages are disabled for this firm.");
    }

    if (!request.customerDetails?.phone) {
        throw new Error("Customer does not have a phone number.");
    }

    const resolvedEvent: OnSiteNotificationEvent = event || (
        request.status === "closed"
            ? "closed"
            : request.escalatedToRma
                ? "escalated"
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
            throw new Error("This request has not been assigned to an engineer yet.");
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
            throw new Error("This request has not been closed yet.");
        }
        if (!request.fsrUrl) {
            throw new Error("FSR PDF is missing, so the closure notification cannot be resent.");
        }
        notificationSent = await notifyOnSiteClosure(
            request.customerDetails.phone,
            request.customerDetails.name,
            request.ticketId,
            request.fsrUrl
        );
    } else if (resolvedEvent === "escalated") {
        if (!request.escalatedToRma) {
            throw new Error("This request has not been escalated yet.");
        }
        notificationSent = await notifyOnSiteEscalatedToRma(
            request.customerDetails.phone,
            request.customerDetails.name,
            request.ticketId,
            request.escalatedToRma
        );
    }

    if (!notificationSent) {
        throw new Error("Failed to send WhatsApp notification.");
    }

    return { notificationSent: true, event: resolvedEvent };
}
