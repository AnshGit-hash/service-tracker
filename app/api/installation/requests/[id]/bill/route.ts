import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { uploadInstallationBill } from "@/lib/services/installation.service";

export const POST = withAuth(async (request, token, { params }) => {
    try {
        const body = await request.json();
        if (!body.billUrl) {
            return NextResponse.json({ error: "billUrl is required — upload the file via /api/upload first." }, { status: 400 });
        }
        const result = await uploadInstallationBill(params.id, token, body.billUrl);
        return NextResponse.json({ success: true, billUrl: result.billUrl });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 400 });
    }
}, ['engineer', 'firmAdmin', 'employee'], 'installation');
