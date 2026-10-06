import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { normalizeWaId } from "@/lib/services/whatsappInbox.service";
import { sendWhatsAppMessageDetailed } from "@/lib/whatsapp-utils";
import type { DecodedToken } from "@/lib/models/user.model";

// Free-form replies. WhatsApp only allows these within 24 hours of the
// customer's last message. We don't block on our own record of that window
// (it can be stale if a message reached Meta while the webhook was down);
// Meta is the source of truth and its refusal is passed back to the UI.
const postHandler = async (request: NextRequest, token: DecodedToken) => {
    try {
        const { to, text, replyTo } = await request.json();
        const waId = normalizeWaId(to);
        const body = typeof text === "string" ? text.trim() : "";
        if (!body) return NextResponse.json({ error: "Message is empty." }, { status: 400 });
        if (body.length > 4096) return NextResponse.json({ error: "Message is too long (4096 characters max)." }, { status: 400 });

        if (waId.length < 10 || waId.length > 15) return NextResponse.json({ error: "Invalid WhatsApp number." }, { status: 400 });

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
        if (!result.ok) {
            const windowClosed = /re-engagement|24 hours|131047/i.test(result.error ?? "");
            return NextResponse.json({
                error: windowClosed
                    ? "WhatsApp says the 24-hour reply window is closed for this number. Send an approved template instead."
                    : result.error ?? "WhatsApp rejected the message.",
                windowClosed,
            }, { status: 502 });
        }
        return NextResponse.json({ ok: true, wamid: result.wamid });
    } catch (err) {
        console.error("Error sending WhatsApp text from inbox:", err);
        return NextResponse.json({ error: "Failed to send message" }, { status: 500 });
    }
};

export const POST = withAuth(postHandler, ['masterAdmin']);
