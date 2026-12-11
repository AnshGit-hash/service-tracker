// lib/integrations/email.ts
// Outbound email over SMTP (nodemailer) for sign-in codes and the settings "Test connection" (docs/ARCHITECTURE.md P2.11.5).
// Settings come from the install's own settings first (single-firm), then `SMTP_*` in the environment. Never logs the
// password, the recipient or a code.

import nodemailer from "nodemailer";
import { isSingleFirm } from "@/lib/edition";
import { decryptSecret, readSettings } from "@/lib/integrations/settings-store";

export interface EmailConfig {
    host: string;
    port: number;
    secure: boolean;
    user: string | null;
    password: string | null;
    from: string;
    source: "settings" | "env";
}

const CONNECTION_TIMEOUT_MS = 10_000;

function envConfig(): EmailConfig | null {
    const host = process.env.SMTP_HOST?.trim();
    const from = process.env.SMTP_FROM?.trim();
    if (!host || !from) return null;
    const port = Number(process.env.SMTP_PORT) || 587;
    return { host, port, secure: port === 465, user: process.env.SMTP_USER || null, password: process.env.SMTP_PASSWORD || null, from, source: "env" };
}

/** The mail settings in force, or `null` when email is not set up. */
export async function getEmailConfig(): Promise<EmailConfig | null> {
    if (isSingleFirm()) {
        const stored = (await readSettings()).email;
        if (stored?.host && stored.from) {
            const port = stored.port ?? 587;
            return {
                host: stored.host,
                port,
                secure: stored.secure ?? port === 465,
                user: stored.user ?? null,
                password: decryptSecret(stored.password),
                from: stored.from,
                source: "settings",
            };
        }
    }
    return envConfig();
}

function transportFor(config: EmailConfig) {
    return nodemailer.createTransport({
        host: config.host,
        port: config.port,
        secure: config.secure,
        ...(config.user ? { auth: { user: config.user, pass: config.password ?? "" } } : {}),
        connectionTimeout: CONNECTION_TIMEOUT_MS,
        greetingTimeout: CONNECTION_TIMEOUT_MS,
        socketTimeout: CONNECTION_TIMEOUT_MS,
    });
}

export interface OutgoingEmail {
    to: string;
    subject: string;
    text: string;
}

/** Sends one email. Returns false (never throws) when email is not set up or the server refuses. */
export async function sendEmail(message: OutgoingEmail): Promise<boolean> {
    const config = await getEmailConfig();
    if (!config) return false;
    try {
        await transportFor(config).sendMail({ from: config.from, to: message.to, subject: message.subject, text: message.text });
        return true;
    } catch (error) {
        console.error(`[email] send failed: ${describeEmailError(error)}`);
        return false;
    }
}

/** One message for every failure, so a test cannot be used to tell an open port from a closed one (or a bad login from a bad host). */
export const EMAIL_TEST_FAILED = "Could not connect to the mail server";

/** What is logged for a failed send: the error code only, so it can never carry a password or an address. */
export function describeEmailError(error: unknown): string {
    const code = String((error as { code?: unknown } | null)?.code ?? "");
    return code ? `The mail server returned an error (${code}).` : "The mail server returned an error.";
}

/** Checks the connection and login; sends a test message when `to` is given. */
export async function testEmail(to?: string): Promise<{ ok: boolean; detail: string }> {
    const config = await getEmailConfig();
    if (!config) return { ok: false, detail: "Email is not set up yet. Save the mail server details first." };
    try {
        const transport = transportFor(config);
        await transport.verify();
        if (!to) return { ok: true, detail: `Connected to ${config.host}. Enter an address to send a test email.` };
        await transport.sendMail({ from: config.from, to, subject: "SmartCare email test", text: "This is a test email from SmartCare. Your email settings work." });
        return { ok: true, detail: "Test email sent. Check the inbox." };
    } catch (error) {
        console.error(`[email] test failed: ${describeEmailError(error)}`);
        return { ok: false, detail: EMAIL_TEST_FAILED };
    }
}
