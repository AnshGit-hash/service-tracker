import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { recordServiceRequestPayment } from "@/lib/services/serviceRequest.service";

export const POST = withAuth(async (request: NextRequest, token, { params }) => {
    try {
        if (!token.firmId) {
            return NextResponse.json({ error: "Firm context missing." }, { status: 403 });
        }
        const body = await request.json();
        const result = await recordServiceRequestPayment(
            params.id,
            token.firmId,
            token.id,
            {
                amount: body.amount,
                paymentMode: body.paymentMode,
                paymentReference: body.paymentReference,
                notes: body.notes,
            }
        );
        return NextResponse.json({
            message: "Payment recorded successfully.",
            ...result,
        });
    } catch (error: any) {
        return NextResponse.json(
            { error: error.message || "Failed to record payment." },
            { status: 400 }
        );
    }
}, ["firmAdmin", "employee"], "service-requests");
