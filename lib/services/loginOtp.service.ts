import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import { sendWhatsAppMessage } from "@/lib/whatsapp-utils";
import { resolveTargetUser } from "@/lib/services/passwordReset.service";
import { createTokenAndUserPayload } from "@/lib/services/login.service";

const OTP_TTL_SECONDS = 600;
// Same brute-force cap as password-reset OTP (passwordReset.service.ts) — a
// 6-digit code is a 1-in-1,000,000 space, so guesses per OTP must be capped.
const MAX_OTP_ATTEMPTS = 5;

export async function sendLoginOtp(identifier: string, selectedUserId?: string) {
    const { db } = await connectToDatabase();
    const resolved = await resolveTargetUser(db, identifier, selectedUserId);

    if ("needsSelection" in resolved && resolved.needsSelection) {
        return { action: "select_user" as const, choices: resolved.choices };
    }

    const user = resolved as any;

    if (user.status !== "active") {
        throw new Error("Your account is inactive. Please contact an administrator.");
    }

    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    const phone = String(user.phone);

    await db.collection("loginOtps").updateOne(
        { userId: user._id },
        {
            $set: {
                userId: user._id,
                phone,
                otp,
                createdAt: new Date(),
                attempts: 0,
            },
        },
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
        throw new Error("Failed to send OTP via WhatsApp. Please try again.");
    }

    return {
        action: "otp_sent" as const,
        message: "OTP sent successfully to your WhatsApp.",
        userId: user._id.toString(),
        phone,
        maskedPhone: phone.length > 4 ? `${"*".repeat(Math.max(0, phone.length - 4))}${phone.slice(-4)}` : "****",
    };
}

export async function verifyLoginOtp(params: { selectedUserId: string; phone: string; otp: string }) {
    const { selectedUserId, phone, otp } = params;

    if (!selectedUserId || !phone || !otp) {
        throw new Error("User, phone, and OTP are required.");
    }
    if (!ObjectId.isValid(selectedUserId)) {
        throw new Error("Invalid user.");
    }

    const { db } = await connectToDatabase();
    const userId = new ObjectId(selectedUserId);

    const user = await db.collection("users").findOne({ _id: userId });
    if (!user) throw new Error("User not found.");
    if (String(user.phone) !== String(phone).trim()) {
        throw new Error("Phone number does not match this account.");
    }
    if (user.status !== "active") {
        throw new Error("Your account is inactive. Please contact an administrator.");
    }

    const otpRecord = await db.collection("loginOtps").findOne({ userId });
    if (!otpRecord) {
        throw new Error("OTP expired or not found. Please request a new one.");
    }
    if (String(otpRecord.otp) !== String(otp).trim()) {
        const attempts = (otpRecord.attempts || 0) + 1;
        if (attempts >= MAX_OTP_ATTEMPTS) {
            await db.collection("loginOtps").deleteOne({ userId });
            throw new Error("Too many incorrect attempts. Please request a new OTP.");
        }
        await db.collection("loginOtps").updateOne({ userId }, { $set: { attempts } });
        throw new Error("Invalid OTP.");
    }

    await db.collection("loginOtps").deleteOne({ userId });

    // A plain self-login — never masterOverride/impersonation, that only ever
    // happens through the password path in login.service.ts.
    return createTokenAndUserPayload(user, db, {});
}
