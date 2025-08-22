import { type NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import bcrypt from "bcrypt";
import { ObjectId } from "mongodb";

/**
 * POST handler for public user registration (Dealers, Distributors, and Customers).
 */
export async function POST(request: NextRequest) {
    // Destructure all possible fields, including the new separate ones
    const {
        adminName, adminEmail, adminPhone, password, role,
        firmName, firmEmail, firmPhone, address, website,
        // Fallback for customer registration which might still use 'name', 'email', 'phone'
        name, email, phone
    } = await request.json();

    // --- Basic Input Validation ---
    if (!role) {
        return NextResponse.json({ error: "Role is required." }, { status: 400 });
    }
    if (!['dealer', 'customer', 'distributor'].includes(role)) {
        return NextResponse.json({ error: "Invalid role specified." }, { status: 400 });
    }

    try {
        const { db } = await connectToDatabase();
        const hashedPassword = await bcrypt.hash(password, 10);

        if (role === 'dealer' || role === 'distributor') {
            // --- Dealer/Distributor Registration Flow ---
            if (!adminName || !adminEmail || !password || !adminPhone || !firmName || !firmEmail || !firmPhone) {
                return NextResponse.json({ error: "Admin details (name, email, phone, password) and Firm details (name, email, phone) are required." }, { status: 400 });
            }

            // Check for existing user by admin email or phone
            const existingUser = await db.collection('users').findOne({
                $or: [{ email: adminEmail }, { phone: adminPhone }],
            });

            if (existingUser) {
                if (existingUser.email === adminEmail) {
                    return NextResponse.json({ error: "A user with this admin email already exists." }, { status: 409 });
                }
                if (existingUser.phone === adminPhone) {
                    return NextResponse.json({ error: "A user with this admin phone number already exists." }, { status: 409 });
                }
            }

            // 1. Create the user with admin details
            const userResult = await db.collection('users').insertOne({
                name: adminName,
                email: adminEmail,
                password: hashedPassword,
                phone: adminPhone,
                role,
                status: 'active',
                firmId: null,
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
                type: role,
                adminId: newUserId,
                createdAt: new Date(),
            });
            const newFirmId = firmResult.insertedId;

            // 3. Update the user with the firm's ID
            await db.collection('users').updateOne(
                { _id: newUserId },
                { $set: { firmId: newFirmId } }
            );

            return NextResponse.json({ message: `${role.charAt(0).toUpperCase() + role.slice(1)} account and firm created successfully!` }, { status: 201 });

        } else {
            // --- Customer Registration Flow (assuming it uses the simpler structure) ---
            if (!name || !email || !password || !phone) {
                return NextResponse.json({ error: "Name, email, phone, and password are required for customers." }, { status: 400 });
            }
            const existingUser = await db.collection('users').findOne({
                $or: [{ email }, { phone }],
            });

            if (existingUser) {
                return NextResponse.json({ error: "A user with this email or phone number already exists." }, { status: 409 });
            }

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
        if (error.code === 11000) {
            return NextResponse.json({ error: "A user with this email or phone number already exists." }, { status: 409 });
        }
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}
