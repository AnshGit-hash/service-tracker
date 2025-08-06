import { type NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";

/**
 * Public GET handler to fetch service requests by phone number.
 * No authentication is required for this endpoint.
 */
export async function GET(request: NextRequest) {
    const { searchParams } = new URL(request.url);
    const phone = searchParams.get('phone');

    if (!phone) {
        return NextResponse.json({ error: "Phone number is required." }, { status: 400 });
    }

    try {
        const { db } = await connectToDatabase();

        // Find all service requests where the requester's phone number matches.
        const requests = await db.collection('serviceRequests').find(
            { "requesterInfo.phone": phone }
        ).sort({ createdAt: -1 }).toArray();

        if (!requests || requests.length === 0) {
            return NextResponse.json([], { status: 200 }); // Return empty array if no requests found
        }
        
        // Format the response to be consistent
        const formattedRequests = requests.map(req => ({
            ...req,
            id: req._id.toString(),
            // Ensure nested ObjectIDs are converted to strings if necessary for the frontend
            servicedProducts: req.servicedProducts.map((p: any) => ({
                ...p,
                productId: p.productId.toString(),
            })),
        }));

        return NextResponse.json(formattedRequests);

    } catch (error) {
        console.error("Failed to fetch service requests by phone:", error);
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}
