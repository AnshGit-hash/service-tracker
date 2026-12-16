import { guardPublic } from "@/lib/entitlements/guard-public";
import { NextResponse } from "next/server";
import { isEntitlementError } from "@/lib/entitlements/errors";
import { isMobileClient } from "@/lib/services/login.service";
import { verifyLoginOtp } from "@/lib/services/loginOtp.service";
import { getClientIp } from "@/lib/security/client-ip";
import { errorResponse } from "@/lib/security/http";
import { setSessionCookie } from "@/lib/security/session-cookie";
import { readJsonObject } from "@/lib/security/validation";

export async function POST(request: Request) {
    const gate = await guardPublic({ route: "auth/login-otp/verify", method: "POST", gate: "setup-only" });
    if (gate) return gate;
    try {
        // `phone` may still be sent by older clients; the code is bound to the account, so it is ignored.
        const body = await readJsonObject(request);
        const result = await verifyLoginOtp({
            selectedUserId: body.selectedUserId,
            otp: body.otp,
            ip: getClientIp(request),
            mobileClient: isMobileClient(request),
        });

        const response = NextResponse.json({ user: result.user, token: result.token, ...(result.entitlements ? { entitlements: result.entitlements } : {}) });
        setSessionCookie(response, result.token);
        return response;
    } catch (error) {
        if (isEntitlementError(error)) return NextResponse.json(error.toBody(), { status: error.status });
        return errorResponse(error, "Failed to verify OTP.");
    }
}
