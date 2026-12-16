// lib/integrations/email.ts
// Outbound email over SMTP (nodemailer) for sign-in codes and the settings "Test connection" (docs/ARCHITECTURE.md P2.11.5).
// Settings come from the install's own settings first (single-firm), then `SMTP_*` in the environment. Never logs the
// password, the recipient or a code.

import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import nodemailer from "nodemailer";
import { isSingleFirm } from "@/lib/edition";
import { decryptSecret, readSettings } from "@/lib/integrations/settings-store";
import { licenseState } from "@/lib/license/state";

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

// ---- Founder-hosted copies: no mail server on the Founder's own network --------------------------------------------------
// A Founder-hosted copy runs on the Founder's VPS, next to his database and storage. There the "mail server" a firm types in could
// be one of those (or a cloud metadata address), so the server name must resolve to public addresses only. Self-hosted installs
// are unrestricted: the firm's own mail relay is usually on its own LAN.

/** True when this single-firm install is hosted by the Founder: the license says `hosting: "founder"`, or FOUNDER_HOSTED=true. */
export function isFounderHosted(): boolean {
    if (!isSingleFirm()) return false;
    if (process.env.FOUNDER_HOSTED?.trim().toLowerCase() === "true") return true;
    const state = licenseState();
    return state.kind === "active" && state.license.payload.hosting === "founder";
}

function privateV4(parts: number[]): boolean {
    const [a, b, c] = parts;
    return (
        a === 0 || a === 10 || a === 127 || a >= 224 || // this network, private, loopback, multicast and reserved
        (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
        (a === 169 && b === 254) || // link-local, including the cloud metadata address 169.254.169.254
        (a === 172 && b >= 16 && b <= 31) ||
        (a === 192 && b === 168) ||
        (a === 192 && b === 0 && c === 0) ||
        (a === 198 && (b === 18 || b === 19))
    );
}

/** True for loopback, private, link-local, metadata, unspecified, multicast and reserved addresses (IPv4 and IPv6). */
export function isNonPublicAddress(address: string): boolean {
    const version = isIP(address);
    if (version === 4) return privateV4(address.split(".").map(Number));
    if (version !== 6) return true; // not an address at all: treat as unsafe
    const text = address.toLowerCase();
    const mapped = text.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return privateV4(mapped[1].split(".").map(Number));
    const first = parseInt(text.split(":")[0] || "0", 16);
    return text === "::" || text === "::1" || (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00 || text.startsWith("::ffff:");
}

/** The address to connect to. On a Founder-hosted copy: the first public address of the host, and an error when any of them is not public. */
async function connectAddress(host: string): Promise<string | null> {
    if (!isFounderHosted()) return null;
    const records = isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
    if (records.length === 0 || records.some((record) => isNonPublicAddress(record.address))) {
        throw Object.assign(new Error("the mail server is on a private or local address"), { code: "EPRIVATE" });
    }
    return records[0].address;
}

async function transportFor(config: EmailConfig) {
    const pinned = await connectAddress(config.host); // looked up once, then used as is, so a changing DNS answer cannot redirect it
    return nodemailer.createTransport({
        host: pinned ?? config.host,
        port: config.port,
        secure: config.secure,
        ...(pinned ? { tls: { servername: config.host } } : {}),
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
        await (await transportFor(config)).sendMail({ from: config.from, to: message.to, subject: message.subject, text: message.text });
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
        const transport = await transportFor(config);
        await transport.verify();
        if (!to) return { ok: true, detail: `Connected to ${config.host}. Enter an address to send a test email.` };
        await transport.sendMail({ from: config.from, to, subject: "SmartCare email test", text: "This is a test email from SmartCare. Your email settings work." });
        return { ok: true, detail: "Test email sent. Check the inbox." };
    } catch (error) {
        console.error(`[email] test failed: ${describeEmailError(error)}`);
        return { ok: false, detail: EMAIL_TEST_FAILED };
    }
}
