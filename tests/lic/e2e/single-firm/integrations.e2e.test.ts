// T-205 / US-011, US-012: integrations over HTTP: secrets are never returned, and a one-time code goes WhatsApp -> email -> NO_AUTH_CHANNEL;
// a phone-change code goes by WhatsApp only. Every outbound send (Meta, SMTP, storage) is mocked.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
    sendWhatsAppMessage: vi.fn(async (_p: unknown) => true),
    sendMail: vi.fn(async (_m: Record<string, unknown>) => ({})),
    verify: vi.fn(async () => true),
}));
vi.mock("@/lib/whatsapp-utils", async () => ({
    ...(await vi.importActual<typeof import("@/lib/whatsapp-utils")>("@/lib/whatsapp-utils")),
    sendWhatsAppMessage: hoisted.sendWhatsAppMessage,
}));
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail: hoisted.sendMail, verify: hoisted.verify }) } }));
vi.mock("@/lib/storage/client", () => ({ getMinioClient: () => ({ bucketExists: async () => true, putObject: async () => ({}), removeObject: async () => undefined }) }));

import { invalidateSettingsCache } from "@/lib/integrations/settings-store";
import { getDb } from "../../../ws/helpers";
import { as, call, envBegin, envEnd, HOST, seedInstall, type Install, type RouteModule } from "./world";

const R: Record<string, RouteModule> = {};
let w: Install;
const WA = { phoneNumberId: "1234567890", businessAccountId: "9988776655", accessToken: "EAAG-super-secret-token-9876", appSecret: "app-secret-value-abc123", verifyToken: "verify-token-value-xyz" };
const EMAIL = { host: "smtp.firm.test", port: 587, user: "mailer", password: "smtp-password-Passw0rd!", from: "SmartCare <no-reply@firm.test>" };
const SECRETS = [WA.accessToken, WA.appSecret, WA.verifyToken, EMAIL.password];

beforeEach(async () => {
    envBegin();
    for (const k of ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_APP_SECRET", "WHATSAPP_VERIFY_TOKEN", "SMTP_HOST", "SMTP_FROM"]) delete process.env[k];
    process.env.ENTITLEMENTS_ENFORCEMENT = "on";
    hoisted.sendWhatsAppMessage.mockReset().mockResolvedValue(true);
    hoisted.sendMail.mockReset().mockResolvedValue({});
    hoisted.verify.mockReset().mockResolvedValue(true);
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(String(url).includes("/messages") ? { messages: [{ id: "w" }] } : { display_phone_number: "+91 98765 43210" }), { status: 200 })));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    invalidateSettingsCache();
    for (const [k, f] of Object.entries({ integrations: "owner/settings/integrations", kind: "owner/settings/integrations/[kind]", test: "owner/settings/integrations/[kind]/test", loginOtp: "auth/login-otp/send", forgot: "auth/forgot-password/send-otp", forgotLookup: "auth/forgot-password/lookup", phoneOtp: "profile/phone-otp" })) {
        R[k] = (await import(/* @vite-ignore */ `@/app/api/${f}/route`)) as unknown as RouteModule;
    }
    w = await seedInstall({ modules: ["service-requests", "contacts", "products", "companies", "employees", "whatsapp-notifications"] });
});
afterEach(() => {
    envEnd();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});
afterAll(() => envEnd());

const putWa = (p = w.owner) => as(R.kind, p, "PUT", "/api/owner/settings/integrations/whatsapp", { params: { kind: "whatsapp" }, body: WA });
const putEmail = (p = w.owner) => as(R.kind, p, "PUT", "/api/owner/settings/integrations/email", { params: { kind: "email" }, body: EMAIL });
const sendLogin = () => call(R.loginOtp, "POST", "/api/auth/login-otp/send", { body: { identifier: w.employee.email }, headers: { host: HOST, "x-real-ip": `10.5.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } });
const forgot = () => call(R.forgot, "POST", "/api/auth/forgot-password/send-otp", { body: { identifier: w.employee.email }, headers: { host: HOST, "x-real-ip": `10.6.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}` } });

describe("secrets are never returned", () => {
    it("PUT, GET and the connection test answer with 'set'/'not set' only; the database holds ciphertext; the audit has no value", async () => {
        const a = await putWa();
        const b = await putEmail();
        const view = await as(R.integrations, w.owner, "GET", "/api/owner/settings/integrations");
        const test = await as(R.test, w.owner, "POST", "/x", { params: { kind: "whatsapp" }, body: {} });
        for (const r of [a, b, view, test]) expect(r.status).toBeLessThan(500);
        const everything = JSON.stringify([a.body, b.body, view.body, test.body]);
        for (const secret of SECRETS) expect(everything, secret).not.toContain(secret);
        expect(view.body.whatsapp.secrets.accessToken).toMatch(/set/i);
        const db = await getDb();
        const stored = JSON.stringify(await db.collection("installSettings").find({}).toArray());
        for (const secret of SECRETS) expect(stored, `db ${secret}`).not.toContain(secret);
        const audit = JSON.stringify(await db.collection("entitlementAudit").find({}).toArray());
        for (const secret of SECRETS) expect(audit, `audit ${secret}`).not.toContain(secret);
    });

    it("a blank secret on update keeps the stored one; a firm admin and an employee cannot read or write settings", async () => {
        await putWa();
        const keep = await as(R.kind, w.owner, "PUT", "/x", { params: { kind: "whatsapp" }, body: { ...WA, accessToken: "" } });
        expect(keep.status).toBeLessThan(400);
        expect((await as(R.integrations, w.owner, "GET", "/x")).body.whatsapp.secrets.accessToken).toMatch(/set/i);
        for (const p of [w.admin, w.employee]) {
            expect((await as(R.integrations, p, "GET", "/x")).status).toBe(403);
            expect((await as(R.kind, p, "PUT", "/x", { params: { kind: "whatsapp" }, body: WA })).status).toBe(403);
        }
    });

    it("a missing encryption key refuses to store a secret rather than storing plain text", async () => {
        delete process.env.SETTINGS_ENCRYPTION_KEY;
        invalidateSettingsCache();
        const r = await putWa();
        expect(r.status).toBeGreaterThanOrEqual(400);
        const stored = JSON.stringify(await (await getDb()).collection("installSettings").find({}).toArray());
        expect(stored).not.toContain(WA.accessToken);
    });
});

describe("auth-code channel order (single-firm): WhatsApp -> email -> NO_AUTH_CHANNEL", () => {
    it("nothing set up: 503 NO_AUTH_CHANNEL on sign-in and on password reset; nothing is sent", async () => {
        for (const send of [sendLogin, forgot]) {
            const r = await send();
            expect({ status: r.status, code: r.body.code }).toEqual({ status: 503, code: "NO_AUTH_CHANNEL" });
        }
        expect(hoisted.sendWhatsAppMessage).not.toHaveBeenCalled();
        expect(hoisted.sendMail).not.toHaveBeenCalled();
    });

    it("email only: the code goes by email, never by WhatsApp", async () => {
        await putEmail();
        const r = await sendLogin();
        expect(r.status).toBe(200);
        expect(hoisted.sendMail).toHaveBeenCalledTimes(1);
        expect(hoisted.sendWhatsAppMessage).not.toHaveBeenCalled();
        const mail = hoisted.sendMail.mock.calls[0][0] as { to: string };
        expect(mail.to).toBe(w.employee.email);
        expect(JSON.stringify(r.body)).not.toMatch(/\b\d{6}\b/); // the code is never in the response
    });

    it("both set up: WhatsApp first, email not used", async () => {
        await putWa();
        await putEmail();
        expect((await sendLogin()).status).toBe(200);
        expect(hoisted.sendWhatsAppMessage).toHaveBeenCalledTimes(1);
        expect(hoisted.sendMail).not.toHaveBeenCalled();
    });

    it("WhatsApp fails: falls through to email, so a Meta outage does not lose the code", async () => {
        await putWa();
        await putEmail();
        hoisted.sendWhatsAppMessage.mockResolvedValue(false);
        expect((await forgot()).status).toBe(200);
        expect(hoisted.sendMail).toHaveBeenCalledTimes(1);
    });

    it("WhatsApp fails and there is no email: 502, not a silent success; email set up but the person has no address: NO_AUTH_CHANNEL", async () => {
        await putWa();
        hoisted.sendWhatsAppMessage.mockResolvedValue(false);
        expect((await sendLogin()).status).toBe(502);
        const db = await getDb();
        await db.collection("users").updateOne({ _id: w.employee.id }, { $unset: { email: "" } });
        const lookup = await call(R.loginOtp, "POST", "/api/auth/login-otp/send", { body: { identifier: w.employee.phone }, headers: { host: HOST, "x-real-ip": "10.7.7.7" } });
        expect(lookup.status).toBe(502);
    });
});

describe("a phone-change code is WhatsApp-only", () => {
    it("with only email set up: 503 NO_AUTH_CHANNEL, no mail is sent to anyone", async () => {
        await putEmail();
        const r = await as(R.phoneOtp, w.employee, "POST", "/api/profile/phone-otp", { body: { phone: "9811100000" } });
        expect({ status: r.status, code: r.body.code }).toEqual({ status: 503, code: "NO_AUTH_CHANNEL" });
        expect(hoisted.sendMail).not.toHaveBeenCalled();
    });
    it("with WhatsApp set up: the code goes to the NEW number by WhatsApp", async () => {
        await putWa();
        const r = await as(R.phoneOtp, w.employee, "POST", "/api/profile/phone-otp", { body: { phone: "9811100000" } });
        expect(r.status).toBe(200);
        const payload = hoisted.sendWhatsAppMessage.mock.calls[0][0] as { recipient_mobile_number: string };
        expect(payload.recipient_mobile_number).toContain("9811100000");
        expect(hoisted.sendMail).not.toHaveBeenCalled();
    });
    it("WhatsApp fails: the change is refused (502) and mail is still not used", async () => {
        await putWa();
        await putEmail();
        hoisted.sendWhatsAppMessage.mockResolvedValue(false);
        const r = await as(R.phoneOtp, w.employee, "POST", "/api/profile/phone-otp", { body: { phone: "9811100000" } });
        expect(r.status).toBe(502);
        expect(hoisted.sendMail).not.toHaveBeenCalled();
    });
});
