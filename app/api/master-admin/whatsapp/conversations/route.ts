import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { listConversations, type WaContactKind } from "@/lib/services/whatsappInbox.service";

const KINDS = ["all", "firm", "customer", "staff", "service_center", "unknown"];

const getHandler = async (request: NextRequest) => {
    try {
        const sp = request.nextUrl.searchParams;
        const kind = sp.get("kind") ?? "all";
        const result = await listConversations({
            search: sp.get("search") ?? undefined,
            kind: (KINDS.includes(kind) ? kind : "all") as WaContactKind | "all",
            unreadOnly: sp.get("unread") === "1",
            limit: Number(sp.get("limit")) || undefined,
        });
        return NextResponse.json(result);
    } catch (err) {
        console.error("Error listing WhatsApp conversations:", err);
        return NextResponse.json({ error: "Failed to load conversations" }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['masterAdmin']);
