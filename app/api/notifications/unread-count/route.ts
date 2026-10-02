import { NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { DecodedToken } from "@/lib/models/user.model";
import { countUnread } from "@/lib/services/notification.service";

const getHandler = async (_request: Request, token: DecodedToken) => {
    try {
        return NextResponse.json({ unread: await countUnread(token) });
    } catch (error) {
        console.error("Error counting notifications:", error);
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
};

export const GET = withAuth(getHandler as any, ["masterAdmin", "firmAdmin", "employee", "customer", "service-center", "engineer", "branchManager"]);
