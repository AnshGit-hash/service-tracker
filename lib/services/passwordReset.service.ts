import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import bcrypt from "bcryptjs";
import { sendWhatsAppMessage } from "@/lib/whatsapp-utils";

const isEmail = (identifier: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier);
const OTP_TTL_SECONDS = 600;
const MIN_PASSWORD_LENGTH = 6;
// A 6-digit OTP is a 1-in-1,000,000 space; without a cap on wrong guesses,
// it's brute-forceable well within its 10-minute TTL. Capping guesses per
// OTP forces an attacker back to requesting (and needing to intercept) a
// fresh WhatsApp message for every batch of attempts.
const MAX_OTP_ATTEMPTS = 5;

export type PasswordResetUserChoice = {
    id: string;
    name: string;
    email: string;
    firmName: string;
    role: string;
    phone: string;
};

async function enrichUserChoices(db: any, users: any[]): Promise<PasswordResetUserChoice[]> {
    return Promise.all(
        users.map(async (u) => {
            let firmName = "No Firm";
            if (u.firmId) {
                const firm = await db.collection("firms").findOne({ _id: u.firmId });
                if (firm) firmName = firm.name;
            }
            return {
                id: u._id.toString(),
                name: u.name,
                email: u.email || "",
                firmName,
                role: u.role,
                phone: u.phone || "",
            };
        })
    );
}

async function findUsersByIdentifier(db: any, identifier: string) {
    const trimmed = identifier.trim();
    if (!trimmed) return [];

    if (isEmail(trimmed)) {
        const user = await db.collection("users").findOne({ email: trimmed });
        return user ? [user] : [];
    }

    // Phone or username: match phone first, then email-like username as email field
    const byPhone = await db.collection("users").find({ phone: trimmed }).toArray();
    if (byPhone.length > 0) return byPhone;

    const byEmail = await db.collection("users").findOne({ email: trimmed });
    return byEmail ? [byEmail] : [];
}

export async function lookupPasswordResetAccounts(identifier: string) {
    const { db } = await connectToDatabase();
    const users = await findUsersByIdentifier(db, identifier);

    if (users.length === 0) {
        throw new Error("No account found for this identifier.");
    }

    const withPhone = users.filter((u: any) => u.phone);
    if (withPhone.length === 0) {
        throw new Error("This account does not have a phone number for WhatsApp OTP.");
    }

    const choices = await enrichUserChoices(db, withPhone);

    if (choices.length === 1) {
        return { action: "single_user" as const, user: choices[0] };
    }

    return { action: "select_user" as const, choices };
}

export async function resolveTargetUser(db: any, identifier: string, selectedUserId?: string) {
    if (selectedUserId) {
        if (!ObjectId.isValid(selectedUserId)) {
            throw new Error("Invalid user selection.");
        }
        const user = await db.collection("users").findOne({ _id: new ObjectId(selectedUserId) });
        if (!user) throw new Error("Selected user not found.");
        if (!user.phone) throw new Error("This account does not have a phone number for WhatsApp OTP.");
        return user;
    }

    const result = await lookupPasswordResetAccounts(identifier);
    if (result.action === "select_user") {
        return { needsSelection: true as const, choices: result.choices };
    }
    const user = await db.collection("users").findOne({ _id: new ObjectId(result.user.id) });
    if (!user) throw new Error("User not found.");
    return user;
}

export async function sendPasswordResetOtp(identifier: string, selectedUserId?: string) {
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

    await db.collection("passwordResetOtps").updateOne(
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
        await db.collection("passwordResetOtps").createIndex(
            { createdAt: 1 },
            { expireAfterSeconds: OTP_TTL_SECONDS }
        );
    } catch {
        // Index may already exist with different options; ignore
    }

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

export async function resetPasswordWithOtp(params: {
    selectedUserId: string;
    phone: string;
    otp: string;
    newPassword: string;
}) {
    const { selectedUserId, phone, otp, newPassword } = params;

    if (!selectedUserId || !phone || !otp || !newPassword) {
        throw new Error("User, phone, OTP, and new password are required.");
    }
    if (!ObjectId.isValid(selectedUserId)) {
        throw new Error("Invalid user.");
    }
    if (newPassword.trim().length < MIN_PASSWORD_LENGTH) {
        throw new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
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

    const otpRecord = await db.collection("passwordResetOtps").findOne({ userId });
    if (!otpRecord) {
        throw new Error("OTP expired or not found. Please request a new one.");
    }
    if (String(otpRecord.otp) !== String(otp).trim()) {
        const attempts = (otpRecord.attempts || 0) + 1;
        if (attempts >= MAX_OTP_ATTEMPTS) {
            // Invalidate the OTP outright rather than soft-locking with a timer —
            // the attacker gets nothing left to guess against, and a legitimate
            // user just requests a fresh one.
            await db.collection("passwordResetOtps").deleteOne({ userId });
            throw new Error("Too many incorrect attempts. Please request a new OTP.");
        }
        await db.collection("passwordResetOtps").updateOne({ userId }, { $set: { attempts } });
        throw new Error("Invalid OTP.");
    }

    const hashedPassword = await bcrypt.hash(newPassword.trim(), 10);
    await db.collection("users").updateOne(
        { _id: userId },
        { $set: { password: hashedPassword, updatedAt: new Date() } }
    );
    await db.collection("passwordResetOtps").deleteOne({ userId });

    return { message: "Password updated successfully. You can now sign in." };
}

export async function searchUsersForMasterAdmin(query: string, limit = 25) {
    const { db } = await connectToDatabase();
    const q = query.trim();

    const filter: any = q
        ? {
              $or: [
                  { name: { $regex: q, $options: "i" } },
                  { email: { $regex: q, $options: "i" } },
                  { phone: { $regex: q, $options: "i" } },
                  { role: { $regex: q, $options: "i" } },
              ],
          }
        : {};

    const users = await db
        .collection("users")
        .find(filter)
        .project({ password: 0 })
        .sort({ createdAt: -1 })
        .limit(limit)
        .toArray();

    return Promise.all(
        users.map(async (u: any) => {
            let firmName: string | null = null;
            if (u.firmId) {
                const firm = await db.collection("firms").findOne({ _id: u.firmId });
                if (firm) firmName = firm.name;
            }
            return {
                id: u._id.toString(),
                name: u.name,
                email: u.email || "",
                phone: u.phone || "",
                role: u.role,
                status: u.status,
                firmName,
            };
        })
    );
}

export async function updateAnyUserPassword(userId: string, password: string) {
    if (!ObjectId.isValid(userId)) {
        throw new Error("Invalid user ID.");
    }
    if (!password || password.trim().length < MIN_PASSWORD_LENGTH) {
        throw new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
    }

    const { db } = await connectToDatabase();
    const hashedPassword = await bcrypt.hash(password.trim(), 10);
    const result = await db.collection("users").updateOne(
        { _id: new ObjectId(userId) },
        { $set: { password: hashedPassword, updatedAt: new Date() } }
    );

    if (result.matchedCount === 0) {
        throw new Error("User not found.");
    }

    return { message: "Password updated successfully." };
}
