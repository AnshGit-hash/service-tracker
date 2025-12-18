import { type NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";

export async function GET(request: NextRequest) {
    try {
        const { db } = await connectToDatabase();
        
        // Fetch all inquiries, sorted by newest first
        const inquiries = await db.collection("inquiries")
            .find({})
            .sort({ createdAt: -1 })
            .toArray();

        return NextResponse.json(inquiries, { status: 200 });
    } catch (error) {
        console.error("Error fetching inquiries:", error);
        return NextResponse.json({ error: "Failed to fetch inquiries" }, { status: 500 });
    }
}

export async function PATCH(request: NextRequest) {
    try {
        const { db } = await connectToDatabase();
        const body = await request.json();
        const { id, status } = body;

        if (!id || !status) {
            return NextResponse.json({ error: "Missing id or status" }, { status: 400 });
        }

        const result = await db.collection("inquiries").updateOne(
            { _id: new ObjectId(id) },
            { $set: { status: status, updatedAt: new Date() } }
        );

        if (result.matchedCount === 0) {
            return NextResponse.json({ error: "Inquiry not found" }, { status: 404 });
        }

        return NextResponse.json({ message: "Inquiry updated successfully" }, { status: 200 });

    } catch (error) {
        console.error("Error updating inquiry:", error);
        return NextResponse.json({ error: "Failed to update inquiry" }, { status: 500 });
    }
}