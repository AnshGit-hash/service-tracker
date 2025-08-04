import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";

async function verifyMasterAdmin(request: NextRequest) {
    const tokenCookie = request.cookies.get("token");
    if (!tokenCookie) {
        return NextResponse.json({ error: "Authorization token not provided." }, { status: 401 });
    }
    const token = tokenCookie.value;
    const decodedToken = await verifyJwtToken(token);
    if (!decodedToken || decodedToken.role !== 'masterAdmin') {
        return NextResponse.json({ error: "Access denied. You must be a master administrator." }, { status: 403 });
    }
    return null;
}

/**
 * PUT handler to update a distributor's details.
 */
export async function PUT(request: NextRequest, { params }: { params: { id: string } }) {
    const authError = await verifyMasterAdmin(request);
    if (authError) {
        return authError;
    }

    const { id } = params;
    try {
        const { name, email, phone } = await request.json();

        if (!name || !email) {
            return NextResponse.json({ error: "Distributor name and email are required." }, { status: 400 });
        }

        const { db } = await connectToDatabase();

        const result = await db.collection("users").updateOne(
            { _id: new ObjectId(id), role: "distributor" }, // Corrected: Now only targets distributors
            {
                $set: {
                    name,
                    email,
                    phone: phone || "",
                },
            }
        );

        if (result.matchedCount === 0) {
            return NextResponse.json({ error: "Distributor not found." }, { status: 404 });
        }

        return NextResponse.json({ message: "Distributor updated successfully." }, { status: 200 });
    } catch (error) {
        console.error("Failed to update distributor:", error);
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}
