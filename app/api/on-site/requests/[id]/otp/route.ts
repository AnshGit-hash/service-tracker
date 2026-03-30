import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { generateAndSendClosureOtp } from "@/lib/services/onSiteRequest.service";

export const POST = withAuth(async (request, token, { params }) => {
    try {
        // Trigger the service to generate OTP and send via WhatsApp
        await generateAndSendClosureOtp(params.id, token);
        
        return NextResponse.json({ 
            success: true, 
            message: "OTP generated and sent to customer's WhatsApp." 
        });
    } catch (error: any) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
}, ['engineer', 'firmAdmin', 'employee']);
