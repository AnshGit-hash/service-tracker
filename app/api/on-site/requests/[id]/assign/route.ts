import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { assignEngineerToRequest } from "@/lib/services/onSiteRequest.service";

export const PATCH = withAuth(async (request, token, { params }) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm ID not found in token." }, { status: 400 });
        }
        const { engineerId } = await request.json();
        
        await assignEngineerToRequest(params.id, engineerId, token.firmId, token.id);
        
        return NextResponse.json({ success: true, message: "Engineer assigned successfully." });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ['firmAdmin', 'employee']);