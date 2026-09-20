import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { recordInstallationItems } from "@/lib/services/installation.service";

export const POST = withAuth(async (request, token, { params }) => {
    try {
        const body = await request.json();
        const result = await recordInstallationItems(params.id, token, body.items);
        return NextResponse.json({ success: true, items: result.items });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 400 });
    }
}, ['engineer', 'firmAdmin', 'employee'], 'installation');
