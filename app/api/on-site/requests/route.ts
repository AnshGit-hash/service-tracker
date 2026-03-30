import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { notifyOnSiteCreation } from "@/lib/whatsapp-utils";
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

        await notifyOnSiteCreation(
            body.customerDetails.phone,
            body.customerDetails.name,
            result.ticketId
        );

        return NextResponse.json({ success: true, id: result.id, ticketId: result.ticketId });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ['firmAdmin', 'employee']);
