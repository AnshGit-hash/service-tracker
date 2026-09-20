import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { resendWhatsAppNotification } from "@/lib/services/serviceRequest.service";
import { DecodedToken } from "@/lib/models/user.model";

const postHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        if (!token.firmId || !token.id) {
            return NextResponse.json({ error: "User or firm information is missing." }, { status: 403 });
        }
        const { id } = params;

        let targetStatus: string | undefined = undefined;
        try {
            const body = await request.json();
            targetStatus = body.targetStatus;
        } catch (e) {
            // No body provided, will default to latest update
        }

        await resendWhatsAppNotification(id, token.firmId, token.id, targetStatus);

        return NextResponse.json({ message: "WhatsApp notification resent successfully." });

    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to resend notification:", err);
        
        // Provide specific error messages back to the client so the user sees them in the UI toast
        if (
            errorMessage === "Requester does not have a phone number." || 
            errorMessage.startsWith("Cannot determine appropriate notification") ||
            errorMessage.includes("has not been reached") ||
            errorMessage.includes("WhatsApp messages are disabled") // <-- Added this condition
        ) {
             return NextResponse.json({ error: errorMessage }, { status: 400 });
        }
        return NextResponse.json({ error: "Failed to resend notification.", details: errorMessage }, { status: 500 });
    }
};

export const POST = withAuth(postHandler, ['firmAdmin', 'employee'], 'service-requests');