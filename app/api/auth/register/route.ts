import { type NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import bcrypt from "bcrypt";
import { ObjectId } from "mongodb";

/**
 * POST handler for public user registration (Dealers, Distributors, and Customers).
 */
export async function POST(request: NextRequest) {
    const { name, email, password, phone, role, firmName, address, website } = await request.json();

    // --- Basic Input Validation ---
    if (!name || !email || !password || !phone || !role) {
        return NextResponse.json({ error: "Name, email, phone, password, and role are required." }, { status: 400 });
    }

    if (!['dealer', 'customer', 'distributor'].includes(role)) {
        return NextResponse.json({ error: "Invalid role specified." }, { status: 400 });
    }

    if ((role === 'dealer' || role === 'distributor') && !firmName) {
        return NextResponse.json({ error: "Firm name is required for dealers and distributors." }, { status: 400 });
    }

    try {
        const { db } = await connectToDatabase();

        // --- Check for Existing User (Email or Phone) ---
        // Since both email and phone are unique indexes, we can check for either in one query.
        const existingUser = await db.collection('users').findOne({
            $or: [{ email }, { phone }],
        });

        if (existingUser) {
            if (existingUser.email === email) {
                return NextResponse.json({ error: "A user with this email already exists." }, { status: 409 });
            }
            if (existingUser.phone === phone) {
                return NextResponse.json({ error: "A user with this phone number already exists." }, { status: 409 });
            }
        }

        const hashedPassword = await bcrypt.hash(password, 10);

        if (role === 'dealer' || role === 'distributor') {
            // --- Dealer/Distributor Registration Flow ---

            // 1. Create the user to get their ID
            const userResult = await db.collection('users').insertOne({
                name,
                email,
                password: hashedPassword,
                phone,
                role, // 'dealer' or 'distributor'
                status: 'active', // Or 'pending' if you want an approval flow
                firmId: null, // Placeholder, will be updated next
                createdAt: new Date(),
            });
            const newUserId = userResult.insertedId;

            // 2. Create the firm, linking it to the new user
            const firmResult = await db.collection('firms').insertOne({
                name: firmName,
                address: address || "",
                phone: phone,
                email: email,
                website: website || "",
                type: role, // 'dealer' or 'distributor'
                adminId: newUserId,
                createdAt: new Date(),
            });
            const newFirmId = firmResult.insertedId;

            // 3. Update the user document with the new firm's ID
            await db.collection('users').updateOne(
                { _id: newUserId },
                { $set: { firmId: newFirmId } }
            );

            return NextResponse.json({ message: `${role.charAt(0).toUpperCase() + role.slice(1)} account and firm created successfully!` }, { status: 201 });

        } else {
            // --- Customer Registration Flow ---
            await db.collection('users').insertOne({
                name,
                email,
                password: hashedPassword,
                phone,
                role: 'customer',
                status: 'active',
                firmId: null,
                createdAt: new Date(),
            });

            return NextResponse.json({ message: "Customer account created successfully!" }, { status: 201 });
        }

    } catch (error: any) {
        console.error("Registration failed:", error);
        // Handle potential duplicate key errors from the database just in case
        if (error.code === 11000) {
            return NextResponse.json({ error: "A user with this email or phone number already exists." }, { status: 409 });
        }
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}
