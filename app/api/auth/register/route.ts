import { type NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import bcrypt from "bcrypt";
import { ObjectId } from "mongodb";

/**
 * POST handler for public user registration (Dealers and Customers).
 */
export async function POST(request: NextRequest) {
    const { name, email, password, phone, role, firmName , website, address } = await request.json();

    // --- Validation ---
    if (!name || !email || !password || !phone || !role) {
        return NextResponse.json({ error: "Name, email, phone, password, and role are required." }, { status: 400 });
    }

    if (!['dealer', 'customer'].includes(role)) {
        return NextResponse.json({ error: "Invalid role specified. Must be 'dealer' or 'customer'." }, { status: 400 });
    }

    // Firm name is required only for dealers
    if (role === 'dealer' && !firmName) {
        return NextResponse.json({ error: "Firm name is required for dealers." }, { status: 400 });
    }

    const { client, db } = await connectToDatabase();
    const session = client.startSession();

    try {
        let responseMessage = "";
        await session.withTransaction(async () => {
            // Check if user already exists
            const existingUser = await db.collection('users').findOne({ email }, { session });
            if (existingUser) {
                // We need to throw an error to abort the transaction
                throw new Error("A user with this email already exists.");
            }

            const hashedPassword = await bcrypt.hash(password, 10);

            if (role === 'dealer') {
                // --- Dealer Registration Flow ---

                // 1. Create the user to get their ID
                const userResult = await db.collection('users').insertOne({
                    name,
                    email,
                    password: hashedPassword,
                    phone,
                    role: 'dealer',
                    status: 'active',
                    firmId: null, // Placeholder, will be updated next
                    createdAt: new Date(),
                }, { session });
                const newUserId = userResult.insertedId;

                // 2. Create the firm, linking it to the new user
                const firmResult = await db.collection('firms').insertOne({
                    name: firmName,
                    address: address, // Can be updated later by the dealer or master admin
                    phone: phone,
                    email: email,
                    website: website || "",
                    type: 'dealer-firm', // The new field to identify dealer-owned firms
                    adminId: newUserId, // The dealer's own user ID acts as the adminId
                    createdAt: new Date(),
                }, { session });
                const newFirmId = firmResult.insertedId;

                // 3. Update the user document with the new firm's ID
                await db.collection('users').updateOne(
                    { _id: newUserId },
                    { $set: { firmId: newFirmId } },
                    { session }
                );
                
                responseMessage = "Dealer account and firm created successfully!";

            } else {
                // --- Customer Registration Flow ---
                await db.collection('users').insertOne({
                    name,
                    email,
                    password: hashedPassword,
                    phone,
                    role: 'customer',
                    status: 'active',
                    firmId: null, // Customers are not associated with a firm
                    createdAt: new Date(),
                }, { session });

                responseMessage = "Customer account created successfully!";
            }
        });

        return NextResponse.json({ message: responseMessage }, { status: 201 });

    } catch (error: any) {
        console.error("Registration failed:", error);
        // Custom error for duplicate user, thrown from the transaction
        if (error.message === "A user with this email already exists.") {
             return NextResponse.json({ error: error.message }, { status: 409 });
        }
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    } finally {
        await session.endSession();
    }
}
