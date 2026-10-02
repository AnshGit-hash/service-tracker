import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { DecodedToken } from "@/lib/models/user.model";
import { countUnread, listNotifications, serializeNotification } from "@/lib/services/notification.service";

/**
 * The signed-in user's own notification inbox. Every role can call it, and it
 * only ever returns what is addressed to the caller (their id comes from the
 * token; there is deliberately no way to ask for someone else's).
 *
 * Query: limit (default 30, max 100), before (ISO date, for paging), unread=1.
 */
const getHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        const params = request.nextUrl.searchParams;
        const { notifications, hasMore } = await listNotifications(token, {
            limit: Number(params.get("limit")) || undefined,
            before: params.get("before"),
            unreadOnly: params.get("unread") === "1" || params.get("unread") === "true",
        });
        const unread = await countUnread(token);
        return NextResponse.json({ notifications: notifications.map(serializeNotification), unread, hasMore });
    } catch (error) {
        console.error("Error fetching notifications:", error);
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ["masterAdmin", "firmAdmin", "employee", "customer", "service-center", "engineer", "branchManager"]);
