// lib/integrations/settings-store.ts
// Per-install integration settings (docs/ARCHITECTURE.md P2.11.3, P2.15 item 8): the `installSettings` collection, one document
// `_id: "integrations"`. Secrets are AES-256-GCM encrypted with SETTINGS_ENCRYPTION_KEY and are only ever decrypted inside
// this process, to use them. Nothing here returns a secret to an API caller. Single-firm only: SaaS keeps reading the environment.

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { ClientSession } from "mongodb";
import { isSingleFirm } from "@/lib/edition";
import { connectToDatabase } from "@/lib/mongodb";
import { HttpError } from "@/lib/security/validation";

export const SETTINGS_KEY_MISSING_CODE = "SETTINGS_KEY_MISSING";
export const SETTINGS_KEY_INVALID_CODE = "SETTINGS_KEY_INVALID";

const COLLECTION = "installSettings";
const DOC_ID = "integrations";
const CIPHER_VERSION = "v1";
const CACHE_TTL_MS = 5_000;

/** An encrypted secret. `last4` is the only readable part, kept for "token ending ...1234" in the UI. */
export interface StoredSecret {
    enc: string;
    last4: string;
}

export interface TemplateMapEntry {
    name: string;
    language: string;
}

export interface WhatsAppSettings {
    phoneNumberId?: string;
    businessAccountId?: string;
    accessToken?: StoredSecret;
    appSecret?: StoredSecret;
    verifyToken?: StoredSecret;
}

export interface EmailSettings {
    host?: string;
    port?: number;
    secure?: boolean;
    user?: string;
    from?: string;
    password?: StoredSecret;
}

export interface InstallSettings {
    whatsapp?: WhatsAppSettings;
    email?: EmailSettings;
    templateMap?: Record<string, TemplateMapEntry>;
    branding?: { firmName?: string; logoUrl?: string | null };
    tally?: { collections: string[] | "all" };
}

export type SettingsSection = keyof InstallSettings;

let cache: { at: number; doc: InstallSettings } | null = null;

export function invalidateSettingsCache(): void {
    cache = null;
}

// ---- encryption -------------------------------------------------------------------------------------------------

/** The 32-byte key from the environment: base64 (the installer's format) or 64 hex characters. `null` when unset. */
function readKey(): Buffer | null {
    const raw = process.env.SETTINGS_ENCRYPTION_KEY?.trim();
    if (!raw) return null;
    const key = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
    if (key.length !== 32) {
        throw new HttpError("SETTINGS_ENCRYPTION_KEY must be 32 random bytes (base64 or 64 hex characters).", 500, { code: SETTINGS_KEY_INVALID_CODE });
    }
    return key;
}

/** True when secrets can be saved and read on this server. */
export function isEncryptionAvailable(): boolean {
    try {
        return readKey() !== null;
    } catch {
        return false;
    }
}

function requireKey(): Buffer {
    const key = readKey();
    if (!key) {
        throw new HttpError(
            "Secrets cannot be saved: SETTINGS_ENCRYPTION_KEY is not set on this server. Ask whoever installed SmartCare to set it.",
            409,
            { code: SETTINGS_KEY_MISSING_CODE },
        );
    }
    return key;
}

export function encryptSecret(plain: string): StoredSecret {
    const key = requireKey();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    const tag = cipher.getAuthTag();
    const enc = [CIPHER_VERSION, iv.toString("base64"), tag.toString("base64"), body.toString("base64")].join(":");
    return { enc, last4: plain.slice(-4) };
}

/** The plain text, or `null` when it cannot be read (no key, wrong key, damaged data). Never throws: a broken secret means "not configured". */
export function decryptSecret(secret: StoredSecret | undefined | null): string | null {
    if (!secret?.enc) return null;
    try {
        const key = readKey();
        const [version, iv, tag, body] = secret.enc.split(":");
        if (!key || version !== CIPHER_VERSION || !iv || !tag || !body) return null;
        const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64"));
        decipher.setAuthTag(Buffer.from(tag, "base64"));
        return Buffer.concat([decipher.update(Buffer.from(body, "base64")), decipher.final()]).toString("utf8");
    } catch {
        return null;
    }
}

// ---- storage ----------------------------------------------------------------------------------------------------

async function collection() {
    const { db } = await connectToDatabase();
    return db.collection<InstallSettings & { _id: string }>(COLLECTION);
}

/**
 * The stored settings. Outside a single-firm install this is always empty and the database is not touched, so SaaS keeps
 * its environment-only behaviour exactly.
 */
export async function readSettings(): Promise<InstallSettings> {
    if (!isSingleFirm()) return {};
    if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.doc;
    const doc = (await (await collection()).findOne({ _id: DOC_ID })) ?? {};
    const { _id: _ignored, ...settings } = doc as InstallSettings & { _id?: string };
    cache = { at: Date.now(), doc: settings };
    return settings;
}

/** Replaces whole sections (`$set`), in the caller's transaction when one is given. */
export async function writeSections(sections: Partial<InstallSettings>, session?: ClientSession): Promise<void> {
    const entries = Object.entries(sections).filter(([, value]) => value !== undefined);
    if (entries.length === 0) return;
    const $set = Object.fromEntries(entries.map(([key, value]) => [key, value]));
    await (await collection()).updateOne({ _id: DOC_ID }, { $set: { ...$set, updatedAt: new Date() } }, { upsert: true, ...(session ? { session } : {}) });
    invalidateSettingsCache();
}
