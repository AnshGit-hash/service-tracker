import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { DecodedToken } from "@/lib/models/user.model";
import { createPreServiceRequest } from "@/lib/services/preServiceRequest.service";
import { connectToDatabase } from "@/lib/mongodb"; // Added for GET
import { ObjectId } from "mongodb"; // Added for GET
import { HttpError } from "@/lib/security/validation";
import { errorResponse } from "@/lib/security/http";
import { allowedFirmIds } from "@/lib/services/crossTenantAccess";
import { isSingleFirm } from "@/lib/edition";
import { getInstallFirm } from "@/lib/services/singleFirm.service";

/**
 * The firm a new pre-RMA goes to. SaaS: the one the customer chose (required). Single-firm: the install has exactly one firm, so
 * `firmId` is optional; when it is sent it must be that firm (400 otherwise).
 */
async function targetFirmId(requested: unknown): Promise<string | null> {
    if (!isSingleFirm()) return typeof requested === "string" && requested ? requested : null;
    const firm = await getInstallFirm();
    if (!firm) throw new HttpError("This server is not set up yet.", 503);
    if (requested === undefined || requested === null || requested === "") return String(firm._id);
    if (typeof requested !== "string" || requested !== String(firm._id)) throw new HttpError("Invalid firm.", 400);
    return String(firm._id);
}

const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        const body = await request.json();
        const { servicedProducts } = body;
        const firmId = await targetFirmId(body.firmId);

        if (!firmId || !servicedProducts || !Array.isArray(servicedProducts)) {
            return NextResponse.json({ error: "Missing required fields (firmId, servicedProducts)." }, { status: 400 });
        }

        const result = await createPreServiceRequest(
            { servicedProducts }, 
            firmId, 
            token.id
        );

        return NextResponse.json({ 
            message: "Pre-service request created successfully.", 
            preRmaCode: result.preRmaCode,
            expiresIn: "5 days"
        });

    } catch (err) {
        if (err instanceof HttpError) return errorResponse(err);
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

const getHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        const { db } = await connectToDatabase();
        
        // Only the customer's pre-requests at firms whose customer portal is on and that are not blocked.
        const customerUserId = new ObjectId(token.id);
        const firmIds = await db.collection("preServiceRequests").distinct("firmId", { customerUserId });
        const allowed = await allowedFirmIds(firmIds, { module: "customer-portal", route: "customer/pre-service-requests", role: "customer" });

        // Fetch active pre-requests for this customer
        const requests = await db.collection("preServiceRequests")
            .aggregate([
                { $match: { customerUserId, firmId: { $in: firmIds.filter((id) => allowed.has(String(id))) } } },
                { $lookup: { from: "firms", localField: "firmId", foreignField: "_id", as: "firm" } },
                { $unwind: "$firm" },
                { $project: { 
                    preRmaCode: 1, 
                    createdAt: 1, 
                    firmName: "$firm.name",
                    productCount: { $size: "$data.servicedProducts" },
                    firstProduct: { $arrayElemAt: ["$data.servicedProducts.productName", 0] }
                }}
            ])
            .toArray();

        return NextResponse.json(requests);
    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

export const POST = withAuth(postHandler, ['customer']);
export const GET = withAuth(getHandler, ['customer']);