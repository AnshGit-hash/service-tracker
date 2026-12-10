import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { sendWhatsAppMessage } from "@/lib/whatsapp-utils";
import {
    assertResendCooldown,
    enforceOtpSendLimits,
    enforceUserOtpLimit,
    inactiveAccountError,
    resolveTargetUser,
} from "@/lib/services/passwordReset.service";
import { createTokenAndUserPayload } from "@/lib/services/login.service";
import { checkStoredOtp, generateOtp, otpFailure } from "@/lib/security/otp";
import { enforceRateLimits } from "@/lib/security/rate-limit";
import { issueSelectionToken, readSelectionToken } from "@/lib/security/selection-token";
import { HttpError, maskPhone, requireString } from "@/lib/security/validation";

const OTP_TTL_SECONDS = 600;
// Same brute-force cap as password-reset OTP (passwordReset.service.ts) — a
// 6-digit code is a 1-in-1,000,000 space, so guesses per OTP must be capped.
const MAX_OTP_ATTEMPTS = 5;

export async function sendLoginOtp(identifier: string, selectedUserId: string | undefined, ip: string) {
    await enforceOtpSendLimits("login-otp-send", ip, identifier);
    const { db } = await connectToDatabase();
    const resolved = await resolveTargetUser(db, identifier, selectedUserId, "login-otp");

    if ("needsSelection" in resolved && resolved.needsSelection) {
        return { action: "select_user" as const, choices: resolved.choices };
    }

    const user = resolved as any;
    const inactive = inactiveAccountError(user);
    if (inactive) throw inactive;

    await enforceUserOtpLimit("login-otp-send", user._id.toString());
    assertResendCooldown(await db.collection("loginOtps").findOne({ userId: user._id }));

    const otp = generateOtp();
    const phone = String(user.phone);

    // Same WhatsApp template used for service-closure OTP and password reset.
    const sent = await sendWhatsAppMessage({
        recipient_mobile_number: phone,
        customer_name: user.name || "User",
        messages: [
            {
                kind: "template",
                template: {
                    name: "service_closure_otp",
                    language: "en",
                    components: [
                        {
                            type: "body",
                            parameters: [{ type: "text", text: otp }],
                        },
                        {
                            type: "button",
                            sub_type: "url",
                            index: "0",
                            parameters: [{ type: "text", text: otp }],
                        },
                    ],
                },
            },
        ],
    });

    if (!sent) {
        throw new HttpError("Failed to send OTP via WhatsApp. Please try again.", 502);
    }

    // Saved only after the code actually went out, so a failed resend doesn't invalidate one the user already has.
    await db.collection("loginOtps").updateOne(
        { userId: user._id },
        { $set: { userId: user._id, phone, otp, createdAt: new Date(), attempts: 0 } },
        { upsert: true }
    );

    try {
        await db.collection("loginOtps").createIndex(
            { createdAt: 1 },
            { expireAfterSeconds: OTP_TTL_SECONDS }
        );
    } catch {
        // Index may already exist with different options; ignore
    }

    return {
        action: "otp_sent" as const,
        message: "OTP sent successfully to your WhatsApp.",
        // Opaque token, not the database id: the client hands it back to /login-otp/verify.
        userId: issueSelectionToken(user._id.toString(), "login-otp"),
        maskedPhone: maskPhone(phone),
    };
}

export async function verifyLoginOtp(params: { selectedUserId: unknown; otp: unknown; ip: string; mobileClient?: boolean }) {
    const selectedUserId = requireString(params.selectedUserId, "User", 300);
    const otp = requireString(params.otp, "OTP", 12);

    const userIdText = readSelectionToken(selectedUserId, "login-otp");
    if (!userIdText) throw new HttpError("Invalid user.", 400);

    await enforceRateLimits([
        { scope: "login-otp-verify:ip", subject: params.ip, limit: 40, windowSeconds: 900 },
        { scope: "login-otp-verify:user", subject: userIdText, limit: 15, windowSeconds: 900 },
    ]);

    const { db } = await connectToDatabase();
    const userId = new ObjectId(userIdText);

    const user = await db.collection("users").findOne({ _id: userId });
    if (!user) throw new HttpError("User not found.", 404);
    const inactive = inactiveAccountError(user);
    if (inactive) throw inactive;

    // The code is bound to the account (looked up by userId), so no phone number needs to come back from the client.
    const check = await checkStoredOtp(db.collection("loginOtps"), { userId }, otp, {
        maxAttempts: MAX_OTP_ATTEMPTS,
        ttlSeconds: OTP_TTL_SECONDS,
    });
    if (check !== "ok") {
        const failure = otpFailure(check);
        throw new HttpError(failure.message, failure.status);
    }

    // A plain self-login — never masterOverride/impersonation, that only ever
    // happens through the password path in login.service.ts.
    return createTokenAndUserPayload(user, db, { mobileClient: params.mobileClient });
}
