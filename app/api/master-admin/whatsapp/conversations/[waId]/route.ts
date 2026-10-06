import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { getConversation, markConversationRead, normalizeWaId } from "@/lib/services/whatsappInbox.service";

const getHandler = async (request: NextRequest, _token: any, { params }: { params: { waId: string } }) => {
    try {
        const waId = normalizeWaId(decodeURIComponent(params.waId));
        if (waId.length < 8) return NextResponse.json({ error: "Invalid phone number" }, { status: 400 });
        const sp = request.nextUrl.searchParams;
        const result = await getConversation(waId, { before: sp.get("before") ?? undefined, limit: Number(sp.get("limit")) || undefined });
        return NextResponse.json(result);
    } catch (err) {
        console.error("Error loading WhatsApp conversation:", err);
        return NextResponse.json({ error: "Failed to load conversation" }, { status: 500 });
    }
};

// Marks the conversation read in SmartCare only — no read receipt is sent to the customer.
const postHandler = async (_request: NextRequest, _token: any, { params }: { params: { waId: string } }) => {
    try {
        await markConversationRead(decodeURIComponent(params.waId));
        return NextResponse.json({ ok: true });
    } catch (err) {
        console.error("Error marking WhatsApp conversation read:", err);
        return NextResponse.json({ error: "Failed to update conversation" }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['masterAdmin']);
export const POST = withAuth(postHandler, ['masterAdmin']);
