import { NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { DecodedToken } from "@/lib/models/user.model";
import { markAllNotificationsRead } from "@/lib/services/notification.service";

const postHandler = async (_request: Request, token: DecodedToken) => {
    try {
        const updated = await markAllNotificationsRead(token);
        return NextResponse.json({ success: true, updated });
    } catch (error) {
        console.error("Error marking notifications read:", error);
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
};

export const POST = withAuth(postHandler as any, ["masterAdmin", "firmAdmin", "employee", "customer", "service-center", "engineer", "branchManager"]);
