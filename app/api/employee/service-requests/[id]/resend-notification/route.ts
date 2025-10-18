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

        await resendWhatsAppNotification(id, token.firmId, token.id);

        return NextResponse.json({ message: "WhatsApp notification resent successfully." });

    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to resend notification:", err);
        // Provide specific error messages back to the client if safe
        if (errorMessage === "Requester does not have a phone number." || errorMessage.startsWith("Cannot determine appropriate notification")) {
             return NextResponse.json({ error: errorMessage }, { status: 400 });
        }
        return NextResponse.json({ error: "Failed to resend notification.", details: errorMessage }, { status: 500 });
    }
};

export const POST = withAuth(postHandler, ['firmAdmin', 'employee']);