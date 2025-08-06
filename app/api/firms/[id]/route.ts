import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";

// A simple verification to ensure a user is logged in
async function verifyUser(request: NextRequest) {
    const tokenCookie = request.cookies.get("token");
    if (!tokenCookie) {
        return NextResponse.json({ error: "Authorization token not provided." }, { status: 401 });
    }
    const decodedToken = await verifyJwtToken(tokenCookie.value);
    if (!decodedToken) {
        return NextResponse.json({ error: "Invalid token." }, { status: 401 });
    }
    return null;
}

/**
 * GET handler to fetch details for a single firm by its ID.
 */
export async function GET(request: NextRequest, { params }: { params: { id: string } }) {
    const authError = await verifyUser(request);
    if (authError) {
        return authError;
    }

    const { id } = params;

    if (!ObjectId.isValid(id)) {
        return NextResponse.json({ error: "Invalid firm ID format." }, { status: 400 });
    }

    try {
        const { db } = await connectToDatabase();
        const firm = await db.collection('firms').findOne(
            { _id: new ObjectId(id) },
            // **FIXED**: Projection now includes all necessary fields for the RMA slip.
            { 
                projection: { 
                    name: 1,
                    address: 1,
                    email: 1,
                    phone: 1,
                    type: 1 
                } 
            }
        );

        if (!firm) {
            return NextResponse.json({ error: "Firm not found." }, { status: 404 });
        }

        return NextResponse.json(firm);

    } catch (error) {
        console.error("Failed to fetch firm details:", error);
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}
