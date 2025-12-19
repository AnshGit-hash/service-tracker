import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { DecodedToken } from "@/lib/models/user.model";

const getHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) {
             return NextResponse.json({ error: "Firm ID missing in token." }, { status: 400 });
        }

        const { db } = await connectToDatabase();
        
        // Fetch transactions for this firm
        const transactions = await db.collection("transactions")
            .find({ firmId: new ObjectId(token.firmId) })
            .sort({ createdAt: -1 })
            .toArray();

        return NextResponse.json(transactions, { status: 200 });
    } catch (error) {
        console.error("Error fetching transactions:", error);
        return NextResponse.json({ error: "Failed to fetch transactions" }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['firmAdmin']);