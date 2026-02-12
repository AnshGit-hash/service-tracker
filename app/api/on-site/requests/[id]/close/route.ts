import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { closeOnSiteRequest } from "@/lib/services/onSiteRequest.service";

export const POST = withAuth(async (request, token, { params }) => {
    try {
        const body = await request.json();
        // body contains: { otp, faultyParts, replacedParts, serviceCharge }
        
        await closeOnSiteRequest(params.id, token.id, body);
        
        return NextResponse.json({ success: true, message: "Request closed successfully." });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ['engineer', 'firmAdmin', 'employee']);