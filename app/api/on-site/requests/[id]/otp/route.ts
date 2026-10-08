import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { onSiteErrorResponse } from "@/lib/handlers/on-site-flow";
import { generateAndSendClosureOtp } from "@/lib/services/onSiteRequest.service";

export const POST = withAuth(async (request, token, { params }) => {
    try {
        const result = await generateAndSendClosureOtp(params.id, token);

        return NextResponse.json({
            success: true,
            message: "OTP generated and sent to customer's WhatsApp.",
            notificationSent: result.notificationSent,
        });
    } catch (error: any) {
        return onSiteErrorResponse(error);
    }
}, ['engineer', 'firmAdmin', 'employee', 'branchManager'], 'on-site');
