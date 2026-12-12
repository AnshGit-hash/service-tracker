import { type NextRequest, NextResponse } from "next/server";
import { assertCustomerRegistrationAllowed, handleRegistration } from "@/lib/services/register.service";
import { connectToDatabase } from "@/lib/mongodb";
import { getMasterAdminId } from "@/lib/security/caller";
import { getClientIp } from "@/lib/security/client-ip";
import { errorResponse } from "@/lib/security/http";
import { checkStoredOtp, otpFailure } from "@/lib/security/otp";
import { enforceRateLimits } from "@/lib/security/rate-limit";
import { phoneKey } from "@/lib/utils/phone";
import { isSingleFirm } from "@/lib/edition";
import { guardPublic } from "@/lib/entitlements/guard-public";
import { editionNotAvailable, getInstallFirm } from "@/lib/services/singleFirm.service";
import { HttpError, optionalString, readJsonObject, requireString } from "@/lib/security/validation";

const REGISTRATION_OTP_TTL_SECONDS = 600;
const REGISTRATION_OTP_MAX_ATTEMPTS = 5;

async function verifyCustomerOtp(body: Record<string, unknown>) {
    const phone = requireString(body.phone, "Phone", 32);
    const otp = optionalString(body.otp, "OTP", 12);
    if (!otp) throw new HttpError("OTP is required for verification.", 400);

    const { db } = await connectToDatabase();
    const check = await checkStoredOtp(db.collection("registrationOtps"), { phoneKey: phoneKey(phone) }, otp, {
        maxAttempts: REGISTRATION_OTP_MAX_ATTEMPTS,
        ttlSeconds: REGISTRATION_OTP_TTL_SECONDS,
    });
    if (check !== "ok") {
        const failure = otpFailure(check);
        throw new HttpError(failure.message === "Invalid OTP." ? "Invalid OTP code." : failure.message, failure.status);
    }
}

export async function POST(request: NextRequest) {
    const gate = await guardPublic({ route: "auth/register", method: "POST", gate: "full", headers: request.headers });
    if (gate) return gate;
    try {
        const body = await readJsonObject(request);
        // The OTP was stored under the trimmed number (send-otp), so look it up and save the user the same way.
        if (typeof body.phone === "string") body.phone = body.phone.trim();
        const role = optionalString(body.role, "Role", 40);
        if (isSingleFirm() && role !== "customer") throw editionNotAvailable();

        // Public sign-up is for customers (phone verified by OTP) and for firm / service-center requests, which are
        // stored 'pending' until a master admin approves them. A signed-in master admin gets the full, immediate flow.
        const masterAdminId = await getMasterAdminId(request);
        const privileged = masterAdminId !== null;

        if (!privileged) {
            await enforceRateLimits(
                [{ scope: "register:ip", subject: getClientIp(request), limit: role === "customer" ? 15 : 5, windowSeconds: 3600 }],
                "Too many registration attempts. Please try again later."
            );
        }

        if (role === "customer") {
            // Single-firm customer sign-up exists only while the firm has the customer portal (M2).
            if (isSingleFirm()) {
                const refusal = await guardPublic({ firmId: (await getInstallFirm())?._id.toString(), route: "auth/register", method: "POST", module: "customer-portal", gate: "none" });
                if (refusal) return refusal;
            }
            await assertCustomerRegistrationAllowed(body);
            await verifyCustomerOtp(body);
        }

        const result = await handleRegistration(body, { privileged });
        return NextResponse.json(result, { status: 201 });
    } catch (error) {
        return errorResponse(error, "An internal server error occurred.");
    }
}
