import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteErrorResponse } from "@/lib/handlers/on-site-flow";
import { updateOnSiteStatus } from "@/lib/services/onSiteRequest.service";
import { OnSiteStatus } from "@/lib/models/onSiteRequest.model";

export const POST = withAuth(async (request, token, { params }) => {
    try {
        const body = await request.json();
        
        if (!body.status) {
            return NextResponse.json({ error: "Status is required." }, { status: 400 });
        }

        await updateOnSiteStatus(
            params.id, 
            token,
            body.status as OnSiteStatus, 
            body.notes,
            body.holdReason
        );
        
        return NextResponse.json({ success: true, message: "Status updated successfully." });
    } catch (error: any) {
        return onSiteErrorResponse(error);
    }
}, ['engineer', 'firmAdmin', 'employee', 'branchManager'], 'on-site');
