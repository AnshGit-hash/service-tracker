import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { generateFieldServiceReport } from "@/lib/pdf-utils";
import { DecodedToken } from "@/lib/models/user.model";
import { OnSiteRequest, OnSiteStatus } from "@/lib/models/onSiteRequest.model";
import {
    notifyOnSiteOtp,
    notifyOnSiteClosure,
    notifyOnSiteEscalatedToRma,
} from "@/lib/whatsapp-utils";

const OTP_EXPIRY_MINUTES = 15;
const OTP_RESEND_COOLDOWN_SECONDS = 60;
const OTP_MAX_RESENDS = 3;
const OTP_MAX_ATTEMPTS = 5;

type OnSiteActor = Pick<DecodedToken, "id" | "role" | "firmId" | "name">;

type CloseRequestData = {
    otp?: string;
    faultyParts?: string;
    replacedParts?: string;
    serviceCharge?: number;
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

async function createFirmNotification(firmId: ObjectId, message: string, createdByUserId: ObjectId) {
    const { db } = await connectToDatabase();
    await db.collection("notifications").insertOne({
        firmId,
        message,
        type: "system_alert",
        isRead: false,
        createdAt: new Date(),
        createdByUserId,
    });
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
    const allowedTransitions: Partial<Record<OnSiteStatus, OnSiteStatus[]>> = {
        open: ["assigned"],
        assigned: ["engineer_en_route"],
        engineer_en_route: ["work_in_progress", "on_hold"],
        work_in_progress: ["on_hold"],
        on_hold: ["work_in_progress"],
    };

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

async function getAuthorizedOnSiteRequest(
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

    return requests;
}

export async function createOnSiteRequest(actor: OnSiteActor, body: any) {
    if (!actor.firmId) {
        throw new Error("Firm information is missing.");
    }

    const { db } = await connectToDatabase();
    const ticketId = await getNextTicketId(actor.firmId);

    const newRequest: Omit<OnSiteRequest, "_id"> = {
        firmId: new ObjectId(actor.firmId),
        ticketId,
        customerDetails: {
            name: body.customerDetails.name,
            phone: body.customerDetails.phone,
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
            billingDate: body.billingDetails?.billingDate ? new Date(body.billingDetails.billingDate) : null,
        },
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
    return { id: result.insertedId, ticketId };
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

    const { db } = await connectToDatabase();
    const now = new Date();

    await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: request._id, firmId: new ObjectId(actor.firmId) },
        {
            $set: {
                customerDetails: {
                    name: body.customerDetails.name,
                    phone: body.customerDetails.phone,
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
                    billingDate: body.billingDetails?.billingDate ? new Date(body.billingDetails.billingDate) : null,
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
                        editedFields: ["customerDetails", "productDetails", "billingDetails"],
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
    assignmentNotes?: string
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

    await createFirmNotification(
        firmObjectId,
        `On-site ticket ${request.ticketId} assigned to ${engineer.name}.`,
        new ObjectId(actor.id)
    );

    return {
        engineer,
        request,
        expectedVisitAt: expectedVisitDate,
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
        if (!OPERATOR_EDITABLE_ON_SITE_STATUSES.includes(newStatus)) {
            throw new Error("This status cannot be set from the operator dashboard.");
        }
    } else {
        assertAllowedStatusTransition(request.status, newStatus);
    }

    const metadata = newStatus === "on_hold" ? { holdReason: holdReason || notes || "" } : undefined;
    const updatePayload: any = {
        status: newStatus,
        updatedAt: new Date(),
    };

    if (newStatus === "on_hold") {
        updatePayload["closureDetails.holdReason"] = holdReason || notes || "";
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

    await notifyOnSiteOtp(
        request.customerDetails.phone,
        request.customerDetails.name,
        otp,
        request.ticketId
    );

    return true;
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

    const closureDetails = {
        ...request.closureDetails,
        faultyParts: data.faultyParts || "",
        replacedParts: data.replacedParts || "",
        faultyPartsList: splitToList(data.faultyParts),
        replacedPartsList: splitToList(data.replacedParts),
        serviceCharge: data.serviceCharge || 0,
        closureOtpUsed: isFirmAdminOtpBypass ? "FIRM_ADMIN_BYPASS" : data.otp,
        resolutionSummary: data.resolutionSummary || "",
        visitOutcome: "resolved_on_site" as const,
        followUpRequired: Boolean(data.followUpRequired),
        followUpNotes: data.followUpNotes || "",
    };

    const completedRequest = {
        ...request,
        status: "closed" as OnSiteStatus,
        closureDetails,
    };

    const fsrUrl = await generateFieldServiceReport(firm, completedRequest, engineerName);

    await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: request._id },
        {
            $set: {
                status: "closed",
                closureDetails,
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
                        resolutionSummary: closureDetails.resolutionSummary,
                        otpBypassedByFirmAdmin: isFirmAdminOtpBypass,
                    },
                },
            },
        }
    );

    await createFirmNotification(
        request.firmId,
        `On-site ticket ${request.ticketId} closed by ${engineerName}.`,
        new ObjectId(actor.id)
    );

    await notifyOnSiteClosure(
        request.customerDetails.phone,
        request.customerDetails.name,
        request.ticketId,
        fsrUrl
    );

    return { success: true, fsrUrl };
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

    await createFirmNotification(
        request.firmId,
        `On-site ticket ${request.ticketId} escalated to RMA (${escalationCode}).`,
        new ObjectId(actor.id)
    );

    await notifyOnSiteEscalatedToRma(
        request.customerDetails.phone,
        request.customerDetails.name,
        request.ticketId,
        escalationCode
    );

    return { success: true, escalationCode };
}
