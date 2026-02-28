import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { OnSiteRequest, OnSiteStatus } from "@/lib/models/onSiteRequest.model";
import { generateFieldServiceReport } from "@/lib/pdf-utils";
import { notifyOnSiteOtp } from "@/lib/whatsapp-utils";

export async function getOnSiteRequests(firmId: string, engineerId?: string) {
    const { db } = await connectToDatabase();
    const query: any = { firmId: new ObjectId(firmId) };
    
    if (engineerId) {
        query.assignedEngineerId = new ObjectId(engineerId);
    }

    const requests = await db.collection<OnSiteRequest>('onSiteRequests')
        .find(query)
        .sort({ createdAt: -1 })
        .toArray();

    return requests;
}

export async function updateOnSiteStatus(requestId: string, userId: string, newStatus: OnSiteStatus, notes?: string) {
    const { db } = await connectToDatabase();
    
    const updateResult = await db.collection<OnSiteRequest>('onSiteRequests').updateOne(
        { _id: new ObjectId(requestId) },
        {
            $set: { 
                status: newStatus, 
                updatedAt: new Date() 
            },
            $push: {
                logs: {
                    status: newStatus,
                    updatedAt: new Date(),
                    updatedByUserId: new ObjectId(userId),
                    notes: notes || ""
                }
            }
        }
    );

    if (updateResult.modifiedCount === 0) {
        throw new Error("Failed to update request status or request not found.");
    }

    return true;
}

export async function generateAndSendClosureOtp(requestId: string) {
    const { db } = await connectToDatabase();
    
    const request = await db.collection<OnSiteRequest>('onSiteRequests').findOne({ _id: new ObjectId(requestId) });
    if (!request) throw new Error("Request not found");

    // Generate 6-digit OTP
    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    const expiry = new Date();
    expiry.setMinutes(expiry.getMinutes() + 15); // OTP valid for 15 mins

    await db.collection<OnSiteRequest>('onSiteRequests').updateOne(
        { _id: new ObjectId(requestId) },
        {
            $set: {
                pendingOtp: {
                    code: otp,
                    expiry: expiry
                }
            }
        }
    );

    // Send WhatsApp Message to Customer
    await notifyOnSiteOtp(
        request.customerDetails.phone, 
        request.customerDetails.name, 
        otp, 
        request.ticketId
    );

    return true;
}

export async function closeOnSiteRequest(requestId: string, userId: string, data: { otp: string, faultyParts?: string, replacedParts?: string, serviceCharge?: number }) {
    const { db } = await connectToDatabase();
    
    const request = await db.collection<OnSiteRequest>('onSiteRequests').findOne({ _id: new ObjectId(requestId) });
    if (!request) throw new Error("Request not found");

    // 1. Validate OTP
    if (!request.pendingOtp) {
        throw new Error("No OTP requested for this job closure.");
    }
    
    if (request.pendingOtp.code !== data.otp) {
        throw new Error("Invalid OTP provided.");
    }

    if (new Date() > new Date(request.pendingOtp.expiry)) {
        throw new Error("OTP has expired. Please request a new one.");
    }

    // 2. Fetch Firm Details for PDF Generation
    const firm = await db.collection('firms').findOne({ _id: request.firmId });
    if (!firm) throw new Error("Firm details not found");

    // 3. Fetch Engineer Name for PDF
    const engineer = await db.collection('users').findOne({ _id: new ObjectId(userId) });
    const engineerName = engineer ? engineer.name : "Unknown Engineer";

    // 4. Prepare Closure Details
    const closureDetails = {
        faultyParts: data.faultyParts || "",
        replacedParts: data.replacedParts || "",
        serviceCharge: data.serviceCharge || 0,
        closureOtpUsed: data.otp
    };

    // 5. Update DB Object temporarily for PDF generation logic
    const completedRequest = {
        ...request,
        status: 'closed' as OnSiteStatus,
        closureDetails: closureDetails
    };

    // 6. Generate FSR PDF and upload to MinIO
    const fsrUrl = await generateFieldServiceReport(firm, completedRequest, engineerName);

    // 7. Finalize Database Update
    await db.collection<OnSiteRequest>('onSiteRequests').updateOne(
        { _id: new ObjectId(requestId) },
        {
            $set: {
                status: 'closed',
                closureDetails: closureDetails,
                fsrUrl: fsrUrl,
                pendingOtp: null, // Clear OTP
                updatedAt: new Date()
            },
            $push: {
                logs: {
                    status: 'closed',
                    updatedAt: new Date(),
                    updatedByUserId: new ObjectId(userId),
                    notes: "Job closed successfully with OTP verification."
                }
            }
        }
    );

    // Optional: You could add a WhatsApp notification here sending the FSR link to the customer

    return { success: true, fsrUrl };
}