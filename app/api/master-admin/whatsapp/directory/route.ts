import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { searchDirectory } from "@/lib/services/whatsappInbox.service";

const getHandler = async (request: NextRequest) => {
    try {
        return NextResponse.json(await searchDirectory(request.nextUrl.searchParams.get("q") ?? ""));
    } catch (err) {
        console.error("Error searching WhatsApp directory:", err);
        return NextResponse.json({ error: "Search failed" }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['masterAdmin']);
