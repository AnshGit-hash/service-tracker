import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";

async function verifyFirmAdmin(request: NextRequest) {
    const tokenCookie = request.cookies.get("token");
    if (!tokenCookie) {
        return { decodedToken: null, error: NextResponse.json({ error: "Authorization token not provided." }, { status: 401 }) };
    }
    const token = tokenCookie.value;
    const decodedToken = await verifyJwtToken(token);
    if (!decodedToken || decodedToken.role !== 'distributor'&& decodedToken.role !== 'dealer') {
        return { decodedToken: null, error: NextResponse.json({ error: "Access denied. You must be a firm administrator." }, { status: 403 }) };
    }
    if (!decodedToken.firmId) {
        return { decodedToken: null, error: NextResponse.json({ error: "Firm information is missing from your profile." }, { status: 403 }) };
    }
    return { decodedToken, error: null };
}

/**
 * PUT handler to update an employee's status.
 */
export async function PUT(request: NextRequest, { params }: { params: { id: string } }) {
    const { decodedToken, error } = await verifyFirmAdmin(request);
    if (error) {
        return error;
    }

    const { id } = params;
    const firmId = decodedToken.firmId;

    try {
        const { status } = await request.json();

        if (!status || !['active', 'inactive'].includes(status)) {
            return NextResponse.json({ error: "A valid status ('active' or 'inactive') is required." }, { status: 400 });
        }

        const { db } = await connectToDatabase();

        const result = await db.collection("users").updateOne(
            // Security: Ensure the employee being updated belongs to the admin's firm.
            { _id: new ObjectId(id), firmId: new ObjectId(firmId as string), role: "employee" },
            { $set: { status } }
        );

        if (result.matchedCount === 0) {
            return NextResponse.json({ error: "Employee not found or access denied." }, { status: 404 });
        }

        return NextResponse.json({ message: `Employee status updated to ${status}.` }, { status: 200 });
    } catch (error) {
        console.error("Failed to update employee status:", error);
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}
