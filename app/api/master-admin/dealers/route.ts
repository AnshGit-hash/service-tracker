import { type NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { verifyJwtToken } from "@/lib/auth";
import bcrypt from "bcrypt";
import { ObjectId } from "mongodb";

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

/**
 * POST handler to create a new dealer and their associated firm.
 */
export async function POST(request: NextRequest) {
    const authError = await verifyMasterAdmin(request);
    if (authError) {
        return authError;
    }

    try {
        const { name, email, password, phone, firmName, address, website } = await request.json();

        // --- Validation ---
        if (!name || !email || !password || !phone || !firmName) {
            return NextResponse.json({ error: "Name, email, phone, password, and firm name are required." }, { status: 400 });
        }

        const { db } = await connectToDatabase();

        // Check if user already exists
        const existingUser = await db.collection('users').findOne({ email });
        if (existingUser) {
            return NextResponse.json({ error: "A user with this email already exists." }, { status: 409 });
        }

        const hashedPassword = await bcrypt.hash(password, 10);

        // 1. Create the user to get their ID
        const userResult = await db.collection('users').insertOne({
            name,
            email,
            password: hashedPassword,
            phone,
            role: 'dealer',
            status: 'active',
            firmId: null, // Placeholder
            createdAt: new Date(),
        });
        const newUserId = userResult.insertedId;

        // 2. Create the firm
        const firmResult = await db.collection('firms').insertOne({
            name: firmName,
            address: address || "",
            phone: phone,
            email: email,
            website: website || "",
            type: 'dealer',
            adminId: newUserId,
            createdAt: new Date(),
        });
        const newFirmId = firmResult.insertedId;

        // 3. Update the user with the new firm's ID
        await db.collection('users').updateOne(
            { _id: newUserId },
            { $set: { firmId: newFirmId } }
        );

        // **FIXED**: Correctly create the response object without the unnecessary destructuring.
        const createdDealer = {
            id: newUserId.toString(),
            name,
            email,
            phone,
            status: 'active',
            createdAt: new Date(),
        };

        return NextResponse.json(createdDealer, { status: 201 });

    } catch (error: any) {
        console.error("Failed to create dealer:", error);
        if (error.code === 11000) {
            return NextResponse.json({ error: "A user with this email already exists." }, { status: 409 });
        }
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}
