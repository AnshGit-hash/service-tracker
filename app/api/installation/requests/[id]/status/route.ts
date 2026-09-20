import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { updateInstallationStatus } from "@/lib/services/installation.service";
import { InstallationStatus } from "@/lib/models/installation.model";

export const POST = withAuth(async (request, token, { params }) => {
    try {
        const body = await request.json();
        if (!body.status) {
            return NextResponse.json({ error: "Status is required." }, { status: 400 });
        }
        await updateInstallationStatus(params.id, token, body.status as InstallationStatus, body.notes);
        return NextResponse.json({ success: true });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 400 });
    }
}, ['engineer', 'firmAdmin', 'employee'], 'installation');
