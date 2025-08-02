import { type NextRequest, NextResponse } from "next/server";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";

/**
 * Middleware to verify the JWT and check for 'masterAdmin' role.
 */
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
 * GET handler to fetch all users with the 'dealer' role.
 */
export async function GET(request: NextRequest) {
    const authError = await verifyMasterAdmin(request);
    if (authError) {
        return authError;
    }

    try {
        const { db } = await connectToDatabase();

        const dealers = await db.collection('users').find(
            { role: 'dealer' },
            { projection: { password: 0 } } // Exclude password from the result
        ).toArray();

        const formattedDealers = dealers.map(dealer => ({
            ...dealer,
            id: dealer._id.toString(),
        }));

        return NextResponse.json(formattedDealers);
    } catch (error) {
        console.error("Failed to fetch dealers:", error);
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}
