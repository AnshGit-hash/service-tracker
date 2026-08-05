import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { createOnSiteRequest, getOnSiteRequestsForActor } from "@/lib/services/onSiteRequest.service";

export const GET = withAuth(async (request, token) => {
    try {
        const requests = await getOnSiteRequestsForActor(token);
        return NextResponse.json(requests);
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ['firmAdmin', 'employee', 'engineer']);

export const POST = withAuth(async (request, token) => {
    try {
        const body = await request.json();
        const result = await createOnSiteRequest(token, body);

        return NextResponse.json({
            success: true,
            id: result.id,
            ticketId: result.ticketId,
            notificationSent: result.notificationSent,
            notificationReason: result.notificationReason,
        });
    } catch (error: any) {
        const message = error.message || "Failed to create request.";
        const status = message.includes("required") || message.includes("valid") ? 400 : 500;
        return NextResponse.json({ error: message }, { status });
    }
}, ['firmAdmin', 'employee']);
