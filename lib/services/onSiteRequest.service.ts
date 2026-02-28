import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { OnSiteRequest, OnSiteStatus, OnSiteLog } from "@/lib/models/onSiteRequest.model";
import { User } from "@/lib/models/user.model";
import { sendWhatsAppMessage } from "@/lib/whatsapp-utils";

/**
 * Creates a new On-Site Service Request.
 */
export async function createOnSiteRequest(data: any, firmId: string, createdByUserId: string) {
    const { db } = await connectToDatabase();
    
    // Generate Ticket ID (OS-YYYY-XXXXXX)
    const ticketId = `OS-${new Date().getFullYear()}-${new ObjectId().toString().slice(-6).toUpperCase()}`;

    const newRequest: Omit<OnSiteRequest, "_id"> = {
        firmId: new ObjectId(firmId),
        ticketId,
        customerDetails: {
            name: data.customerName,
            phone: data.customerPhone,
            address: data.customerAddress
        },
        productDetails: {
            name: data.productName,
            model: data.model || "",
            problemDescription: data.problemDescription
        },
        assignedEngineerId: null,
        status: 'open',
        closureDetails: {},
        pendingOtp: null,
        logs: [{
            status: 'open',
            updatedAt: new Date(),
            updatedByUserId: new ObjectId(createdByUserId),
            notes: "On-site request created."
        }],
        createdAt: new Date(),
        updatedAt: new Date(),
        createdByUserId: new ObjectId(createdByUserId)
    };

    const result = await db.collection<OnSiteRequest>("onSiteRequests").insertOne(newRequest as any);
    
    // Send Confirmation WhatsApp to Customer
    if (data.customerPhone) {
        try {
            await sendWhatsAppMessage({
                recipient_mobile_number: data.customerPhone,
                messages: [{
                    kind: "template",
                    template: {
                        name: "service_request_received",
                        language: "en",
                        components: [
                            { type: "body", parameters: [{ type: "text", text: data.customerName }, { type: "text", text: ticketId }] }
                        ]
                    }
                }]
            });
        } catch (e) { console.error("Failed to send creation WA", e); }
    }

    return { ...newRequest, _id: result.insertedId };
}

/**
 * Fetches requests. If engineerId is provided, filters by assignment.
 */
export async function getOnSiteRequests(firmId: string, engineerId?: string) {
    const { db } = await connectToDatabase();
    const query: any = { firmId: new ObjectId(firmId) };
    if (engineerId) {
        query.assignedEngineerId = new ObjectId(engineerId);
    }

    const requests = await db.collection<OnSiteRequest>("onSiteRequests").aggregate([
        { $match: query },
        { $sort: { updatedAt: -1 } },
        {
            $lookup: {
                from: "users",
                localField: "assignedEngineerId",
                foreignField: "_id",
                as: "engineerInfo"
            }
        },
        { $unwind: { path: "$engineerInfo", preserveNullAndEmptyArrays: true } },
        {
            $project: {
                _id: 1,
                id: { $toString: "$_id" },
                ticketId: 1,
                customerDetails: 1,
                productDetails: 1,
                status: 1,
                assignedEngineerName: { $ifNull: ["$engineerInfo.name", "Unassigned"] },
                assignedEngineerPhone: "$engineerInfo.phone",
                createdAt: 1,
                updatedAt: 1
            }
        }
    ]).toArray();

    return requests;
}

/**
 * Assigns an engineer to the request.
 */
export async function assignEngineerToRequest(requestId: string, engineerId: string, firmId: string, operatorId: string) {
    const { db } = await connectToDatabase();
    
    const engineer = await db.collection<User>("users").findOne({ _id: new ObjectId(engineerId), role: 'engineer' });
    if (!engineer) throw new Error("Engineer not found.");

    const updateLog: OnSiteLog = {
        status: 'assigned',
        updatedAt: new Date(),
        updatedByUserId: new ObjectId(operatorId),
        notes: `Assigned to engineer: ${engineer.name}`
    };

    const result = await db.collection<OnSiteRequest>("onSiteRequests").findOneAndUpdate(
        { _id: new ObjectId(requestId), firmId: new ObjectId(firmId) } as any,
        {
            $set: { 
                assignedEngineerId: new ObjectId(engineerId), 
                status: 'assigned',
                updatedAt: new Date()
            },
            $push: { logs: updateLog } as any // Explicit cast to bypass strict driver typing
        },
        { returnDocument: 'after' }
    );

    if (!result) throw new Error("Request not found.");

    // Notify Customer via WhatsApp
    const request = result as unknown as OnSiteRequest;
    if (request.customerDetails.phone) {
        try {
            await sendWhatsAppMessage({
                recipient_mobile_number: request.customerDetails.phone,
                messages: [{
                    kind: "template",
                    template: {
                        name: "engineer_assigned",
                        language: "en",
                        components: [
                            { type: "body", parameters: [
                                { type: "text", text: request.customerDetails.name },
                                { type: "text", text: request.ticketId },
                                { type: "text", text: engineer.name },
                                { type: "text", text: engineer.phone }
                            ]}
                        ]
                    }
                }]
            });
        } catch (e) { console.error("Failed to send assignment WA", e); }
    }

    return true;
}

/**
 * Updates status (En Route, In Progress, Hold).
 */
export async function updateOnSiteStatus(requestId: string, userId: string, status: OnSiteStatus, notes?: string) {
    const { db } = await connectToDatabase();
    
    if (status === 'on_hold' && !notes) {
        throw new Error("A reason is required when putting a request on hold.");
    }

    const updateLog: OnSiteLog = {
        status,
        updatedAt: new Date(),
        updatedByUserId: new ObjectId(userId),
        notes: notes || `Status updated to ${status.replace(/_/g, ' ')}`
    };

    const updateQuery: any = {
        $set: { status, updatedAt: new Date() },
        $push: { logs: updateLog }
    };

    // If putting on hold, save the reason in closureDetails temporarily for visibility
    if (status === 'on_hold') {
        updateQuery.$set["closureDetails.holdReason"] = notes;
    }

    await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: new ObjectId(requestId) },
        updateQuery
    );

    return true;
}

/**
 * Generates and sends an OTP to the customer for closure.
 */
export async function sendClosureOtp(requestId: string, userId: string) {
    const { db } = await connectToDatabase();
    
    const request = await db.collection<OnSiteRequest>("onSiteRequests").findOne({ _id: new ObjectId(requestId) });
    if (!request) throw new Error("Request not found.");

    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    const expiry = new Date(Date.now() + 10 * 60 * 1000); // 10 mins

    await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: new ObjectId(requestId) },
        { $set: { pendingOtp: { code: otp, expiry } } }
    );

    // Send OTP via WhatsApp
    if (request.customerDetails.phone) {
        try {
            await sendWhatsAppMessage({
                recipient_mobile_number: request.customerDetails.phone,
                messages: [{
                    kind: "template",
                    template: {
                        name: "service_closure_otp",
                        language: "en",
                        components: [
                            { type: "body", parameters: [{ type: "text", text: otp }] },
                            { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: otp }] }
                        ]
                    }
                }]
            });
        } catch (e) {
            console.error("Failed to send OTP WA", e);
            throw new Error("Failed to send WhatsApp OTP.");
        }
    } else {
        throw new Error("Customer phone number is missing.");
    }

    return true;
}

/**
 * Verifies OTP and Closes the request.
 */
export async function closeOnSiteRequest(requestId: string, userId: string, data: any) {
    const { otp, faultyParts, replacedParts, serviceCharge } = data;
    const { db } = await connectToDatabase();

    const request = await db.collection<OnSiteRequest>("onSiteRequests").findOne({ _id: new ObjectId(requestId) });
    if (!request) throw new Error("Request not found.");

    // Verify OTP
    if (!request.pendingOtp || request.pendingOtp.code !== otp) {
        throw new Error("Invalid OTP.");
    }
    if (new Date() > request.pendingOtp.expiry) {
        throw new Error("OTP has expired.");
    }

    const updateLog: OnSiteLog = {
        status: 'closed',
        updatedAt: new Date(),
        updatedByUserId: new ObjectId(userId),
        notes: "Request closed successfully via OTP verification."
    };

    await db.collection<OnSiteRequest>("onSiteRequests").updateOne(
        { _id: new ObjectId(requestId) },
        {
            $set: {
                status: 'closed',
                updatedAt: new Date(),
                pendingOtp: null,
                closureDetails: {
                    faultyParts,
                    replacedParts,
                    serviceCharge: parseFloat(serviceCharge) || 0,
                    closureOtpUsed: otp
                }
            },
            $push: { logs: updateLog } as any // Explicit cast
        }
    );

    return true;
}