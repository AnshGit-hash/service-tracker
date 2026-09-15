import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { recordInstallationPayment } from "@/lib/services/installation.service";

export const POST = withAuth(async (request, token, { params }) => {
    try {
        const body = await request.json();
        const result = await recordInstallationPayment(params.id, token, {
            amount: body.amount,
            paymentMode: body.paymentMode,
            paymentReference: body.paymentReference,
            notes: body.notes,
        });
        return NextResponse.json({ success: true, payment: result.payment, totalCollected: result.totalCollected });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 400 });
    }
}, ['engineer', 'firmAdmin', 'employee'], 'installation');
