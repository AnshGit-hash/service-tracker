// lib/auth-channels.ts
// How a one-time code (sign-in, password reset, new phone, sign-up) reaches a person (docs/ARCHITECTURE.md P2.11.5).
//   SaaS         : WhatsApp only, exactly as before.
//   Single-firm  : WhatsApp when the install has it set up -> email when SMTP is set up and the person has an address ->
//                  otherwise "ask your administrator". A phone-change code goes to the new number by WhatsApp only.
// A failed WhatsApp send falls through to email in single-firm, so a code is not lost to a Meta outage.
// The code and the recipient are never logged.

import { isSingleFirm } from "@/lib/edition";
import { getEmailConfig, sendEmail } from "@/lib/integrations/email";
import { canSendWithConfig, getWhatsAppConfig } from "@/lib/integrations/whatsapp-config";
import { HttpError } from "@/lib/security/validation";
import { getInstallFirm } from "@/lib/services/singleFirm.service";
import { sendWhatsAppMessage } from "@/lib/whatsapp-utils";

export type AuthCodePurpose = "login" | "password-reset" | "phone-change" | "registration";
export type AuthChannel = "whatsapp" | "email";

/** Who gets the code. `whatsappPhone` is where WhatsApp goes (for a phone change: the NEW number); `email` is the fallback. */
export interface AuthCodeRecipient {
    name?: string | null;
    whatsappPhone: string;
    email?: string | null;
}

export const NO_AUTH_CHANNEL_CODE = "NO_AUTH_CHANNEL";
export const ASK_ADMINISTRATOR_MESSAGE = "We cannot send codes on this server. Ask your administrator.";

const PURPOSE_LINE: Record<AuthCodePurpose, string> = {
    login: "to sign in",
    "password-reset": "to reset your password",
    "phone-change": "to confirm your new phone number",
    registration: "to create your account",
};

/** The error for "no channel could carry the code". Single-firm only. */
export function noAuthChannelError(purpose: AuthCodePurpose): HttpError {
    const message = purpose === "password-reset" ? "Ask your administrator to reset your password."
        : purpose === "phone-change" ? "Ask your administrator to change your phone number."
        : ASK_ADMINISTRATOR_MESSAGE;
    return new HttpError(message, 503, { code: NO_AUTH_CHANNEL_CODE });
}

async function sendByWhatsApp(recipient: AuthCodeRecipient, otp: string): Promise<boolean> {
    return sendWhatsAppMessage({
        recipient_mobile_number: recipient.whatsappPhone,
        customer_name: recipient.name || "User",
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
}

async function sendByEmail(email: string, otp: string, purpose: AuthCodePurpose): Promise<boolean> {
    const firmName = (await getInstallFirm().catch(() => null))?.name ?? "SmartCare";
    return sendEmail({
        to: email,
        subject: `${firmName} verification code`,
        text: `Your ${firmName} code ${PURPOSE_LINE[purpose]} is ${otp}.\n\nIt works for 10 minutes. If you did not ask for it, ignore this email.`,
    });
}

/**
 * Sends [otp] and says which channel carried it. Throws a 502 when the only channel (SaaS: WhatsApp) fails, and a
 * 503 `NO_AUTH_CHANNEL` when a single-firm install has nothing that can reach this person.
 */
export async function sendAuthCode(recipient: AuthCodeRecipient, otp: string, purpose: AuthCodePurpose): Promise<AuthChannel> {
    if (!isSingleFirm()) {
        if (!(await sendByWhatsApp(recipient, otp))) throw new HttpError("Failed to send OTP via WhatsApp. Please try again.", 502);
        return "whatsapp";
    }

    const whatsappReady = canSendWithConfig(await getWhatsAppConfig());
    if (whatsappReady && (await sendByWhatsApp(recipient, otp))) return "whatsapp";

    // A new phone number is a login identity: only a code that reaches that number proves it, so there is no email fallback.
    const email = purpose === "phone-change" ? undefined : recipient.email?.trim();
    if (email && (await getEmailConfig())) {
        if (await sendByEmail(email, otp, purpose)) return "email";
        throw new HttpError("Failed to send the code by email. Please try again.", 502);
    }
    if (whatsappReady) throw new HttpError("Failed to send OTP via WhatsApp. Please try again.", 502);
    throw noAuthChannelError(purpose);
}

/** What the person is told after a code went out. WhatsApp keeps today's wording. */
export function sentMessage(channel: AuthChannel): string {
    return channel === "whatsapp" ? "OTP sent successfully to your WhatsApp." : "OTP sent successfully to your email.";
}
