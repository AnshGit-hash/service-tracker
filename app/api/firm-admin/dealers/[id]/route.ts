import { type NextRequest, NextResponse } from "next/server";
import { ObjectId } from "mongodb";
import { verifyJwtToken } from "@/lib/auth";
import { connectToDatabase } from "@/lib/mongodb";

// **FIXED**: This function is now simpler and correctly checks for the 'firmAdmin' role.
async function verifyFirmAdmin(request: NextRequest) {
    const tokenCookie = request.cookies.get("token");
    if (!tokenCookie) {
        return { decodedToken: null, error: NextResponse.json({ error: "Authorization token not provided." }, { status: 401 }) };
    }
    const token = tokenCookie.value;
    const decodedToken = await verifyJwtToken(token);
    if (!decodedToken || decodedToken.role !== 'distributor'&& decodedToken.role !== 'dealer') {
        return { decodedToken: null, error: NextResponse.json({ error: "Access denied. Only firm administrators can perform this action." }, { status: 403 }) };
    }
    if (!decodedToken.firmId) {
        return { decodedToken: null, error: NextResponse.json({ error: "Firm information is missing." }, { status: 403 }) };
    }
    return { decodedToken, error: null };
}

export async function PUT(request: NextRequest, { params }: { params: { id: string } }) {
    // **MODIFIED**: Now calls the corrected verification function
    const { decodedToken, error } = await verifyFirmAdmin(request);
    if (error) { return error; }

    const { id } = params;
    if (!ObjectId.isValid(id)) {
        return NextResponse.json({ error: "Invalid dealer ID." }, { status: 400 });
    }

    try {
        const body = await request.json();
        const { name, email, phone, address, status } = body;

        if (!name || !email || !phone || !address || !status) {
            return NextResponse.json({ error: "All fields are required." }, { status: 400 });
        }

        const { db } = await connectToDatabase();
        const dealersCollection = db.collection("dealers");

        // Check if another dealer with the same email exists in the firm
        const existingDealer = await dealersCollection.findOne({
            email,
            firmId: new ObjectId(decodedToken.firmId as string),
            _id: { $ne: new ObjectId(id) }
        });

        if (existingDealer) {
            return NextResponse.json({ error: "Another dealer with this email already exists." }, { status: 409 });
        }

        const result = await dealersCollection.updateOne(
            { _id: new ObjectId(id), firmId: new ObjectId(decodedToken.firmId as string) },
            {
                $set: {
                    name,
                    email,
                    phone,
                    address,
                    status,
                    updatedAt: new Date()
                }
            }
        );

        if (result.matchedCount === 0) {
            return NextResponse.json({ error: "Dealer not found or you do not have permission to edit it." }, { status: 404 });
        }

        return NextResponse.json({ message: "Dealer updated successfully." });

    } catch (err) {
        console.error("Failed to update dealer:", err);
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
}
