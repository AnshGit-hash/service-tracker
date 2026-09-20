import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { createInstallation, getInstallationsForActor } from "@/lib/services/installation.service";

export const GET = withAuth(async (request, token) => {
    try {
        const installations = await getInstallationsForActor(token);
        return NextResponse.json(installations);
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ['firmAdmin', 'employee', 'engineer'], 'installation');

export const POST = withAuth(async (request, token) => {
    try {
        const body = await request.json();
        const result = await createInstallation(token, body);
        return NextResponse.json({ success: true, id: result.id, installationCode: result.installationCode });
    } catch (error: any) {
        const message = error.message || "Failed to create installation.";
        const status = message.includes("required") ? 400 : 500;
        return NextResponse.json({ error: message }, { status });
    }
}, ['firmAdmin', 'employee'], 'installation');
