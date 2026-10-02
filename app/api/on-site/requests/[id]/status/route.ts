import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { updateOnSiteStatus } from "@/lib/services/onSiteRequest.service";
import { OnSiteStatus } from "@/lib/models/onSiteRequest.model";
import { OnSiteFlowError } from "@/lib/services/on-site-flow-error";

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
        return NextResponse.json({ error: error.message }, { status: error instanceof OnSiteFlowError ? 400 : 500 });
    }
}, ['engineer', 'firmAdmin', 'employee', 'branchManager'], 'on-site');
