import { ObjectId } from "mongodb";
import { connectToDatabase } from "@/lib/mongodb";
import { sendWhatsAppMessage } from "@/lib/whatsapp-utils";
import { checkStoredOtp, generateOtp, otpFailure } from "@/lib/security/otp";
import { enforceRateLimits } from "@/lib/security/rate-limit";
import { HttpError, isPlausiblePhone, maskPhone } from "@/lib/security/validation";
import { assertResendCooldown } from "@/lib/services/passwordReset.service";
import { localPhoneDigits, phoneKey } from "@/lib/utils/phone";

const OTP_TTL_SECONDS = 600;
const MAX_OTP_ATTEMPTS = 5;

/** True when [a] and [b] are the same number however they are spelled (+91, spaces, dashes, leading 0). */
export function samePhone(a: string, b: string): boolean {
    return localPhoneDigits(a) === localPhoneDigits(b);
}

/**
 * Sends a code to the NEW number a signed-in user wants to switch to. A phone is a login identifier and the key
 * that links a customer to their repairs, so owning it must be proven before it is saved on the account.
 */
export async function sendPhoneChangeOtp(userId: string, rawPhone: string, ip: string) {
    const phone = rawPhone.trim();
    if (!isPlausiblePhone(phone)) throw new HttpError("Enter a valid phone number.", 400);

    await enforceRateLimits([
        { scope: "phone-change:user", subject: userId, limit: 5, windowSeconds: 3600 },
        { scope: "phone-change:phone", subject: phoneKey(phone), limit: 3, windowSeconds: 3600 },
        { scope: "phone-change:ip", subject: ip, limit: 20, windowSeconds: 3600 },
    ]);

    const { db } = await connectToDatabase();
    const user = await db.collection("users").findOne({ _id: new ObjectId(userId) }, { projection: { phone: 1, name: 1 } });
    if (!user) throw new HttpError("User not found.", 404);
    if (user.phone && samePhone(phone, String(user.phone))) {
        throw new HttpError("That is already your phone number.", 400);
    }

    const collection = db.collection("phoneChangeOtps");
    assertResendCooldown(await collection.findOne({ userId: user._id }));

    const otp = generateOtp();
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
                        { type: "body", parameters: [{ type: "text", text: otp }] },
                        { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: otp }] },
                    ],
                },
            },
        ],
    });
    if (!sent) throw new HttpError("Failed to send OTP via WhatsApp. Please try again.", 502);

    await collection.updateOne(
        { userId: user._id },
        { $set: { userId: user._id, phone, phoneKey: phoneKey(phone), otp, createdAt: new Date(), attempts: 0 } },
        { upsert: true }
    );
    await collection.createIndex({ createdAt: 1 }, { expireAfterSeconds: OTP_TTL_SECONDS }).catch(() => undefined);

    return { message: "OTP sent to the new number.", maskedPhone: maskPhone(phone) };
}

/** Consumes the code sent to [phone] for [userId]; throws a 400 (429 when locked) unless it is right. */
export async function verifyPhoneChangeOtp(userId: ObjectId, rawPhone: string, otp: string) {
    const { db } = await connectToDatabase();
    const check = await checkStoredOtp(db.collection("phoneChangeOtps"), { userId, phoneKey: phoneKey(rawPhone) }, otp, {
        maxAttempts: MAX_OTP_ATTEMPTS,
        ttlSeconds: OTP_TTL_SECONDS,
    });
    if (check !== "ok") {
        const failure = otpFailure(check);
        throw new HttpError(failure.message, failure.status, { code: "PHONE_OTP_INVALID" });
    }
}
