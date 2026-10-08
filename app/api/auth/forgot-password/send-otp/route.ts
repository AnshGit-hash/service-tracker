import { NextResponse } from "next/server";
import { sendPasswordResetOtp } from "@/lib/services/passwordReset.service";
import { getClientIp } from "@/lib/security/client-ip";
import { errorResponse } from "@/lib/security/http";
import { optionalString, readJsonObject, requireString } from "@/lib/security/validation";

export async function POST(request: Request) {
    try {
        const body = await readJsonObject(request);
        const identifier = requireString(body.identifier, "Identifier", 254).trim();
        const selectedUserId = optionalString(body.selectedUserId, "selectedUserId", 300);

        const result = await sendPasswordResetOtp(identifier, selectedUserId, getClientIp(request));
        return NextResponse.json(result);
    } catch (error) {
        return errorResponse(error, "Failed to send OTP.");
    }
}
