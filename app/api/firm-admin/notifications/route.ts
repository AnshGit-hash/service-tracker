import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { DecodedToken } from "@/lib/models/user.model";
import { listNotifications, markNotificationRead } from "@/lib/services/notification.service";

/**
 * Older firm-admin feed, kept so app versions that still call it keep working.
 * It now returns the same thing as GET /api/notifications (the caller's own
 * notifications plus the firm-wide ones from before per-user delivery), in the
 * old shape. New code should use /api/notifications.
 */
const getHandler = async (_request: NextRequest, token: DecodedToken) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "No firm ID associated with user" }, { status: 400 });
        }
        const { notifications } = await listNotifications(token, { limit: 20 });
        return NextResponse.json(
            notifications.map((n) => ({
                _id: n._id,
                firmId: n.firmId,
                message: n.title ? [n.title, n.message].filter(Boolean).join(" — ") : n.message,
                type: n.type ?? "system_alert",
                isRead: n.isRead,
                createdAt: n.createdAt,
            })),
            { status: 200 }
        );
    } catch (error) {
        console.error("Error fetching notifications:", error);
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
};

const patchHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        const { notificationId } = await request.json();
        if (!notificationId) {
            return NextResponse.json({ error: "Notification ID required" }, { status: 400 });
        }
        await markNotificationRead(token, String(notificationId));
        return NextResponse.json({ success: true }, { status: 200 });
    } catch (error) {
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ["firmAdmin"]);
export const PATCH = withAuth(patchHandler, ["firmAdmin"]);
