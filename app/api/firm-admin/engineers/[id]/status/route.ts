import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { updateEngineerStatus } from "@/lib/services/engineer.service";

export const PATCH = withAuth(async (request, token, { params }) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm ID not found in token." }, { status: 400 });
        }
        const { status } = await request.json();
        if (!['active', 'inactive'].includes(status)) {
            return NextResponse.json({ error: "Invalid status." }, { status: 400 });
        }
        
        await updateEngineerStatus(params.id, token.firmId, status);
        return NextResponse.json({ success: true });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ['firmAdmin']);