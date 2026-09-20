import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { ObjectId } from "mongodb";
import { notifyFirmFromPlatform } from "@/lib/services/notification-events";
import { DecodedToken } from "@/lib/models/user.model";

const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        const { firmId, message, type } = await request.json();

        if (!firmId || !message) {
            return NextResponse.json({ error: "firmId and message are required" }, { status: 400 });
        }

        if (!ObjectId.isValid(firmId)) {
            return NextResponse.json({ error: "Invalid firmId" }, { status: 400 });
        }

        const created = await notifyFirmFromPlatform(new ObjectId(firmId), token.id, message, type || "payment_reminder");
        if (created === 0) {
            return NextResponse.json({ error: "That firm has no active admin to notify." }, { status: 404 });
        }

        return NextResponse.json({ success: true, message: "Notification sent successfully" }, { status: 201 });

    } catch (error: any) {
        console.error("Error sending notification:", error);
        return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
    }
};

export const POST = withAuth(postHandler, ['masterAdmin']);