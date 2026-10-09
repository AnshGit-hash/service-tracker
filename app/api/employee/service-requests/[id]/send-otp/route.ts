// app/api/employee/service-requests/[id]/send-otp/route.ts
import { type NextRequest, NextResponse } from "next/server";
import { withAuth } from "@/lib/handlers/api-handler";
import { generateAndSendOtp } from "@/lib/services/serviceRequest.service";
import { DecodedToken } from "@/lib/models/user.model";
import { errorResponse } from "@/lib/security/http";
import { asString, readJsonObject } from "@/lib/security/validation";

const postHandler = async (request: NextRequest, token: DecodedToken, { params }: { params: { id: string } }) => {
    try {
        if (!token.firmId || !token.id) {
            return NextResponse.json({ error: "User or firm information is missing." }, { status: 403 });
        }
        const { id } = params; // This is the serviceId
        const { serialNumbers } = await readJsonObject(request);

        if (!Array.isArray(serialNumbers) || serialNumbers.length === 0 || serialNumbers.length > 200 || !serialNumbers.every((s) => asString(s, 120) !== null)) {
            return NextResponse.json({ error: "An array of one or more serial numbers is required." }, { status: 400 });
        }

        await generateAndSendOtp(id, token.firmId, serialNumbers);

        return NextResponse.json({ message: "OTP sent successfully." });

    } catch (err) {
        return errorResponse(err, "Failed to send OTP.");
    }
};

export const POST = withAuth(postHandler, ['firmAdmin', 'employee'], 'service-requests');
