import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import {
    OnSiteNotificationEvent,
    resendOnSiteWhatsAppNotification,
} from "@/lib/services/onSiteRequest.service";

const VALID_EVENTS: OnSiteNotificationEvent[] = ["created", "assigned", "closed"];

export const POST = withAuth(async (request, token, { params }) => {
    try {
        const body = await request.json().catch(() => ({}));
        const event = body?.event as OnSiteNotificationEvent | undefined;

        if (event && !VALID_EVENTS.includes(event)) {
            return NextResponse.json(
                { error: `Invalid event. Use one of: ${VALID_EVENTS.join(", ")}.` },
                { status: 400 }
            );
        }

        const result = await resendOnSiteWhatsAppNotification(params.id, token, event);

        return NextResponse.json({
            success: true,
            message: "WhatsApp notification resent successfully.",
            event: result.event,
            notificationSent: result.notificationSent,
        });
    } catch (error: any) {
        const message = error.message || "Failed to resend notification.";
        const status =
            message.includes("disabled") ||
            message.includes("not been") ||
            message.includes("missing") ||
            message.includes("not allowed")
                ? 400
                : 500;
        return NextResponse.json({ error: message }, { status });
    }
}, ["firmAdmin", "employee", "branchManager"], 'on-site');
