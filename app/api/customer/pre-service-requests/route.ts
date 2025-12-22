import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { DecodedToken } from "@/lib/models/user.model";
import { createPreServiceRequest } from "@/lib/services/preServiceRequest.service";
import { connectToDatabase } from "@/lib/mongodb"; // Added for GET
import { ObjectId } from "mongodb"; // Added for GET

const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        const body = await request.json();
        const { firmId, servicedProducts } = body;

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
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        return NextResponse.json({ error: errorMessage }, { status: 500 });
    }
};

const getHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        const { db } = await connectToDatabase();
        
        // Fetch active pre-requests for this customer
        const requests = await db.collection("preServiceRequests")
            .aggregate([
                { $match: { customerUserId: new ObjectId(token.id) } },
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