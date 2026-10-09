import crypto from "crypto";

/**
 * Opaque, short-lived stand-in for a user id in the unauthenticated login-OTP / forgot-password flows.
 * It is encrypted (AES-256-GCM, key derived from JWT_SECRET_KEY), so whoever merely typed an email or phone
 * number learns nothing about the real account id, and it can't be forged or edited. It is bound to a purpose
 * so a token issued for "login-otp" cannot be replayed against "password-reset".
 */
export type SelectionPurpose = "login-otp" | "password-reset";

const TTL_SECONDS = 30 * 60;

function key(): Buffer {
    const secret = process.env.JWT_SECRET_KEY;
    if (!secret) throw new Error("JWT_SECRET_KEY is not set in environment variables");
    return crypto.createHash("sha256").update(`selection-token:${secret}`).digest();
}

export function issueSelectionToken(userId: string, purpose: SelectionPurpose): string {
    const expires = Math.floor(Date.now() / 1000) + TTL_SECONDS;
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
    const encrypted = Buffer.concat([cipher.update(`${userId}.${purpose}.${expires}`, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64url");
}

/** Returns the user id inside [token], or null when it is malformed, forged, expired or for another purpose. */
export function readSelectionToken(token: unknown, purpose: SelectionPurpose): string | null {
    if (typeof token !== "string" || token.length > 300) return null;
    let payload: string;
    try {
        const raw = Buffer.from(token, "base64url");
        if (raw.length < 12 + 16 + 1) return null;
        const decipher = crypto.createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12));
        decipher.setAuthTag(raw.subarray(12, 28));
        payload = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
    } catch {
        return null;
    }

    const [userId, tokenPurpose, expires] = payload.split(".");
    if (tokenPurpose !== purpose || !/^[a-f0-9]{24}$/i.test(userId ?? "")) return null;
    if (Number(expires) < Math.floor(Date.now() / 1000)) return null;
    return userId;
}
