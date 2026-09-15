import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { completeInstallation } from "@/lib/services/installation.service";

export const POST = withAuth(async (request, token, { params }) => {
    try {
        const body = await request.json().catch(() => ({}));
        const result = await completeInstallation(params.id, token, body?.installationDate);
        return NextResponse.json({ success: true, installationDate: result.installationDate });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 400 });
    }
}, ['engineer', 'firmAdmin', 'employee'], 'installation');
