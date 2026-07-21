import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { searchUsersForMasterAdmin } from "@/lib/services/passwordReset.service";

const getHandler = async (request: NextRequest) => {
    try {
        const q = request.nextUrl.searchParams.get("q") || "";
        const users = await searchUsersForMasterAdmin(q);
        return NextResponse.json(users);
    } catch (err) {
        const message = err instanceof Error ? err.message : "Failed to search users.";
        return NextResponse.json({ error: message }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ["masterAdmin"]);
