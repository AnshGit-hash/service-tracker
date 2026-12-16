// components/auth/otp-message.ts
// Wording for "we sent you a code" and for send failures. On a single-firm install a code can go by email when WhatsApp is not
// set up (API.md L4: success body has `channel: "email"` and `maskedEmail`); with no channel the server answers
// 503 NO_AUTH_CHANNEL with its own text, which is shown as is.

export function otpSentDescription(data: { channel?: unknown; maskedEmail?: unknown } | null | undefined, what: "login" | "verification"): string {
    if (data?.channel === "email") {
        const to = typeof data.maskedEmail === "string" && data.maskedEmail ? ` (${data.maskedEmail})` : "";
        return `Check your email${to} for your ${what} code.`;
    }
    return `Check WhatsApp for your ${what} code.`;
}

/** The server's own sentence when it sent one (NO_AUTH_CHANNEL, setup-code and rate-limit texts), else `fallback`. */
export function serverErrorText(data: { error?: unknown } | null | undefined, fallback: string): string {
    return typeof data?.error === "string" && data.error.trim() ? data.error : fallback;
}
