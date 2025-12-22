import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";

export async function GET() {
    try {
        const { db } = await connectToDatabase();
        // Fetch only active firms, returning id and name
        const firms = await db.collection("firms")
            .find({ subscriptionStatus: 'active' }) // Optional: filter by active subscription
            .project({ _id: 1, name: 1, address: 1 })
            .toArray();
            
        return NextResponse.json(firms);
    } catch (error) {
        console.error("Failed to fetch public firms list:", error);
        return NextResponse.json({ error: "Failed to fetch firms" }, { status: 500 });
    }
}