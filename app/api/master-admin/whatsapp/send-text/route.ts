import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { getConversation, normalizeWaId } from "@/lib/services/whatsappInbox.service";
import { sendWhatsAppMessageDetailed } from "@/lib/whatsapp-utils";
import type { DecodedToken } from "@/lib/models/user.model";

// Free-form replies. WhatsApp only allows these within 24 hours of the
// customer's last message; outside that window a template is required.
const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        const { to, text, replyTo } = await request.json();
        const waId = normalizeWaId(to);
        const body = typeof text === "string" ? text.trim() : "";
        if (!body) return NextResponse.json({ error: "Message is empty." }, { status: 400 });
        if (body.length > 4096) return NextResponse.json({ error: "Message is too long (4096 characters max)." }, { status: 400 });

        const { contact } = await getConversation(waId, { limit: 1 });
        if (!contact.sessionOpen) {
            return NextResponse.json({ error: "The 24-hour reply window is closed. Send an approved template instead." }, { status: 400 });
        }

        const result = await sendWhatsAppMessageDetailed(
            {
                recipient_mobile_number: waId,
                messages: [{
                    kind: "raw",
                    payload: {
                        type: "text",
                        text: { body, preview_url: true },
                        ...(typeof replyTo === "string" && replyTo ? { context: { message_id: replyTo } } : {}),
                    },
                }],
            },
            { source: "inbox", sentBy: { id: token.id, name: token.name } }
        );
        if (!result.ok) return NextResponse.json({ error: result.error ?? "WhatsApp rejected the message." }, { status: 502 });
        return NextResponse.json({ ok: true, wamid: result.wamid });
    } catch (err) {
        console.error("Error sending WhatsApp text from inbox:", err);
        return NextResponse.json({ error: "Failed to send message" }, { status: 500 });
    }
};

export const POST = withAuth(postHandler, ['masterAdmin']);
