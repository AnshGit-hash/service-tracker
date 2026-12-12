import { connectToDatabase } from "@/lib/mongodb";
import { ObjectId } from "mongodb";
import bcrypt from "bcryptjs";
import { sendAuthCode, sentMessage } from "@/lib/auth-channels";
import { checkStoredOtp, generateOtp, otpFailure } from "@/lib/security/otp";
import { enforceRateLimits } from "@/lib/security/rate-limit";
import { issueSelectionToken, readSelectionToken, type SelectionPurpose } from "@/lib/security/selection-token";
import { identifierKey } from "@/lib/utils/phone";
import { isFirmAdminRole } from "@/lib/auth/roles";
import { isSingleFirm } from "@/lib/edition";
import { assertStrongPassword } from "@/lib/services/owner.service";
import { HttpError, maskEmail, maskName, maskPhone, requireString } from "@/lib/security/validation";

const isEmail = (identifier: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identifier);
const OTP_TTL_SECONDS = 600;
const MIN_PASSWORD_LENGTH = 6;

/** On a single-firm install the owner and firm admins need the stronger password (12+ characters, letters and digits). */
const needsStrongPassword = (user: Record<string, unknown>) => isSingleFirm() && isFirmAdminRole(user.role as string);
const MAX_PASSWORD_LENGTH = 200;
/** A new code can't be requested sooner than this after the last one (also stops resends resetting the guess counter). */
export const OTP_RESEND_COOLDOWN_SECONDS = 60;
// A 6-digit OTP is a 1-in-1,000,000 space; without a cap on wrong guesses,
// it's brute-forceable well within its 10-minute TTL. Capping guesses per
// OTP forces an attacker back to requesting (and needing to intercept) a
// fresh WhatsApp message for every batch of attempts.
const MAX_OTP_ATTEMPTS = 5;

/**
 * An account as shown to someone who has only typed an email or phone number: masked, with an opaque `id`
 * (a signed, expiring selection token, not the database id) that the send-otp / verify / reset calls accept.
 */
export type PasswordResetUserChoice = {
    id: string;
    name: string;
    email: string;
    firmName: string;
};

async function enrichUserChoices(db: any, users: any[], purpose: SelectionPurpose): Promise<PasswordResetUserChoice[]> {
    return Promise.all(
        users.map(async (u) => {
            let firmName = "No Firm";
            if (u.firmId) {
                const firm = await db.collection("firms").findOne({ _id: u.firmId });
                if (firm) firmName = firm.name;
            }
            return {
                id: issueSelectionToken(u._id.toString(), purpose),
                name: maskName(u.name || ""),
                email: u.email ? maskEmail(u.email) : "",
                firmName,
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

export async function lookupPasswordResetAccounts(identifier: string, purpose: SelectionPurpose = "password-reset") {
    const { db } = await connectToDatabase();
    const users = await findUsersByIdentifier(db, identifier);

    if (users.length === 0) {
        throw new HttpError("No account found for this identifier.", 404);
    }

    const withPhone = users.filter((u: any) => u.phone);
    if (withPhone.length === 0) {
        throw new HttpError("This account does not have a phone number for WhatsApp OTP.", 400);
    }

    const choices = await enrichUserChoices(db, withPhone, purpose);

    if (choices.length === 1) {
        return { action: "single_user" as const, user: choices[0] };
    }

    return { action: "select_user" as const, choices };
}

/**
 * The account an OTP should go to. When the caller names one (`selectedUserId`, an opaque token from a previous
 * lookup) it must also be one of the accounts the typed identifier actually matches, so the identifier and the
 * target can't be mixed and match-checked separately.
 */
export async function resolveTargetUser(db: any, identifier: string, selectedUserId: string | undefined, purpose: SelectionPurpose) {
    if (selectedUserId) {
        const userId = readSelectionToken(selectedUserId, purpose);
        if (!userId) throw new HttpError("Invalid user selection.", 400);
        const matches = await findUsersByIdentifier(db, identifier);
        const user = matches.find((u: any) => u._id.toString() === userId);
        if (!user) throw new HttpError("Invalid user selection.", 400);
        if (!user.phone) throw new HttpError("This account does not have a phone number for WhatsApp OTP.", 400);
        return user;
    }

    const result = await lookupPasswordResetAccounts(identifier, purpose);
    if (result.action === "select_user") {
        return { needsSelection: true as const, choices: result.choices };
    }
    const userId = readSelectionToken(result.user.id, purpose);
    const user = userId ? await db.collection("users").findOne({ _id: new ObjectId(userId) }) : null;
    if (!user) throw new HttpError("User not found.", 404);
    return user;
}

/** Why a user may not receive / use an OTP right now; null when they may. */
export function inactiveAccountError(user: Record<string, any>): HttpError | null {
    if (user.status === "active") return null;
    if (user.status === "pending") return new HttpError("Your registration is awaiting approval.", 403);
    return new HttpError("Your account is inactive. Please contact an administrator.", 403);
}

/** Per-IP and per-typed-identifier cap shared by every unauthenticated "send me a WhatsApp code" endpoint. */
export async function enforceOtpSendLimits(scope: string, ip: string, identifier: string) {
    await enforceRateLimits([
        { scope: `${scope}:ip`, subject: ip, limit: 20, windowSeconds: 3600 },
        { scope: `${scope}:identifier`, subject: identifierKey(identifier), limit: 6, windowSeconds: 3600 },
    ]);
}

/** Per-account cap, applied once the target account is known: one person cannot be spammed with codes. */
export async function enforceUserOtpLimit(scope: string, userId: string) {
    await enforceRateLimits([{ scope: `${scope}:user`, subject: userId, limit: 5, windowSeconds: 3600 }]);
}

/** Throws a 429 when the last code for [record] went out less than the cooldown ago. */
export function assertResendCooldown(record: Record<string, any> | null) {
    if (!record?.createdAt) return;
    const elapsed = Math.floor((Date.now() - new Date(record.createdAt).getTime()) / 1000);
    if (elapsed < OTP_RESEND_COOLDOWN_SECONDS) {
        const wait = OTP_RESEND_COOLDOWN_SECONDS - elapsed;
        throw new HttpError(`Please wait ${wait} seconds before requesting another code.`, 429, { retryAfterSeconds: wait });
    }
}

export async function sendPasswordResetOtp(identifier: string, selectedUserId: string | undefined, ip: string) {
    await enforceOtpSendLimits("forgot-send", ip, identifier);
    const { db } = await connectToDatabase();
    const resolved = await resolveTargetUser(db, identifier, selectedUserId, "password-reset");

    if ("needsSelection" in resolved && resolved.needsSelection) {
        return { action: "select_user" as const, choices: resolved.choices };
    }

    const user = resolved as any;
    const inactive = inactiveAccountError(user);
    if (inactive) throw inactive;

    await enforceUserOtpLimit("forgot-send", user._id.toString());
    assertResendCooldown(await db.collection("passwordResetOtps").findOne({ userId: user._id }));

    const otp = generateOtp();
    const phone = String(user.phone);

    const channel = await sendAuthCode({ name: user.name, whatsappPhone: phone, email: user.email }, otp, "password-reset");

    // Saved only after the code actually went out, so a failed resend doesn't invalidate one the user already has.
    await db.collection("passwordResetOtps").updateOne(
        { userId: user._id },
        { $set: { userId: user._id, phone, otp, createdAt: new Date(), attempts: 0 } },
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

    return {
        action: "otp_sent" as const,
        message: sentMessage(channel),
        // Opaque token, not the database id: the client hands it back to the reset call.
        userId: issueSelectionToken(user._id.toString(), "password-reset"),
        maskedPhone: maskPhone(phone),
        ...(channel === "email" ? { channel, maskedEmail: maskEmail(String(user.email)) } : {}),
    };
}

export async function resetPasswordWithOtp(params: {
    selectedUserId: unknown;
    otp: unknown;
    newPassword: unknown;
    ip: string;
}) {
    const selectedUserId = requireString(params.selectedUserId, "User", 300);
    const otp = requireString(params.otp, "OTP", 12);
    const newPassword = requireString(params.newPassword, "New password", MAX_PASSWORD_LENGTH);

    if (newPassword.trim().length < MIN_PASSWORD_LENGTH) {
        throw new HttpError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`, 400);
    }
    const userIdText = readSelectionToken(selectedUserId, "password-reset");
    if (!userIdText) throw new HttpError("Invalid user.", 400);

    await enforceRateLimits([
        { scope: "forgot-reset:ip", subject: params.ip, limit: 40, windowSeconds: 900 },
        { scope: "forgot-reset:user", subject: userIdText, limit: 15, windowSeconds: 900 },
    ]);

    const { db } = await connectToDatabase();
    const userId = new ObjectId(userIdText);

    const user = await db.collection("users").findOne({ _id: userId });
    if (!user) throw new HttpError("User not found.", 404);
    const inactive = inactiveAccountError(user);
    if (inactive) throw inactive;
    if (needsStrongPassword(user)) assertStrongPassword(newPassword.trim());

    // The code is bound to the account (looked up by userId), so no phone number needs to come back from the client.
    const check = await checkStoredOtp(db.collection("passwordResetOtps"), { userId }, otp, {
        maxAttempts: MAX_OTP_ATTEMPTS,
        ttlSeconds: OTP_TTL_SECONDS,
    });
    if (check !== "ok") {
        const failure = otpFailure(check);
        throw new HttpError(failure.message, failure.status);
    }

    const hashedPassword = await bcrypt.hash(newPassword.trim(), 10);
    await db.collection("users").updateOne(
        { _id: userId },
        // The person just chose this password themselves, so a temporary-password flag (T-174) no longer applies.
        { $set: { password: hashedPassword, mustChangePassword: false, updatedAt: new Date() } }
    );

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
    const target = await db.collection("users").findOne({ _id: new ObjectId(userId) }, { projection: { role: 1 } });
    if (target && needsStrongPassword(target)) assertStrongPassword(password.trim());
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
