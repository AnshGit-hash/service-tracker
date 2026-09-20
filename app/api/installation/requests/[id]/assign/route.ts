import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { assignEngineersToInstallation } from "@/lib/services/installation.service";

export const POST = withAuth(async (request, token, { params }) => {
    try {
        const body = await request.json();
        const result = await assignEngineersToInstallation(params.id, token, body.engineerIds);
        return NextResponse.json({ success: true, assignedEngineers: result.assignedEngineers });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 400 });
    }
}, ['firmAdmin', 'employee'], 'installation');
