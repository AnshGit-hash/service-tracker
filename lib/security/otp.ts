import crypto from "crypto";

/** A 6-digit one-time code from a cryptographically secure source (Math.random is predictable). */
export function generateOtp(): string {
    return crypto.randomInt(100000, 1000000).toString();
}

/** Constant-time comparison of two codes so response timing doesn't reveal how many digits matched. */
export function otpMatches(expected: unknown, provided: unknown): boolean {
    const a = Buffer.from(String(expected ?? ""));
    const b = Buffer.from(String(provided ?? "").trim());
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export type OtpCheck = "ok" | "missing" | "invalid" | "locked";

/**
 * Checks a stored one-time code. The attempt is counted atomically BEFORE the comparison, so parallel
 * guesses cannot get more than `maxAttempts` tries between them, and a code that matches is consumed
 * exactly once (a second parallel submission of the right code fails).
 *
 * `collection` is any Mongo collection whose documents hold `otp`, `createdAt` and `attempts`.
 */
export async function checkStoredOtp(
    collection: import("mongodb").Collection<any>,
    filter: Record<string, unknown>,
    provided: unknown,
    options: { maxAttempts: number; ttlSeconds: number }
): Promise<OtpCheck> {
    const record = await collection.findOneAndUpdate(filter, { $inc: { attempts: 1 } }, { returnDocument: "after" });
    if (!record) return "missing";

    const ageMs = Date.now() - new Date(record.createdAt).getTime();
    if (ageMs > options.ttlSeconds * 1000) {
        await collection.deleteOne({ _id: record._id });
        return "missing";
    }
    if (record.attempts > options.maxAttempts) {
        await collection.deleteOne({ _id: record._id });
        return "locked";
    }
    if (!otpMatches(record.otp, provided)) {
        if (record.attempts >= options.maxAttempts) {
            await collection.deleteOne({ _id: record._id });
            return "locked";
        }
        return "invalid";
    }
    const consumed = await collection.deleteOne({ _id: record._id });
    return consumed.deletedCount === 1 ? "ok" : "missing";
}

/** The user-facing message and HTTP status for a failed [checkStoredOtp]. */
export function otpFailure(check: Exclude<OtpCheck, "ok">): { message: string; status: number } {
    switch (check) {
        case "missing":
            return { message: "OTP expired or not found. Please request a new one.", status: 400 };
        case "locked":
            return { message: "Too many incorrect attempts. Please request a new OTP.", status: 429 };
        default:
            return { message: "Invalid OTP.", status: 400 };
    }
}
