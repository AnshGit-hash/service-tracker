import { NextResponse } from "next/server";
import { resetPasswordWithOtp } from "@/lib/services/passwordReset.service";
import { getClientIp } from "@/lib/security/client-ip";
import { errorResponse } from "@/lib/security/http";
import { readJsonObject } from "@/lib/security/validation";

export async function POST(request: Request) {
    try {
        // `phone` may still be sent by older clients; the code is bound to the account, so it is ignored.
        const body = await readJsonObject(request);
        const result = await resetPasswordWithOtp({
            selectedUserId: body.selectedUserId,
            otp: body.otp,
            newPassword: body.newPassword,
            ip: getClientIp(request),
        });
        return NextResponse.json(result);
    } catch (error) {
        return errorResponse(error, "Password reset failed.");
    }
}
