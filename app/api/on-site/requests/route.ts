import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { createOnSiteRequest, getOnSiteRequestsForActor } from "@/lib/services/onSiteRequest.service";
import { OnSiteFlowError } from "@/lib/services/on-site-flow-error";

export const GET = withAuth(async (request, token) => {
    try {
        const requests = await getOnSiteRequestsForActor(token);
        return NextResponse.json(requests);
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ['firmAdmin', 'employee', 'engineer', 'branchManager'], 'on-site');

export const POST = withAuth(async (request, token) => {
    try {
        // Engineers can't create on-site tickets by default — only the specific
        // "main engineer" account(s) a firm admin has explicitly elevated for this.
        if (token.role === 'engineer' && !token.permissions?.includes('on-site-create')) {
            return NextResponse.json({ error: "You do not have permission to create on-site requests." }, { status: 403 });
        }

        const body = await request.json();
        const result = await createOnSiteRequest(token, body);

        return NextResponse.json({
            success: true,
            id: result.id,
            ticketId: result.ticketId,
            notificationSent: result.notificationSent,
            notificationReason: result.notificationReason,
            assigned: result.assigned,
            assignmentError: result.assignmentError,
        });
    } catch (error: any) {
        const message = error.message || "Failed to create request.";
        const status = error instanceof OnSiteFlowError || message.includes("required") || message.includes("valid") ? 400 : 500;
        return NextResponse.json({ error: message }, { status });
    }
}, ['firmAdmin', 'employee', 'engineer', 'branchManager'], 'on-site');
