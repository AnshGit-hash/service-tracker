// app/api/employee/service-requests/[id]/send-otp/route.ts
import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { generateAndSendOtp } from "@/lib/services/serviceRequest.service";
import { DecodedToken } from "@/lib/models/user.model";

const postHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        if (!token.firmId || !token.id) {
            return NextResponse.json({ error: "User or firm information is missing." }, { status: 403 });
        }
        const { id } = params; // This is the serviceId
        const { serialNumbers } = await request.json();

        if (!serialNumbers || !Array.isArray(serialNumbers) || serialNumbers.length === 0) {
            return NextResponse.json({ error: "An array of one or more serial numbers is required." }, { status: 400 });
        }

        await generateAndSendOtp(id, token.firmId, serialNumbers);

        return NextResponse.json({ message: "OTP sent successfully." });

    } catch (err) {
        const errorMessage = err instanceof Error ? err.message : "An unknown error occurred";
        console.error("Failed to send OTP:", err);
        // Return specific user-facing errors
        if (errorMessage.includes("does not have a phone number") || errorMessage.includes("Contact not found")) {
             return NextResponse.json({ error: errorMessage }, { status: 400 });
        }
        if (errorMessage.includes("via WhatsApp")) {
            return NextResponse.json({ error: errorMessage }, { status: 502 });
        }
        return NextResponse.json({ error: "Failed to send OTP.", details: errorMessage }, { status: 500 });
    }
};

export const POST = withAuth(postHandler, ['firmAdmin', 'employee'], 'service-requests');