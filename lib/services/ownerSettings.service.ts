// lib/services/ownerSettings.service.ts
// What the owner changes in Administration on a single-firm install (docs/API.md L4, ARCHITECTURE P2.11.3): integrations,
// Tally collections, branding. Kept apart from settings.service.ts (the provider switch), which whatsapp-utils imports.
// Secrets go in encrypted and come out only as "set" / "not set" (and the last 4 characters of the access token). Every
// change is written together with its audit entry in one transaction, and the entry never holds a secret value.

import { ObjectId, type ClientSession } from "mongodb";
import { z } from "zod";
import { brand, isWhiteLabel } from "@/lib/branding";
import { invalidateAll } from "@/lib/entitlements/cache";
import { getEmailConfig, testEmail } from "@/lib/integrations/email";
import {
    decryptSecret, encryptSecret, readSettings, writeSections,
    type EmailSettings, type InstallSettings, type StoredSecret, type TemplateMapEntry, type WhatsAppSettings,
} from "@/lib/integrations/settings-store";
import { canSendWithConfig, getTemplateMap, getWhatsAppConfig, TEMPLATE_KEYS } from "@/lib/integrations/whatsapp-config";
import { connectToDatabase } from "@/lib/mongodb";
import { enforceRateLimits } from "@/lib/security/rate-limit";
import { HttpError, isPlausiblePhone } from "@/lib/security/validation";
import { inTransaction, recordAudit, type AuditContext } from "@/lib/services/entitlementAudit.service";
import { GRAPH_API_VERSION, GRAPH_BASE_URL, resetTemplateCache } from "@/lib/services/whatsappInbox.service";
import { getMinioClient } from "@/lib/storage/client";
import { getStorageConfig, objectNameFromUrl } from "@/lib/storage/config";
import { connectToTallyDatabase, listTallyCollectionNames, TallyNotConfiguredError } from "@/lib/tally-mongodb";
import { sendWhatsAppMessageDetailed } from "@/lib/whatsapp-utils";

export type IntegrationKind = "whatsapp" | "email" | "storage";
type SecretState = "set" | "not set";

// ---- input ----

const blankToUndefined = (value: unknown) => (typeof value === "string" && value.trim() === "" ? undefined : value);
const optionalText = (max: number) => z.preprocess(blankToUndefined, z.string().trim().min(1).max(max).optional());
const numericId = z.preprocess(blankToUndefined, z.string().trim().regex(/^\d{5,30}$/, "Use the number from Meta (digits only).").optional());

const templateEntry = z.object({
    name: z.string().trim().regex(/^[a-z0-9_]{1,512}$/, "Template names use lowercase letters, digits and underscores."),
    language: z.string().trim().regex(/^[a-z]{2,3}(_[A-Za-z]{2,4})?$/, "Use a language code such as en or en_US."),
});

const whatsappInput = z.object({
    phoneNumberId: numericId,
    businessAccountId: numericId,
    accessToken: optionalText(1000),
    appSecret: optionalText(200),
    verifyToken: optionalText(200),
    templateMap: z.record(templateEntry).optional(),
});

const emailInput = z.object({
    host: optionalText(255),
    port: z.preprocess((v) => (v === "" || v === null ? undefined : v), z.coerce.number().int().min(1).max(65535).optional()),
    secure: z.boolean().optional(),
    user: optionalText(320),
    password: optionalText(500),
    from: optionalText(320),
});

function fieldError(fields: Record<string, string>): HttpError {
    return new HttpError(Object.values(fields)[0] ?? "Check the values and try again.", 400, { code: "VALIDATION", fields });
}

function parse<S extends z.ZodTypeAny>(schema: S, body: unknown): z.output<S> {
    const result = schema.safeParse(body ?? {});
    if (result.success) return result.data;
    const fields: Record<string, string> = {};
    for (const issue of result.error.issues) fields[issue.path.join(".") || "body"] ??= issue.message;
    throw fieldError(fields);
}

/** A typed secret is encrypted (SETTINGS_KEY_MISSING without a key); a blank or missing one keeps what is stored. */
function keepOrEncrypt(typed: string | undefined, stored: StoredSecret | undefined): StoredSecret | undefined {
    return typed ? encryptSecret(typed) : stored;
}

// ---- views: what GET returns and what the audit keeps. None holds a secret value. ----

const secretState = (secret: StoredSecret | undefined): SecretState => (decryptSecret(secret) ? "set" : "not set");

/** The stored WhatsApp settings as the audit sees them: no secrets, only "set" / "not set" and the token's last 4. */
function auditWhatsApp(settings: WhatsAppSettings | undefined, templateMap: Record<string, TemplateMapEntry> | undefined) {
    return {
        phoneNumberId: settings?.phoneNumberId ?? null,
        businessAccountId: settings?.businessAccountId ?? null,
        tokenLast4: settings?.accessToken?.last4 ?? null,
        accessToken: secretState(settings?.accessToken),
        appSecret: secretState(settings?.appSecret),
        verifyToken: secretState(settings?.verifyToken),
        templateMap: templateMap ?? {},
    };
}

function auditEmail(settings: EmailSettings | undefined) {
    return {
        host: settings?.host ?? null,
        port: settings?.port ?? null,
        secure: settings?.secure ?? null,
        user: settings?.user ?? null,
        from: settings?.from ?? null,
        password: secretState(settings?.password),
    };
}

export async function getIntegrationsStatus() {
    const [whatsapp, email, storage] = await Promise.all([whatsappView(), emailView(), storageView()]);
    return { whatsapp, email, storage };
}

async function whatsappView() {
    const config = await getWhatsAppConfig();
    return {
        configured: canSendWithConfig(config),
        source: config.source,
        phoneNumberId: config.phoneNumberId ?? undefined,
        businessAccountId: config.businessAccountId ?? undefined,
        tokenLast4: config.accessToken ? config.accessToken.slice(-4) : undefined,
        secrets: {
            accessToken: (config.accessToken ? "set" : "not set") as SecretState,
            appSecret: (config.appSecret ? "set" : "not set") as SecretState,
            verifyToken: (config.verifyToken ? "set" : "not set") as SecretState,
        },
        templateMap: await getTemplateMap(),
    };
}

async function emailView() {
    const config = await getEmailConfig();
    return {
        configured: config !== null,
        source: config?.source,
        host: config?.host,
        port: config?.port,
        secure: config?.secure,
        user: config?.user ?? undefined,
        from: config?.from,
        secrets: { password: (config?.password ? "set" : "not set") as SecretState },
    };
}

async function storageView() {
    return { ok: (await testStorage()).ok, publicUrl: getStorageConfig().publicOrigin };
}

// ---- writing: the change and its audit entry commit together ----

interface Change {
    context: AuditContext;
    firmId: string | null | undefined;
    item: string;
    sections: Partial<InstallSettings>;
    before: unknown;
    after: unknown;
    /** Further writes that belong to the same change (for example the firm's name). */
    alsoWrite?: (session: ClientSession) => Promise<void>;
}

async function commit(change: Change): Promise<void> {
    const firmId = change.firmId && ObjectId.isValid(change.firmId) ? new ObjectId(change.firmId) : null;
    await inTransaction(async (session) => {
        await writeSections(change.sections, session);
        await change.alsoWrite?.(session);
        await recordAudit(change.context, [{ firmId, action: "settings.update", item: change.item, before: change.before, after: change.after }], session);
    });
}

// ---- WhatsApp ----

export async function updateWhatsAppSettings(body: unknown, context: AuditContext, firmId?: string | null): Promise<{ configured: boolean }> {
    const input = parse(whatsappInput, body);
    const current = await readSettings();
    const stored = current.whatsapp;
    const next: WhatsAppSettings = {
        phoneNumberId: input.phoneNumberId ?? stored?.phoneNumberId,
        businessAccountId: input.businessAccountId ?? stored?.businessAccountId,
        accessToken: keepOrEncrypt(input.accessToken, stored?.accessToken),
        appSecret: keepOrEncrypt(input.appSecret, stored?.appSecret),
        verifyToken: keepOrEncrypt(input.verifyToken, stored?.verifyToken),
    };
    const missing: Record<string, string> = {};
    if (!next.phoneNumberId) missing.phoneNumberId = "Enter the phone number ID.";
    if (!next.accessToken) missing.accessToken = "Enter the access token.";
    if (Object.keys(missing).length) throw fieldError(missing);

    const sections: Partial<InstallSettings> = { whatsapp: next };
    if (input.templateMap) sections.templateMap = mergeTemplateMap(input.templateMap, current.templateMap);
    await commit({
        context, firmId, item: "integrations.whatsapp", sections,
        before: auditWhatsApp(stored, current.templateMap),
        after: auditWhatsApp(next, sections.templateMap ?? current.templateMap),
    });
    resetTemplateCache();
    return { configured: true };
}

/** Overrides for the keys sent replace the stored ones; only the logical names the code uses are accepted. */
function mergeTemplateMap(sent: Record<string, TemplateMapEntry>, current: Record<string, TemplateMapEntry> | undefined) {
    const unknown = Object.keys(sent).find((key) => !TEMPLATE_KEYS.includes(key));
    if (unknown) throw fieldError({ templateMap: `Unknown template: ${unknown}.` });
    return { ...(current ?? {}), ...sent };
}

// ---- email ----

export async function updateEmailSettings(body: unknown, context: AuditContext, firmId?: string | null): Promise<{ configured: boolean }> {
    const input = parse(emailInput, body);
    const stored = (await readSettings()).email;
    const port = input.port ?? stored?.port;
    const next: EmailSettings = {
        host: input.host ?? stored?.host,
        port,
        secure: input.secure ?? stored?.secure ?? port === 465,
        user: input.user ?? stored?.user,
        from: input.from ?? stored?.from,
        password: keepOrEncrypt(input.password, stored?.password),
    };
    const missing: Record<string, string> = {};
    if (!next.host) missing.host = "Enter the mail server.";
    if (!next.from) missing.from = "Enter the address to send from.";
    if (next.user && !next.password) missing.password = "Enter the password for this username.";
    if (Object.keys(missing).length) throw fieldError(missing);

    await commit({ context, firmId, item: "integrations.email", sections: { email: next }, before: auditEmail(stored), after: auditEmail(next) });
    return { configured: true };
}

// ---- connection tests ----

/** Takes secrets out of a message before it is shown (a provider can echo what it was sent). */
function redact(text: string, secrets: Array<string | null | undefined>): string {
    return secrets.reduce<string>((out, secret) => (secret && secret.length >= 4 ? out.split(secret).join("***") : out), text).slice(0, 300);
}

const TEST_CODE = "123456";

export async function testWhatsApp(to?: string): Promise<{ ok: boolean; detail: string }> {
    const config = await getWhatsAppConfig();
    if (!canSendWithConfig(config)) return { ok: false, detail: "WhatsApp is not set up yet. Save the phone number ID and access token first." };
    const secrets = [config.accessToken, config.appSecret, config.verifyToken];
    try {
        const response = await fetch(`${GRAPH_BASE_URL}/${GRAPH_API_VERSION}/${encodeURIComponent(config.phoneNumberId)}?fields=display_phone_number,verified_name`, {
            headers: { Authorization: `Bearer ${config.accessToken}` },
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) return { ok: false, detail: redact(`WhatsApp refused the credentials: ${data?.error?.message ?? `status ${response.status}`}`, secrets) };
        const number = data.display_phone_number ? ` (${data.display_phone_number})` : "";
        if (!to) return { ok: true, detail: `Connected to WhatsApp${number}. Enter a mobile number to send a test message.` };

        if (!isPlausiblePhone(to)) return { ok: false, detail: "Enter a valid mobile number for the test message." };
        const result = await sendWhatsAppMessageDetailed({
            recipient_mobile_number: to,
            messages: [{
                kind: "template",
                template: {
                    name: "service_closure_otp",
                    language: "en",
                    components: [
                        { type: "body", parameters: [{ type: "text", text: TEST_CODE }] },
                        { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: TEST_CODE }] },
                    ],
                },
            }],
        });
        return result.ok
            ? { ok: true, detail: `Connected${number}. Test message sent.` }
            : { ok: false, detail: redact(`Connected${number}, but the test message failed: ${result.error ?? "unknown error"}`, secrets) };
    } catch {
        return { ok: false, detail: "Could not reach WhatsApp. Check the server's internet connection." };
    }
}

export async function testStorage(): Promise<{ ok: boolean; detail: string }> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const exists = await Promise.race([
            getMinioClient().bucketExists(getStorageConfig().bucket),
            new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), 4_000); }),
        ]);
        return exists ? { ok: true, detail: "File storage is reachable." } : { ok: false, detail: "The storage bucket does not exist." };
    } catch {
        return { ok: false, detail: "Could not reach file storage. Check the storage settings of this server." };
    } finally {
        clearTimeout(timer);
    }
}

export async function testIntegration(kind: IntegrationKind, to: unknown, ownerId: string): Promise<{ ok: boolean; detail: string }> {
    await enforceRateLimits([{ scope: "settings-test", subject: ownerId, limit: 20, windowSeconds: 3600 }]);
    const target = typeof to === "string" && to.trim() ? to.trim().slice(0, 320) : undefined;
    if (kind === "whatsapp") return testWhatsApp(target);
    if (kind === "email") return testEmail(target);
    return testStorage();
}

// ---- Tally ----

async function availableTallyCollections(): Promise<string[]> {
    try {
        const { db } = await connectToTallyDatabase();
        return await listTallyCollectionNames(db);
    } catch (error) {
        if (error instanceof TallyNotConfiguredError) return [];
        throw error;
    }
}

export async function getTallySettings(): Promise<{ available: string[]; collections: string[] | "all" }> {
    return { available: await availableTallyCollections(), collections: (await readSettings()).tally?.collections ?? "all" };
}

export async function updateTallySettings(body: unknown, context: AuditContext, firmId: string): Promise<{ collections: string[] | "all" }> {
    const input = parse(z.object({ collections: z.union([z.literal("all"), z.array(z.string().trim().min(1).max(200)).max(500)]) }), body);
    const { available, collections: before } = await getTallySettings();
    if (input.collections !== "all" && input.collections.some((name) => !available.includes(name))) {
        throw fieldError({ collections: "One of the chosen Tally collections does not exist." });
    }
    await commit({
        context, firmId, item: "tally", sections: { tally: { collections: input.collections } }, before: { collections: before }, after: { collections: input.collections },
    });
    return { collections: input.collections };
}

// ---- branding ----

export const LOGO_MAX_BYTES = 2 * 1024 * 1024;
const LOGO_EXTENSIONS: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/svg+xml": "svg" };
const LOGO_PROBLEM = "Use a PNG, JPG, WebP or SVG image.";

/** The real image type from the first bytes (the browser's file type is only a claim), or null. An SVG must hold no script. */
function sniffLogo(bytes: Buffer): string | null {
    if (bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
    if (bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
    if (/<svg[\s>]/i.test(bytes.subarray(0, 4096).toString("utf8"))) {
        return /<script|<foreignObject|\son\w+\s*=|javascript:/i.test(bytes.toString("utf8")) ? null : "image/svg+xml";
    }
    return null;
}

async function storeLogo(file: File): Promise<string> {
    if (file.size > LOGO_MAX_BYTES) throw fieldError({ logo: "The logo must be 2 MB or smaller." });
    const bytes = Buffer.from(await file.arrayBuffer());
    const type = sniffLogo(bytes);
    if (!type) throw fieldError({ logo: LOGO_PROBLEM });
    const { bucket, publicBase } = getStorageConfig();
    const objectName = `branding/logo-${Date.now()}.${LOGO_EXTENSIONS[type]}`;
    await getMinioClient().putObject(bucket, objectName, bytes, bytes.length, { "Content-Type": type });
    return `${publicBase}/${objectName}`;
}

async function removeLogo(url: string | null | undefined): Promise<void> {
    const objectName = url ? objectNameFromUrl(url) : null;
    if (!objectName?.startsWith("branding/")) return;
    await getMinioClient().removeObject(getStorageConfig().bucket, objectName).catch(() => undefined);
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The firm's public contact as the owner set it (email, phone, address). Empty fields are `null`. */
export interface FirmContact {
    email: string | null;
    phone: string | null;
    address: string | null;
}

export async function getBranding(firmId: string) {
    const { db } = await connectToDatabase();
    const firm = await db.collection("firms").findOne({ _id: new ObjectId(firmId) }, { projection: { name: 1, email: 1, phone: 1, address: 1 } });
    const stored = (await readSettings()).branding;
    const contact: FirmContact = { email: firm?.email || null, phone: firm?.phone || null, address: firm?.address || null };
    return {
        firmName: String(firm?.name ?? stored?.firmName ?? ""),
        logoUrl: stored?.logoUrl ?? null,
        poweredBy: brand({ whiteLabel: isWhiteLabel() }).poweredBy !== null,
        contact,
    };
}

/** Optional contact fields of the branding form; a blank one is "not sent". */
function readContact(form: FormData): Partial<Record<keyof FirmContact, string>> {
    const text = (name: string, max: number) => {
        const value = form.get(name);
        return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : undefined;
    };
    const contact = { email: text("email", 254), phone: text("phone", 32), address: text("address", 400) };
    if (contact.email && !EMAIL_PATTERN.test(contact.email)) throw fieldError({ email: "Enter a valid email address." });
    if (contact.phone && !isPlausiblePhone(contact.phone)) throw fieldError({ phone: "Enter a valid phone number." });
    return Object.fromEntries(Object.entries(contact).filter(([, value]) => value !== undefined));
}

export async function updateBranding(form: FormData, context: AuditContext, firmId: string): Promise<{ branding: Awaited<ReturnType<typeof getBranding>> }> {
    const rawName = form.get("firmName");
    const firmName = typeof rawName === "string" && rawName.trim() ? rawName.trim().slice(0, 200) : undefined;
    const rawLogo = form.get("logo");
    const logo = rawLogo instanceof File && rawLogo.size > 0 ? rawLogo : undefined;
    const contact = readContact(form);
    if (!firmName && !logo && Object.keys(contact).length === 0) throw fieldError({ firmName: "Enter your firm's name." });

    const before = await getBranding(firmId);
    const logoUrl = logo ? await storeLogo(logo) : before.logoUrl;
    const after = { firmName: firmName ?? before.firmName, logoUrl, contact: { ...before.contact, ...contact } };
    try {
        await commit({
            context, firmId, item: "branding", sections: { branding: { firmName: after.firmName, logoUrl } },
            before: { firmName: before.firmName, logoUrl: before.logoUrl, contact: before.contact }, after,
            alsoWrite: async (session) => {
                const set = { ...(firmName ? { name: firmName } : {}), ...contact };
                if (Object.keys(set).length === 0) return;
                const { db } = await connectToDatabase();
                await db.collection("firms").updateOne({ _id: new ObjectId(firmId) }, { $set: { ...set, updatedAt: new Date() } }, { session });
            },
        });
    } catch (error) {
        if (logo) await removeLogo(logoUrl);
        throw error;
    }
    if (logo) await removeLogo(before.logoUrl);
    invalidateAll();
    return { branding: await getBranding(firmId) };
}
