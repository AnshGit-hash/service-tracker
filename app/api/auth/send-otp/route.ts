import { guardPublic } from "@/lib/entitlements/guard-public";
import { type NextRequest, NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/mongodb";
import { sendAuthCode } from "@/lib/auth-channels";
import { getClientIp } from "@/lib/security/client-ip";
import { errorResponse } from "@/lib/security/http";
import { generateOtp } from "@/lib/security/otp";
import { enforceRateLimits } from "@/lib/security/rate-limit";
import { HttpError, isPlausiblePhone, readJsonObject, requireString } from "@/lib/security/validation";
import { phoneKey, phoneMatchFilter } from "@/lib/utils/phone";
import { assertResendCooldown } from "@/lib/services/passwordReset.service";

const REGISTRATION_OTP_TTL_SECONDS = 600;

export async function POST(request: NextRequest) {
    const gate = await guardPublic({ route: "auth/send-otp", method: "POST", gate: "setup-only" });
    if (gate) return gate;
    try {
        const body = await readJsonObject(request);
        const phone = requireString(body.phone, "Phone number", 32).trim();
        if (!isPlausiblePhone(phone)) {
            throw new HttpError("Enter a valid phone number.", 400);
        }

        // Each send is a paid WhatsApp message to a number the caller chose, so cap it per phone and per address.
        await enforceRateLimits([
            { scope: "register-otp:ip", subject: getClientIp(request), limit: 10, windowSeconds: 3600 },
            { scope: "register-otp:phone", subject: phoneKey(phone), limit: 3, windowSeconds: 3600 },
        ]);

        const { db } = await connectToDatabase();

        // 1. Check if user already exists
        const existingUser = await db.collection("users").findOne(phoneMatchFilter(phone));
        if (existingUser) {
            throw new HttpError("This phone number is already registered. Please login.", 409);
        }

        assertResendCooldown(await db.collection("registrationOtps").findOne({ phoneKey: phoneKey(phone) }));

        // 2. Generate 6-digit OTP
        const otp = generateOtp();

        // 3. Send the code. A sign-up has no account yet, so there is no email to fall back to: WhatsApp only, and a
        // single-firm install without WhatsApp answers 503 NO_AUTH_CHANNEL.
        await sendAuthCode({ whatsappPhone: phone }, otp, "registration");

        // 4. Store OTP with Expiry (10 minutes), only once it has actually gone out,
        // so a failed resend doesn't invalidate a code the user already received.
        await db.collection("registrationOtps").updateOne(
            { phoneKey: phoneKey(phone) },
            { $set: { phone, phoneKey: phoneKey(phone), otp, createdAt: new Date(), attempts: 0 } },
            { upsert: true }
        );

        // Ensure index exists for auto-deletion
        await db.collection("registrationOtps").createIndex({ "createdAt": 1 }, { expireAfterSeconds: REGISTRATION_OTP_TTL_SECONDS });

        return NextResponse.json({ message: "OTP sent successfully." });

    } catch (error) {
        return errorResponse(error, "Failed to send OTP.");
    }
}
