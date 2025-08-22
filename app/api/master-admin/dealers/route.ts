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
        // Destructure the new, separate fields from the request body
        const {
            adminName, adminEmail, adminPhone, password,
            firmName, firmEmail, firmPhone, address, website
        } = await request.json();

        // --- Validation ---
        if (!adminName || !adminEmail || !password || !adminPhone || !firmName || !firmEmail || !firmPhone) {
            return NextResponse.json({ error: "Admin details (name, email, phone, password) and Firm details (name, email, phone) are required." }, { status: 400 });
        }

        const { db } = await connectToDatabase();

        // Check if user (admin) already exists by their email
        const existingUser = await db.collection('users').findOne({ email: adminEmail });
        if (existingUser) {
            return NextResponse.json({ error: "A user with this admin email already exists." }, { status: 409 });
        }

        const hashedPassword = await bcrypt.hash(password, 10);

        // 1. Create the user (admin) with admin details
        const userResult = await db.collection('users').insertOne({
            name: adminName,
            email: adminEmail,
            password: hashedPassword,
            phone: adminPhone,
            role: 'dealer',
            status: 'active',
            firmId: null, // Placeholder
            createdAt: new Date(),
        });
        const newUserId = userResult.insertedId;

        // 2. Create the firm with firm details
        const firmResult = await db.collection('firms').insertOne({
            name: firmName,
            address: address || "",
            phone: firmPhone,
            email: firmEmail,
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

        const createdDealer = {
            id: newUserId.toString(),
            name: adminName,
            email: adminEmail,
            phone: adminPhone,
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
