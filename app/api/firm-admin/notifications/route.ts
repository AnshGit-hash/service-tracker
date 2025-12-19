import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { Notification } from "@/lib/models/notification.model";
import { DecodedToken } from "@/lib/models/user.model";

// GET: Fetch notifications for the logged-in firm
const getHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "No firm ID associated with user" }, { status: 400 });
        }

        const { db } = await connectToDatabase();
        
        // Fetch last 20 notifications, newest first
        const notifications = await db.collection<Notification>('notifications')
            .find({ firmId: new ObjectId(token.firmId) })
            .sort({ createdAt: -1 })
            .limit(20)
            .toArray();

        return NextResponse.json(notifications, { status: 200 });

    } catch (error: any) {
        console.error("Error fetching notifications:", error);
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
};

// PATCH: Mark a notification as read
const patchHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        const { notificationId } = await request.json();

        if (!notificationId) {
            return NextResponse.json({ error: "Notification ID required" }, { status: 400 });
        }

        const { db } = await connectToDatabase();

        await db.collection('notifications').updateOne(
            { _id: new ObjectId(notificationId), firmId: new ObjectId(token.firmId!) },
            { $set: { isRead: true } }
        );

        return NextResponse.json({ success: true }, { status: 200 });
    } catch (error: any) {
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
}

export const GET = withAuth(getHandler, ['firmAdmin']);
export const PATCH = withAuth(patchHandler, ['firmAdmin']);