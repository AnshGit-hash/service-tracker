import { NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { connectToDatabase } from "@/lib/mongodb";

/** Marks every limit alert as read (docs/API.md L2). */
const postHandler = async () => {
    try {
        const { db } = await connectToDatabase();
        const result = await db.collection("usageAlerts").updateMany({ read: { $ne: true } }, { $set: { read: true } });
        return NextResponse.json({ updated: result.modifiedCount });
    } catch (error) {
        console.error("Failed to mark limit alerts read:", error);
        return NextResponse.json({ error: "An internal server error occurred." }, { status: 500 });
    }
};

export const POST = withAuth(postHandler, ["masterAdmin"], undefined, { module: null, readOnlySafe: true });
