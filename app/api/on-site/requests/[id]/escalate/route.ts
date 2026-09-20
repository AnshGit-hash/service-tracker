import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { escalateOnSiteRequestToRma } from "@/lib/services/onSiteRequest.service";

export const POST = withAuth(async (request: NextRequest, token, { params }) => {
    try {
        const body = await request.json();

        if (!body.reason) {
            return NextResponse.json({ error: "Escalation reason is required." }, { status: 400 });
        }

        const result = await escalateOnSiteRequestToRma(params.id, token, {
            reason: body.reason,
            notes: body.notes,
        });

        return NextResponse.json({
            success: true,
            message: "Request escalated to RMA successfully.",
            escalationCode: result.escalationCode,
            notificationSent: result.notificationSent,
            notificationReason: result.notificationReason,
        });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ["firmAdmin", "employee"], 'on-site'); // office only: an engineer who can't fix it on site raises a part request or tells the office
