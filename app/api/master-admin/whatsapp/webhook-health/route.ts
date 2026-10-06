import { NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { dismissWebhookWarning } from "@/lib/services/whatsappInbox.service";

// Dismisses the inbox's webhook warning banner until a new problem appears.
const postHandler = async () => {
    try {
        await dismissWebhookWarning();
        return NextResponse.json({ ok: true });
    } catch (err) {
        console.error("Error dismissing WhatsApp webhook warning:", err);
        return NextResponse.json({ error: "Failed to dismiss" }, { status: 500 });
    }
};

export const POST = withAuth(postHandler, ['masterAdmin']);
