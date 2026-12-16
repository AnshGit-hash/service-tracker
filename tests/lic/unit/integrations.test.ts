// T-177: per-install integrations (WhatsApp config and templates, secrets at rest, auth-code channels, owner settings APIs,
// the firm inbox). Outbound WhatsApp (fetch), SMTP (nodemailer) and storage (MinIO) are mocked: nothing is ever sent.
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import bcrypt from "bcryptjs";
import { SignJWT } from "jose";
import { ObjectId } from "mongodb";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
    sendWhatsAppMessage: vi.fn(async (_payload: unknown) => true),
    sendMail: vi.fn(async (_message: Record<string, unknown>) => ({})),
    verify: vi.fn(async () => true),
    putObject: vi.fn(async (..._args: unknown[]) => ({})),
    removeObject: vi.fn(async (..._args: unknown[]) => undefined),
    bucketExists: vi.fn(async (_bucket: string) => true),
}));

// The real whatsapp-utils, except that auth codes (sendWhatsAppMessage) are observed instead of going out.
vi.mock("@/lib/whatsapp-utils", async () => ({
    ...(await vi.importActual<typeof import("@/lib/whatsapp-utils")>("@/lib/whatsapp-utils")),
    sendWhatsAppMessage: hoisted.sendWhatsAppMessage,
}));
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail: hoisted.sendMail, verify: hoisted.verify }) } }));
vi.mock("@/lib/storage/client", () => ({
    getMinioClient: () => ({ putObject: hoisted.putObject, removeObject: hoisted.removeObject, bucketExists: hoisted.bucketExists }),
}));

import { sendAuthCode } from "@/lib/auth-channels";
import { setSetupCompleteCheck } from "@/lib/handlers/api-handler";
import { invalidateAll } from "@/lib/entitlements/cache";
import { getEmailConfig } from "@/lib/integrations/email";
import { decryptSecret, encryptSecret, invalidateSettingsCache, isEncryptionAvailable } from "@/lib/integrations/settings-store";
import { DEFAULT_TEMPLATES, getWhatsAppConfig, resolveTemplate } from "@/lib/integrations/whatsapp-config";
import { MODULE_KEYS } from "@/lib/modules/registry";
import { updateEmailSettings, updateWhatsAppSettings } from "@/lib/services/ownerSettings.service";
import { sendLoginOtp } from "@/lib/services/loginOtp.service";
import { resetPasswordWithOtp, sendPasswordResetOtp } from "@/lib/services/passwordReset.service";
import { sendPhoneChangeOtp } from "@/lib/services/phoneChange.service";
import { sendWhatsAppMessageDetailed } from "@/lib/whatsapp-utils";
import { GET as integrationsGet } from "@/app/api/owner/settings/integrations/route";
import { PUT as integrationPut } from "@/app/api/owner/settings/integrations/[kind]/route";
import { POST as integrationTest } from "@/app/api/owner/settings/integrations/[kind]/test/route";
import { GET as tallyGet, PUT as tallyPut } from "@/app/api/owner/settings/tally/route";
import { GET as billingGet } from "@/app/api/tally/billing-data/route";
import { allowedTallyCollections } from "@/lib/tally-mongodb";
import { PUT as brandingPut } from "@/app/api/owner/settings/branding/route";
import { GET as inboxConversations } from "@/app/api/firm-admin/whatsapp/conversations/route";
import { POST as inboxSendText } from "@/app/api/firm-admin/whatsapp/send-text/route";
import { GET as webhookGet, POST as webhookPost } from "@/app/api/whatsapp/webhook/route";
import { getDb, resetAll } from "../../ws/helpers";
import { releaseTestLicense, useTestLicense } from "../fixtures/single-firm-license";

const KEY = Buffer.alloc(32, 7).toString("base64");
const TOKEN_PLAIN = "EAAG-super-secret-token-9876";
const APP_SECRET_PLAIN = "app-secret-value-abc123";
const VERIFY_PLAIN = "verify-token-value-xyz";
const SMTP_PASSWORD_PLAIN = "smtp-password-Passw0rd!";
const PHONE = "9876543210";
const SAVED_ENV = ["SMARTCARE_EDITION", "SETTINGS_ENCRYPTION_KEY", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_BUSINESS_ACCOUNT_ID", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN", "SMTP_HOST", "SMTP_FROM", "ENTITLEMENTS_ENFORCEMENT"] as const;
const savedEnv: Record<string, string | undefined> = {};

const whatsappBody = { phoneNumberId: "1234567890", businessAccountId: "9988776655", accessToken: TOKEN_PLAIN, appSecret: APP_SECRET_PLAIN, verifyToken: VERIFY_PLAIN };
const emailBody = { host: "smtp.firm.test", port: 587, user: "mailer", password: SMTP_PASSWORD_PLAIN, from: "SmartCare <no-reply@firm.test>" };

let fetchMock: ReturnType<typeof vi.fn>;
const ownerCtx = () => ({ actor: { id: new ObjectId().toString(), name: "Owner", role: "owner" }, requestIp: null, source: "web" as const });

async function seedFirm() {
    const db = await getDb();
    return (await db.collection("firms").insertOne({ name: "Acme Electronics", type: "distributor", subscriptionTier: "basic", enableWhatsApp: true })).insertedId;
}
async function seedUser(firmId: ObjectId | null, role: string, extra: Record<string, unknown> = {}) {
    const db = await getDb();
    const { insertedId } = await db.collection("users").insertOne({
        name: `${role} user`, email: `${new ObjectId()}@t.test`, phone: `9${Math.floor(Math.random() * 1e9)}`.padEnd(10, "0"),
        password: await bcrypt.hash("old-password-1", 4), role, status: "active", firmId, ...extra,
    });
    return (await db.collection("users").findOne({ _id: insertedId }))!;
}
const bearer = async (user: Record<string, any>) =>
    `Bearer ${await new SignJWT({ id: String(user._id), role: user.role, firmId: user.firmId ? String(user.firmId) : null }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode(process.env.JWT_SECRET_KEY!))}`;
async function call(handler: (r: NextRequest, c: { params: any }) => Promise<Response>, user: Record<string, any> | null, url: string, init: { method?: string; json?: unknown; form?: FormData; params?: Record<string, string> } = {}) {
    const headers: Record<string, string> = {};
    if (user) headers.authorization = await bearer(user);
    if (init.json !== undefined) headers["content-type"] = "application/json";
    const request = new NextRequest(`http://firm.test${url}`, { method: init.method ?? "GET", headers, body: init.form ?? (init.json !== undefined ? JSON.stringify(init.json) : undefined) });
    const response = await handler(request, { params: Promise.resolve(init.params ?? {}) });
    return { status: response.status, body: await response.json().catch(() => null) as any };
}
async function expectRejection(promise: Promise<unknown>): Promise<any> {
    try {
        await promise;
    } catch (error) {
        return error;
    }
    throw new Error("expected a rejection");
}
const settingsDoc = async () => (await getDb()).collection("installSettings").findOne({ _id: "integrations" as any });
const auditEntries = async () => (await getDb()).collection("entitlementAudit").find({ action: "settings.update" }).toArray();
const graphOk = (url: string) => (String(url).includes("/messages") ? { messages: [{ id: "wamid.TEST" }] } : { display_phone_number: "+91 98765 43210" });

beforeEach(async () => {
    for (const name of SAVED_ENV) savedEnv[name] = process.env[name];
    for (const name of SAVED_ENV) delete process.env[name];
    process.env.SETTINGS_ENCRYPTION_KEY = KEY;
    process.env.ENTITLEMENTS_ENFORCEMENT = "on";
    hoisted.sendWhatsAppMessage.mockReset().mockResolvedValue(true);
    hoisted.sendMail.mockReset().mockResolvedValue({});
    hoisted.verify.mockReset().mockResolvedValue(true);
    hoisted.putObject.mockClear();
    hoisted.removeObject.mockClear();
    hoisted.bucketExists.mockReset().mockResolvedValue(true);
    fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(graphOk(url)), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await resetAll();
    invalidateAll();
    invalidateSettingsCache();
    setSetupCompleteCheck(async () => true); // these tests are about the integrations, not the first-run gate
});
afterEach(() => {
    setSetupCompleteCheck(undefined);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    releaseTestLicense();
    for (const name of SAVED_ENV) {
        if (savedEnv[name] === undefined) delete process.env[name];
        else process.env[name] = savedEnv[name];
    }
    invalidateSettingsCache();
});

function singleFirm(modules?: string[]) {
    process.env.SMARTCARE_EDITION = "single-firm";
    useTestLicense(modules ? { modules } : {});
}

// ---------------------------------------------------------------------------------------------------------------------
describe("SaaS is unchanged (pins)", () => {
    function sourceFiles(dir: string): string[] {
        return readdirSync(dir).flatMap((name) => {
            const full = path.join(dir, name);
            if (statSync(full).isDirectory()) return name === "node_modules" ? [] : sourceFiles(full);
            return /\.tsx?$/.test(name) ? [full] : [];
        });
    }

    it("the default template map equals today's names, all in language en", () => {
        expect(Object.fromEntries(Object.entries(DEFAULT_TEMPLATES).map(([key, value]) => [key, `${value.name}/${value.language}`]))).toEqual({
            rma_generation: "rma_generation/en",
            service_request_item_update: "service_request_item_update/en",
            delivery: "delivery/en",
            service_request_info_update_rma: "service_request_info_update_rma/en",
            service_closure_otp: "service_closure_otp/en",
            onsite_request_created: "onsite_request_created/en",
            onsite_engineer_assigned: "onsite_engineer_assigned/en",
            onsite_request_closed: "onsite_request_closed/en",
            onsite_engineer_assignment_internal: "onsite_engineer_assignment_internal/en",
            uniq_replacement_stock_cycle: "uniq_replacement_stock_cycle/en",
            direct_stock_bill: "direct_stock_bill/en",
            recovery_notice: "smartcare_recovery_notice/en", // new in single-firm: the owner-recovery notice (no SaaS send uses it)
        });
    });

    it("every template name written in the code is a default (so none can be missed by the map)", () => {
        const used = new Set<string>();
        for (const file of [...sourceFiles("lib"), ...sourceFiles("app")]) {
            const text = readFileSync(file, "utf8");
            for (const match of text.matchAll(/template:\s*\{\s*name:\s*"([a-z0-9_]+)"/g)) used.add(match[1]);
        }
        expect(used.size).toBeGreaterThanOrEqual(8);
        for (const name of used) expect(Object.keys(DEFAULT_TEMPLATES), `template ${name}`).toContain(name);
    });

    it("sends from the environment's number and token, with the template as written, and ignores install settings", async () => {
        process.env.WHATSAPP_ACCESS_TOKEN = "env-token";
        process.env.WHATSAPP_PHONE_NUMBER_ID = "111222333";
        const db = await getDb();
        await db.collection("installSettings").insertOne({ _id: "integrations" as any, whatsapp: { phoneNumberId: "999", accessToken: encryptSecret("other-token") }, templateMap: { delivery: { name: "renamed", language: "hi" } } });

        const result = await sendWhatsAppMessageDetailed({ recipient_mobile_number: PHONE, messages: [{ kind: "template", template: { name: "delivery", language: "en", components: [] } }] });

        expect(result).toEqual({ ok: true, wamid: "wamid.TEST", error: null });
        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe("https://graph.facebook.com/v23.0/111222333/messages");
        expect(init.headers.Authorization).toBe("Bearer env-token");
        expect(JSON.parse(init.body)).toEqual({ messaging_product: "whatsapp", to: "919876543210", type: "template", template: { name: "delivery", language: { code: "en" } } });
    });

    it("a failed WhatsApp code is a 502 and never falls to e-mail, even with SMTP in the environment", async () => {
        process.env.WHATSAPP_ACCESS_TOKEN = "env-token";
        process.env.SMTP_HOST = "smtp.example";
        process.env.SMTP_FROM = "x@example.test";
        hoisted.sendWhatsAppMessage.mockResolvedValue(false);

        const error = await expectRejection(sendAuthCode({ whatsappPhone: PHONE, email: "a@b.test" }, "123456", "login"));

        expect(error.status).toBe(502);
        expect(error.message).toBe("Failed to send OTP via WhatsApp. Please try again.");
        expect(hoisted.sendMail).not.toHaveBeenCalled();

        hoisted.sendWhatsAppMessage.mockResolvedValue(true);
        expect(await sendAuthCode({ whatsappPhone: PHONE, email: "a@b.test" }, "123456", "login")).toBe("whatsapp");
    });

    it("an auth code is the same service_closure_otp template as before", async () => {
        await sendAuthCode({ name: "Asha", whatsappPhone: PHONE }, "654321", "password-reset");
        expect(hoisted.sendWhatsAppMessage).toHaveBeenCalledWith({
            recipient_mobile_number: PHONE,
            customer_name: "Asha",
            messages: [{ kind: "template", template: { name: "service_closure_otp", language: "en", components: [
                { type: "body", parameters: [{ type: "text", text: "654321" }] },
                { type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: "654321" }] },
            ] } }],
        });
    });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("secrets at rest", () => {
    it("AES-256-GCM round trip; the stored text is not the secret; a wrong key reads as not set", () => {
        const stored = encryptSecret(TOKEN_PLAIN);
        expect(stored.enc.startsWith("v1:")).toBe(true);
        expect(stored.enc).not.toContain(TOKEN_PLAIN);
        expect(stored.last4).toBe("9876");
        expect(decryptSecret(stored)).toBe(TOKEN_PLAIN);
        expect(encryptSecret(TOKEN_PLAIN).enc).not.toBe(stored.enc);

        process.env.SETTINGS_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
        expect(decryptSecret(stored)).toBeNull();
        process.env.SETTINGS_ENCRYPTION_KEY = KEY;
        expect(decryptSecret({ ...stored, enc: stored.enc.slice(0, -4) + "AAAA" })).toBeNull();
    });

    it("accepts a 64-character hex key, and refuses a key of the wrong size", () => {
        process.env.SETTINGS_ENCRYPTION_KEY = "ab".repeat(32);
        expect(decryptSecret(encryptSecret("hello-world"))).toBe("hello-world");
        process.env.SETTINGS_ENCRYPTION_KEY = "too-short";
        expect(isEncryptionAvailable()).toBe(false);
    });

    it("without the key, saving secrets is refused with SETTINGS_KEY_MISSING and nothing is stored", async () => {
        singleFirm();
        delete process.env.SETTINGS_ENCRYPTION_KEY;
    
        const whatsapp = await expectRejection(updateWhatsAppSettings(whatsappBody, ownerCtx()));
        expect(whatsapp.status).toBe(409);
        expect(whatsapp.extra.code).toBe("SETTINGS_KEY_MISSING");
        const email = await expectRejection(updateEmailSettings(emailBody, ownerCtx()));
        expect(email.extra.code).toBe("SETTINGS_KEY_MISSING");

        expect(await settingsDoc()).toBeNull();
        expect(await auditEntries()).toHaveLength(0);
    });

    it("the database never holds a secret or a token in plain text", async () => {
        singleFirm();
            await updateWhatsAppSettings(whatsappBody, ownerCtx());
        await updateEmailSettings(emailBody, ownerCtx());

        const raw = JSON.stringify(await settingsDoc());
        for (const secret of [TOKEN_PLAIN, APP_SECRET_PLAIN, VERIFY_PLAIN, SMTP_PASSWORD_PLAIN]) expect(raw).not.toContain(secret);
        expect(raw).toContain("v1:");
        const audit = JSON.stringify(await auditEntries());
        for (const secret of [TOKEN_PLAIN, APP_SECRET_PLAIN, VERIFY_PLAIN, SMTP_PASSWORD_PLAIN]) expect(audit).not.toContain(secret);
    });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("WhatsApp config and template map (single-firm)", () => {
    it("install settings win over the environment, as a whole; with no settings the environment is used", async () => {
        singleFirm();
        process.env.WHATSAPP_ACCESS_TOKEN = "env-token";
        process.env.WHATSAPP_PHONE_NUMBER_ID = "111";
        expect(await getWhatsAppConfig()).toMatchObject({ source: "env", accessToken: "env-token", phoneNumberId: "111" });

        await updateWhatsAppSettings(whatsappBody, ownerCtx());

        expect(await getWhatsAppConfig()).toMatchObject({ source: "settings", accessToken: TOKEN_PLAIN, phoneNumberId: "1234567890", appSecret: APP_SECRET_PLAIN, verifyToken: VERIFY_PLAIN });
    });

    it("a template override renames what the code sends; other templates and inbox sends are untouched", async () => {
        singleFirm();
        await updateWhatsAppSettings({ ...whatsappBody, templateMap: { delivery: { name: "firm_delivery", language: "en_US" } } }, ownerCtx());

        expect(await resolveTemplate("delivery", "en")).toEqual({ name: "firm_delivery", language: "en_US" });
        expect(await resolveTemplate("rma_generation", "en")).toEqual({ name: "rma_generation", language: "en" });

        const send = (name: string, source?: "inbox") => sendWhatsAppMessageDetailed({ recipient_mobile_number: PHONE, messages: [{ kind: "template", template: { name, language: "en" } }] }, { source });
        await send("delivery");
        await send("delivery", "inbox");
        const bodies = fetchMock.mock.calls.filter(([url]) => String(url).includes("/messages")).map(([, init]) => JSON.parse(init.body).template);
        expect(bodies).toEqual([{ name: "firm_delivery", language: { code: "en_US" } }, { name: "delivery", language: { code: "en" } }]);
        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe("https://graph.facebook.com/v23.0/1234567890/messages");
        expect(init.headers.Authorization).toBe(`Bearer ${TOKEN_PLAIN}`);
    });

    it("an unknown template key is refused", async () => {
        singleFirm();
        const error = await expectRejection(updateWhatsAppSettings({ ...whatsappBody, templateMap: { made_up: { name: "x", language: "en" } } }, ownerCtx()));
        expect(error.status).toBe(400);
        expect(error.extra.code).toBe("VALIDATION");
    });

    it("the webhook uses the install's verify token and app secret", async () => {
        singleFirm();
        await updateWhatsAppSettings(whatsappBody, ownerCtx());

        const verify = (token: string) => webhookGet(new NextRequest(`http://firm.test/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${token}&hub.challenge=abc`));
        expect((await verify(VERIFY_PLAIN)).status).toBe(200);
        expect((await verify("wrong")).status).toBe(403);

        const unsigned = await webhookPost(new NextRequest("http://firm.test/api/whatsapp/webhook", { method: "POST", body: "{}" }));
        expect(unsigned.status).toBe(401);
    });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("auth-code channels (single-firm)", () => {
    const recipient = { name: "Asha", whatsappPhone: PHONE, email: "asha@firm.test" };
    async function configure(what: { whatsapp?: boolean; email?: boolean }) {
            if (what.whatsapp) await updateWhatsAppSettings(whatsappBody, ownerCtx());
        if (what.email) await updateEmailSettings(emailBody, ownerCtx());
    }

    it("WhatsApp first when it is set up", async () => {
        singleFirm();
        await configure({ whatsapp: true, email: true });
        expect(await sendAuthCode(recipient, "111111", "login")).toBe("whatsapp");
        expect(hoisted.sendMail).not.toHaveBeenCalled();
    });

    it("falls to e-mail when WhatsApp is not set up, with the code in the message and no other data", async () => {
        singleFirm();
        await configure({ email: true });
        expect(await sendAuthCode(recipient, "222222", "password-reset")).toBe("email");
        expect(hoisted.sendWhatsAppMessage).not.toHaveBeenCalled();
        const message = hoisted.sendMail.mock.calls[0][0] as { to: string; from: string; subject: string; text: string };
        expect(message).toMatchObject({ to: "asha@firm.test", from: "SmartCare <no-reply@firm.test>" });
        expect(message.text).toContain("222222");
        expect(message.text).not.toContain(SMTP_PASSWORD_PLAIN);
    });

    it("falls to e-mail when the WhatsApp send fails", async () => {
        singleFirm();
        await configure({ whatsapp: true, email: true });
        hoisted.sendWhatsAppMessage.mockResolvedValue(false);
        expect(await sendAuthCode(recipient, "333333", "login")).toBe("email");
    });

    it("nothing set up: 503 NO_AUTH_CHANNEL, 'ask your administrator'", async () => {
        singleFirm();
        const error = await expectRejection(sendAuthCode(recipient, "444444", "password-reset"));
        expect(error.status).toBe(503);
        expect(error.extra.code).toBe("NO_AUTH_CHANNEL");
        expect(error.message).toMatch(/Ask your administrator/);
    });

    it("e-mail is set up but the person has no address: 503 NO_AUTH_CHANNEL", async () => {
        singleFirm();
        await configure({ email: true });
        const error = await expectRejection(sendAuthCode({ ...recipient, email: null }, "555555", "login"));
        expect(error.extra.code).toBe("NO_AUTH_CHANNEL");
    });

    it("only WhatsApp is set up and it fails: 502, as before", async () => {
        singleFirm();
        await configure({ whatsapp: true });
        hoisted.sendWhatsAppMessage.mockResolvedValue(false);
        expect((await expectRejection(sendAuthCode(recipient, "666666", "login"))).status).toBe(502);
    });

    it("login OTP, password reset and phone change all use the channel order, and reset clears mustChangePassword", async () => {
        singleFirm();
        await configure({ email: true });
        const firm = await seedFirm();
        const user = await seedUser(firm, "firmAdmin", { mustChangePassword: true, email: "admin@firm.test", phone: "9811111111" });
        const db = await getDb();

        const login: any = await sendLoginOtp("admin@firm.test", undefined, "10.0.0.1");
        expect(login).toMatchObject({ action: "otp_sent", message: "OTP sent successfully to your email.", channel: "email" });
        expect(login.maskedEmail).toBe("a***@firm.test");
        expect(login.maskedPhone).toBe("******1111");

        const reset: any = await sendPasswordResetOtp("admin@firm.test", undefined, "10.0.0.2");
        expect(reset.channel).toBe("email");
        const otp = (await db.collection("passwordResetOtps").findOne({ userId: user._id }))!.otp as string;
        expect((hoisted.sendMail.mock.calls.at(-1)![0] as { text: string }).text).toContain(otp);
        await resetPasswordWithOtp({ selectedUserId: reset.userId, otp, newPassword: "brand-new-pass-1", ip: "10.0.0.2" });
        const after = (await db.collection("users").findOne({ _id: user._id }))!;
        expect(after.mustChangePassword).toBe(false);
        expect(await bcrypt.compare("brand-new-pass-1", after.password)).toBe(true);

        expect(hoisted.sendMail).toHaveBeenCalledTimes(2);
    });

    it("phone change is WhatsApp-only, to the NEW number: no email fallback, 503 when WhatsApp is not set up", async () => {
        singleFirm();
        await configure({ email: true });
        const firm = await seedFirm();
        const user = await seedUser(firm, "firmAdmin", { email: "admin@firm.test", phone: "9811111111" });
        const db = await getDb();

        const none = await expectRejection(sendPhoneChangeOtp(String(user._id), "9822222222", "10.0.0.3"));
        expect(none.status).toBe(503);
        expect(none.extra.code).toBe("NO_AUTH_CHANNEL");
        expect(none.message).toBe("Ask your administrator to change your phone number.");
        expect(hoisted.sendMail).not.toHaveBeenCalled();
        expect(await db.collection("phoneChangeOtps").countDocuments({ userId: user._id })).toBe(0);

        await configure({ whatsapp: true });
        hoisted.sendWhatsAppMessage.mockResolvedValue(false);
        const failed = await expectRejection(sendPhoneChangeOtp(String(user._id), "9822222222", "10.0.0.4"));
        expect(failed.status).toBe(502);
        expect(hoisted.sendMail).not.toHaveBeenCalled();

        hoisted.sendWhatsAppMessage.mockResolvedValue(true);
        const ok: any = await sendPhoneChangeOtp(String(user._id), "9822222222", "10.0.0.5");
        expect(ok.message).toBe("OTP sent to the new number.");
        expect((hoisted.sendWhatsAppMessage.mock.calls.at(-1)![0] as any).recipient_mobile_number).toBe("9822222222");
    });

    it("password reset with no channel at all: 503 and no code is stored", async () => {
        singleFirm();
        const firm = await seedFirm();
        const user = await seedUser(firm, "firmAdmin", { email: "nochannel@firm.test" });
        const error = await expectRejection(sendPasswordResetOtp("nochannel@firm.test", undefined, "10.0.0.4"));
        expect(error.extra.code).toBe("NO_AUTH_CHANNEL");
        expect(await (await getDb()).collection("passwordResetOtps").countDocuments({ userId: user._id })).toBe(0);
    });

    it("SMTP from the environment is used when no e-mail settings are saved", async () => {
        singleFirm();
        process.env.SMTP_HOST = "smtp.env.test";
        process.env.SMTP_FROM = "env@firm.test";
        expect(await getEmailConfig()).toMatchObject({ host: "smtp.env.test", source: "env" });
        expect(await sendAuthCode(recipient, "777777", "login")).toBe("email");
    });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("owner settings APIs", () => {
    async function world() {
        singleFirm();
        const firm = await seedFirm();
        const owner = await seedUser(firm, "owner", { phone: "9800000001" });
        const admin = await seedUser(firm, "firmAdmin");
        const employee = await seedUser(firm, "employee");
        return { firm, owner, admin, employee };
    }
    const base = "/api/owner/settings/integrations";

    it("owner only: a firm admin, an employee and no login are all refused", async () => {
        const { admin, employee } = await world();
        expect((await call(integrationsGet, null, base)).status).toBe(401);
        expect([403, 404]).toContain((await call(integrationsGet, admin, base)).status);
        expect((await call(integrationsGet, employee, base)).status).toBe(403);
        expect((await call(integrationPut, admin, `${base}/email`, { method: "PUT", json: emailBody, params: { kind: "email" } })).status).toBe(403);
        expect(await settingsDoc()).toBeNull();
    });

    it("is unreachable in SaaS: an owner account is not accepted there, and nobody else is an owner", async () => {
        const { owner, admin } = await world();
        process.env.SMARTCARE_EDITION = "saas";
        expect((await call(integrationsGet, owner, base)).status).toBe(401);
        expect([403, 404]).toContain((await call(integrationsGet, admin, base)).status);
    });

    it("GET shows status only: set / not set, the last 4 characters, never a secret", async () => {
        const { owner } = await world();
        const empty = await call(integrationsGet, owner, base);
        expect(empty.status).toBe(200);
        expect(empty.body.whatsapp).toMatchObject({ configured: false });
        expect(empty.body.email).toMatchObject({ configured: false });
        expect(empty.body.storage).toEqual({ ok: true, publicUrl: expect.any(String) });

        expect((await call(integrationPut, owner, `${base}/whatsapp`, { method: "PUT", json: whatsappBody, params: { kind: "whatsapp" } })).body).toEqual({ configured: true });
        expect((await call(integrationPut, owner, `${base}/email`, { method: "PUT", json: emailBody, params: { kind: "email" } })).body).toEqual({ configured: true });

        const { status, body } = await call(integrationsGet, owner, base);
        expect(status).toBe(200);
        expect(body.whatsapp).toMatchObject({ configured: true, phoneNumberId: "1234567890", tokenLast4: "9876", secrets: { accessToken: "set", appSecret: "set", verifyToken: "set" } });
        expect(body.whatsapp.templateMap.delivery).toEqual({ name: "delivery", language: "en" });
        expect(body.email).toMatchObject({ configured: true, host: "smtp.firm.test", from: "SmartCare <no-reply@firm.test>", secrets: { password: "set" } });
        const raw = JSON.stringify(body);
        for (const secret of [TOKEN_PLAIN, APP_SECRET_PLAIN, VERIFY_PLAIN, SMTP_PASSWORD_PLAIN]) expect(raw).not.toContain(secret);
    });

    it("PUT is partial: a blank or missing secret keeps the stored one; a new one replaces it", async () => {
        const { owner } = await world();
        await call(integrationPut, owner, `${base}/whatsapp`, { method: "PUT", json: whatsappBody, params: { kind: "whatsapp" } });

        const keep = await call(integrationPut, owner, `${base}/whatsapp`, { method: "PUT", json: { phoneNumberId: "5550001111", accessToken: "", appSecret: "  " }, params: { kind: "whatsapp" } });
        expect(keep.status).toBe(200);
        expect(await getWhatsAppConfig()).toMatchObject({ phoneNumberId: "5550001111", accessToken: TOKEN_PLAIN, appSecret: APP_SECRET_PLAIN, verifyToken: VERIFY_PLAIN });

        await call(integrationPut, owner, `${base}/whatsapp`, { method: "PUT", json: { accessToken: "EAAG-new-token-4321" }, params: { kind: "whatsapp" } });
        expect(await getWhatsAppConfig()).toMatchObject({ accessToken: "EAAG-new-token-4321", appSecret: APP_SECRET_PLAIN });
    });

    it("PUT validates: a first save needs the number and token; e-mail needs host and from; username needs a password", async () => {
        const { owner } = await world();
        const first = await call(integrationPut, owner, `${base}/whatsapp`, { method: "PUT", json: { phoneNumberId: "1234567890" }, params: { kind: "whatsapp" } });
        expect(first.status).toBe(400);
        expect(first.body).toMatchObject({ code: "VALIDATION", fields: { accessToken: expect.any(String) } });
        const badId = await call(integrationPut, owner, `${base}/whatsapp`, { method: "PUT", json: { ...whatsappBody, phoneNumberId: "abc" }, params: { kind: "whatsapp" } });
        expect(badId.body.fields.phoneNumberId).toBeDefined();
        const noHost = await call(integrationPut, owner, `${base}/email`, { method: "PUT", json: { port: 587 }, params: { kind: "email" } });
        expect(noHost.body.fields).toMatchObject({ host: expect.any(String), from: expect.any(String) });
        const noPassword = await call(integrationPut, owner, `${base}/email`, { method: "PUT", json: { host: "h.test", from: "a@h.test", user: "u" }, params: { kind: "email" } });
        expect(noPassword.body.fields.password).toBeDefined();
        const storage = await call(integrationPut, owner, `${base}/storage`, { method: "PUT", json: {}, params: { kind: "storage" } });
        expect(storage.status).toBe(404);
        expect(await settingsDoc()).toBeNull();
    });

    it("every change is audited with who and what, and never a secret value", async () => {
        const { owner, firm } = await world();
        await call(integrationPut, owner, `${base}/whatsapp`, { method: "PUT", json: whatsappBody, params: { kind: "whatsapp" } });
        await call(integrationPut, owner, `${base}/email`, { method: "PUT", json: emailBody, params: { kind: "email" } });

        const entries = await auditEntries();
        expect(entries.map((e) => e.item)).toEqual(["integrations.whatsapp", "integrations.email"]);
        expect(entries[0]).toMatchObject({ actor: { id: String(owner._id), role: "owner" }, firmId: firm, before: { accessToken: "not set" }, after: { phoneNumberId: "1234567890", tokenLast4: "9876", accessToken: "set", appSecret: "set" } });
        expect(entries[1].after).toMatchObject({ host: "smtp.firm.test", password: "set" });
        const raw = JSON.stringify(entries);
        for (const secret of [TOKEN_PLAIN, APP_SECRET_PLAIN, VERIFY_PLAIN, SMTP_PASSWORD_PLAIN]) expect(raw).not.toContain(secret);
    });

    it("without the encryption key the API answers 409 SETTINGS_KEY_MISSING", async () => {
        const { owner } = await world();
        delete process.env.SETTINGS_ENCRYPTION_KEY;
        const response = await call(integrationPut, owner, `${base}/email`, { method: "PUT", json: emailBody, params: { kind: "email" } });
        expect(response.status).toBe(409);
        expect(response.body.code).toBe("SETTINGS_KEY_MISSING");
        expect(await settingsDoc()).toBeNull();
    });

    it("test endpoints return { ok, detail }; detail never holds a secret; nothing real is sent", async () => {
        const { owner } = await world();
        const test = (kind: string, json?: unknown) => call(integrationTest, owner, `${base}/${kind}/test`, { method: "POST", json: json ?? {}, params: { kind } });

        expect((await test("whatsapp")).body).toMatchObject({ ok: false, detail: expect.stringMatching(/not set up/) });
        expect((await test("email")).body).toMatchObject({ ok: false });

        await call(integrationPut, owner, `${base}/whatsapp`, { method: "PUT", json: whatsappBody, params: { kind: "whatsapp" } });
        await call(integrationPut, owner, `${base}/email`, { method: "PUT", json: emailBody, params: { kind: "email" } });

        const connected = await test("whatsapp");
        expect(connected.body).toEqual({ ok: true, detail: expect.stringContaining("Connected to WhatsApp (+91 98765 43210)") });
        const sent = await test("whatsapp", { to: "9876500000" });
        expect(sent.body).toMatchObject({ ok: true, detail: expect.stringContaining("Test message sent") });
        const message = fetchMock.mock.calls.map(([, init]) => init?.body).filter(Boolean).map((b) => JSON.parse(b)).at(-1);
        expect(message).toMatchObject({ to: "919876500000", template: { name: "service_closure_otp" } });

        fetchMock.mockImplementation(async () => new Response(JSON.stringify({ error: { message: `Invalid token ${TOKEN_PLAIN} for ${APP_SECRET_PLAIN}` } }), { status: 401 }));
        const refused = await test("whatsapp");
        expect(refused.body.ok).toBe(false);
        expect(refused.body.detail).not.toContain(TOKEN_PLAIN);
        expect(refused.body.detail).not.toContain(APP_SECRET_PLAIN);

        expect((await test("email")).body).toEqual({ ok: true, detail: expect.stringContaining("smtp.firm.test") });
        expect((await test("email", { to: "me@firm.test" })).body).toEqual({ ok: true, detail: "Test email sent. Check the inbox." });
        expect(hoisted.sendMail.mock.calls.at(-1)![0]).toMatchObject({ to: "me@firm.test" });
        hoisted.verify.mockRejectedValue(Object.assign(new Error(`Invalid login for ${SMTP_PASSWORD_PLAIN}`), { code: "EAUTH" }));
        const badLogin = await test("email");
        expect(badLogin.body).toEqual({ ok: false, detail: "Could not connect to the mail server" });

        expect((await test("storage")).body).toMatchObject({ ok: true });
        hoisted.bucketExists.mockRejectedValue(new Error("connect ECONNREFUSED"));
        expect((await test("storage")).body.ok).toBe(false);
        expect((await call(integrationTest, owner, `${base}/nothing/test`, { method: "POST", json: {}, params: { kind: "nothing" } })).status).toBe(404);
    });

    it("tally: GET returns { available, collections }, PUT stores the choice and audits it; \"all\" is stored literally and is no filter", async () => {
        const { owner } = await world();
        const db = await getDb();
        await db.collection("tally_a").insertOne({ x: 1 });
        await db.collection("tally_b").insertOne({ x: 1 });
        const get = await call(tallyGet, owner, "/api/owner/settings/tally");
        expect(get.body.collections).toBe("all");
        expect(get.body.available).toEqual(expect.arrayContaining(["tally_a", "tally_b"]));
        expect(get.body.available.some((name: string) => name.startsWith("system."))).toBe(false);

        const put = await call(tallyPut, owner, "/api/owner/settings/tally", { method: "PUT", json: { collections: ["tally_a"] } });
        expect(put.body).toEqual({ collections: ["tally_a"] });
        expect((await call(tallyGet, owner, "/api/owner/settings/tally")).body.collections).toEqual(["tally_a"]);
        expect((await auditEntries()).at(-1)).toMatchObject({ item: "tally", after: { collections: ["tally_a"] } });

        await call(tallyPut, owner, "/api/owner/settings/tally", { method: "PUT", json: { collections: "all" } });
        expect((await db.collection("installSettings").findOne({ _id: "integrations" as any }))!.tally).toEqual({ collections: "all" });
        expect((await call(tallyPut, owner, "/api/owner/settings/tally", { method: "PUT", json: { collections: ["nope"] } })).status).toBe(400);

        // Tally Billing: "all" searches every collection (the firm's own list is empty and not consulted); an empty choice is no access.
        expect(await allowedTallyCollections({ accessibleTallyCollections: [] })).toBe("all");
        const search = () => call(billingGet, owner, "/api/tally/billing-data?q=abcd");
        expect((await search()).status).toBe(200);
        await call(tallyPut, owner, "/api/owner/settings/tally", { method: "PUT", json: { collections: [] } });
        expect((await search()).status).toBe(403);
        await call(tallyPut, owner, "/api/owner/settings/tally", { method: "PUT", json: { collections: ["tally_a"] } });
        expect(await allowedTallyCollections({})).toEqual(["tally_a"]);
        expect((await search()).status).toBe(200);
        process.env.SMARTCARE_EDITION = "saas";
        expect(await allowedTallyCollections({ accessibleTallyCollections: ["x"] })).toEqual(["x"]);
        expect(await allowedTallyCollections({})).toEqual([]);
        process.env.SMARTCARE_EDITION = "single-firm";
        expect((await call(tallyPut, owner, "/api/owner/settings/tally", { method: "PUT", json: { collections: 5 } })).status).toBe(400);
    });

    describe("branding", () => {
        const png = () => new File([Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)])], "logo.png", { type: "image/png" });
        const form = (fields: Record<string, string | File>) => {
            const f = new FormData();
            for (const [key, value] of Object.entries(fields)) f.set(key, value);
            return f;
        };

        it("saves the firm name and a logo through the storage client, audits it, and keeps poweredBy off the request", async () => {
            const { owner, firm } = await world();
            const response = await call(brandingPut, owner, "/api/owner/settings/branding", { method: "PUT", form: form({ firmName: "  Acme Pvt Ltd ", logo: png(), poweredBy: "false" }) });

            expect(response.status).toBe(200);
            expect(response.body.branding).toMatchObject({ firmName: "Acme Pvt Ltd", poweredBy: true });
            expect(response.body.branding.logoUrl).toMatch(/\/branding\/logo-\d+\.png$/);
            expect(hoisted.putObject).toHaveBeenCalledTimes(1);
            expect(hoisted.putObject.mock.calls[0][1]).toMatch(/^branding\/logo-\d+\.png$/);
            expect((await (await getDb()).collection("firms").findOne({ _id: firm }))!.name).toBe("Acme Pvt Ltd");
            expect((await auditEntries()).at(-1)).toMatchObject({ item: "branding", before: { firmName: "Acme Electronics" }, after: { firmName: "Acme Pvt Ltd" } });
        });

        it("a second logo replaces and removes the first; a name-only change keeps the logo", async () => {
            const { owner } = await world();
            await call(brandingPut, owner, "/api/owner/settings/branding", { method: "PUT", form: form({ logo: png() }) });
            await new Promise((resolve) => setTimeout(resolve, 5));
            await call(brandingPut, owner, "/api/owner/settings/branding", { method: "PUT", form: form({ logo: png() }) });
            expect(hoisted.removeObject).toHaveBeenCalledTimes(1);
            const nameOnly = await call(brandingPut, owner, "/api/owner/settings/branding", { method: "PUT", form: form({ firmName: "Renamed" }) });
            expect(nameOnly.body.branding).toMatchObject({ firmName: "Renamed", logoUrl: expect.stringContaining("/branding/logo-") });
            expect(hoisted.putObject).toHaveBeenCalledTimes(2);
        });

        it("refuses an oversized file, a file that is not an image, any SVG, and an empty request", async () => {
            const { owner } = await world();
            const put = (f: FormData) => call(brandingPut, owner, "/api/owner/settings/branding", { method: "PUT", form: f });
            const big = new File([Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(2 * 1024 * 1024)])], "big.png", { type: "image/png" });
            expect((await put(form({ logo: big }))).body.fields.logo).toMatch(/2 MB/);
            expect((await put(form({ logo: new File(["MZ not an image"], "x.png", { type: "image/png" }) }))).status).toBe(400);
            expect((await put(form({ logo: new File(['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'], "x.svg", { type: "image/svg+xml" }) }))).status).toBe(400);
            expect((await put(form({ logo: new File(['<svg xmlns="http://www.w3.org/2000/svg"><rect/></svg>'], "ok.svg", { type: "image/svg+xml" }) }))).status).toBe(400); // even a harmless SVG: it can carry script
            expect((await put(form({ logo: new File(['<svg/onload=alert(1)>'], "x.svg", { type: "image/svg+xml" }) }))).status).toBe(400);
            expect((await put(new FormData())).status).toBe(400);
            expect(hoisted.putObject).not.toHaveBeenCalled();
        });
    });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("firm WhatsApp inbox (single-firm, module whatsapp-notifications)", () => {
    const inbox = "/api/firm-admin/whatsapp";

    async function world(modules?: string[]) {
        singleFirm(modules);
        const firm = await seedFirm();
        const owner = await seedUser(firm, "owner");
        const admin = await seedUser(firm, "firmAdmin");
        const employee = await seedUser(firm, "employee");
        await updateWhatsAppSettings(whatsappBody, ownerCtx());
        return { owner, admin, employee };
    }

    it("the owner and firm admins read the inbox and reply from the firm's own number; an employee cannot", async () => {
        const { owner, admin, employee } = await world();
        const db = await getDb();
        await db.collection("whatsapp_contacts").insertOne({ waId: "919811111111", name: "Ravi", lastMessageAt: new Date(), unreadCount: 1, match: { kind: "customer", name: "Ravi", detail: null, firmId: null, refId: null } });

        for (const user of [owner, admin]) {
            const list = await call(inboxConversations, user, `${inbox}/conversations`);
            expect(list.status).toBe(200);
            expect(JSON.stringify(list.body)).toContain("919811111111");
        }
        expect((await call(inboxConversations, employee, `${inbox}/conversations`)).status).toBe(403);

        const sent = await call(inboxSendText, admin, `${inbox}/send-text`, { method: "POST", json: { to: "9811111111", text: "Your repair is ready" } });
        expect(sent.body).toEqual({ ok: true, wamid: "wamid.TEST" });
        const [url, init] = fetchMock.mock.calls.find(([u]) => String(u).includes("/messages"))!;
        expect(url).toBe("https://graph.facebook.com/v23.0/1234567890/messages");
        expect(init.headers.Authorization).toBe(`Bearer ${TOKEN_PLAIN}`);
        expect(JSON.parse(init.body)).toMatchObject({ to: "919811111111", type: "text", text: { body: "Your repair is ready" } });
        expect(await db.collection("whatsapp_messages").countDocuments({ direction: "out", "sentBy.id": String(admin._id) })).toBe(1);

        expect((await call(inboxSendText, admin, `${inbox}/send-text`, { method: "POST", json: { to: "9811111111", text: "  " } })).status).toBe(400);
    });

    it("is refused when the license has no WhatsApp module, and does not exist in SaaS", async () => {
        const off = await world(MODULE_KEYS.filter((key) => key !== "whatsapp-notifications"));
        const refused = await call(inboxConversations, off.owner, `${inbox}/conversations`);
        expect(refused.status).toBe(403);
        expect(refused.body.code).toBe("FEATURE_DISABLED");

        process.env.SMARTCARE_EDITION = "saas";
        expect((await call(inboxConversations, off.admin, `${inbox}/conversations`)).status).toBe(404);
    });
});
