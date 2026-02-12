import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { updateOnSiteStatus } from "@/lib/services/onSiteRequest.service";

export const PATCH = withAuth(async (request, token, { params }) => {
    try {
        const { status, notes } = await request.json();
        
        await updateOnSiteStatus(params.id, token.id, status, notes);
        
        return NextResponse.json({ success: true });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ['firmAdmin', 'employee', 'engineer']);