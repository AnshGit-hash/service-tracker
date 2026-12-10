import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { PreServiceRequest } from "@/lib/models/preServiceRequest.model";
import { assertFirmAllowed } from "@/lib/services/crossTenantAccess";

// Helper to generate a short, readable code
function generatePreRmaCode(): string {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let result = "PRE-";
    for (let i = 0; i < 4; i++) {
        result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
}

/**
 * Creates a new temporary pre-service request.
 */
export async function createPreServiceRequest(
    data: any,
    firmId: string,
    userId: string
): Promise<PreServiceRequest> {
    const { db } = await connectToDatabase();
    
    // Validate firm exists
    const firm = await db.collection("firms").findOne({ _id: new ObjectId(firmId) });
    if (!firm) {
        throw new Error("Selected firm not found.");
    }
    // The firm needs the customer portal and must be active (not blocked, not read-only): P2.3.5.
    await assertFirmAllowed(firmId, { module: "customer-portal", write: true, route: "customer/pre-service-requests", role: "customer" });

    // Generate a unique code
    let code = generatePreRmaCode();
    let isUnique = false;
    
    while (!isUnique) {
        const existing = await db.collection("preServiceRequests").findOne({ preRmaCode: code });
        if (!existing) {
            isUnique = true;
        } else {
            code = generatePreRmaCode();
        }
    }

    const doc: PreServiceRequest = {
        preRmaCode: code,
        customerUserId: new ObjectId(userId),
        firmId: new ObjectId(firmId),
        data: {
            // We only store the relevant product data
            servicedProducts: data.servicedProducts || []
        },
        createdAt: new Date()
    };

    await db.collection("preServiceRequests").insertOne(doc);
    return doc;
}

/**
 * Fetches a pre-service request by code for a specific firm.
 * Also returns basic customer details to help the admin identify the user.
 */
export async function getPreServiceRequestByCode(code: string, firmId: string) {
    const { db } = await connectToDatabase();
    
    const doc = await db.collection("preServiceRequests").findOne({ 
        preRmaCode: code,
        firmId: new ObjectId(firmId) 
    });
    
    if (!doc) return null;

    // Fetch customer details to assist the Admin in creating the Contact/Request
    const customer = await db.collection("users").findOne({ _id: doc.customerUserId });
    
    return {
        ...doc,
        customerDetails: customer ? {
            _id: customer._id,
            name: customer.name,
            email: customer.email,
            phone: customer.phone
        } : null
    };
}

/**
 * Deletes a pre-service request (used after successful conversion).
 */
export async function deletePreServiceRequest(code: string) {
    const { db } = await connectToDatabase();
    await db.collection("preServiceRequests").deleteOne({ preRmaCode: code });
}