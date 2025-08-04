import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import bcrypt from "bcrypt";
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
 * PUT handler to update a distributor's password.
 */
export async function PUT(request: NextRequest, { params }: { params: { id: string } }) {
    const authError = await verifyMasterAdmin(request);
    if (authError) {
        return authError;
    }

    const { id } = params;
    try {
        const { password } = await request.json();

        if (!password) {
            return NextResponse.json({ error: "Password is required." }, { status: 400 });
        }

        const hashedPassword = await bcrypt.hash(password, 10);
        const { db } = await connectToDatabase();

        const result = await db.collection("users").updateOne(
            { _id: new ObjectId(id), role: "distributor" }, // Corrected: Now only targets distributors
            { $set: { password: hashedPassword } }
        );

        if (result.matchedCount === 0) {
            return NextResponse.json({ error: "Distributor not found." }, { status: 404 });
        }

        return NextResponse.json({ message: "Distributor password updated successfully." }, { status: 200 });
    } catch (error) {
        console.error("Failed to update distributor password:", error);
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}
