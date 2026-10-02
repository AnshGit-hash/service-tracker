import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { DecodedToken } from "@/lib/models/user.model";
import { markNotificationRead } from "@/lib/services/notification.service";

const patchHandler = async (_request: NextRequest, token: DecodedToken, context: { params: { id: string } }) => {
    try {
        const found = await markNotificationRead(token, context.params.id);
        // Someone else's notification looks exactly like one that doesn't exist.
        if (!found) return NextResponse.json({ error: "Notification not found." }, { status: 404 });
        return NextResponse.json({ success: true });
    } catch (error) {
        console.error("Error marking notification read:", error);
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
};

export const PATCH = withAuth(patchHandler, ["masterAdmin", "firmAdmin", "employee", "customer", "service-center", "engineer", "branchManager"]);
