import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { listTemplateDefinitions } from "@/lib/services/whatsappInbox.service";

const getHandler = async (request: NextRequest) => {
    try {
        if (!process.env.WHATSAPP_BUSINESS_ACCOUNT_ID) {
            return NextResponse.json({ templates: [], configured: false });
        }
        const templates = await listTemplateDefinitions(request.nextUrl.searchParams.get("refresh") === "1");
        return NextResponse.json({ templates, configured: true });
    } catch (err) {
        console.error("Error listing WhatsApp templates:", err);
        return NextResponse.json({ error: "Failed to load templates" }, { status: 500 });
    }
};

export const GET = withAuth(getHandler, ['masterAdmin']);
