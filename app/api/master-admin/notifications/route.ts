import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { Notification } from "@/lib/models/notification.model";
import { DecodedToken } from "@/lib/models/user.model";

const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        const { firmId, message, type } = await request.json();

        if (!firmId || !message) {
            return NextResponse.json({ error: "firmId and message are required" }, { status: 400 });
        }

        const { db } = await connectToDatabase();

        const newNotification: Notification = {
            firmId: new ObjectId(firmId),
            message,
            type: type || 'payment_reminder',
            isRead: false,
            createdAt: new Date(),
            createdByUserId: new ObjectId(token.id)
        };

        await db.collection('notifications').insertOne(newNotification);

        return NextResponse.json({ success: true, message: "Notification sent successfully" }, { status: 201 });

    } catch (error: any) {
        console.error("Error sending notification:", error);
        return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
    }
};

export const POST = withAuth(postHandler, ['masterAdmin']);