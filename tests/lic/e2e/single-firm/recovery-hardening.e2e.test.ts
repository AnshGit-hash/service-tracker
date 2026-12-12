// T-205 / review H1 + L2: what happens AFTER a recovery token is redeemed. The old owner is told (WhatsApp and e-mail, both mocked),
// every session the owner already had is dead, and an e-mail that belongs to someone else is refused WITHOUT using up the token.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
    sendWhatsAppMessage: vi.fn(async (_p: unknown) => true),
    sendMail: vi.fn(async (_m: Record<string, unknown>) => ({})),
}));
vi.mock("@/lib/whatsapp-utils", async () => ({
    ...(await vi.importActual<typeof import("@/lib/whatsapp-utils")>("@/lib/whatsapp-utils")),
    sendWhatsAppMessage: hoisted.sendWhatsAppMessage,
}));
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail: hoisted.sendMail, verify: async () => true }) } }));

import { signRecoveryToken } from "@/lib/license/issuer";
import { invalidateSettingsCache } from "@/lib/integrations/settings-store";
import { getDb } from "../../../ws/helpers";
import { TEST_KID, TEST_PRIVATE_KEY_PEM } from "../../fixtures/test-keys";
import { as, call, envBegin, envEnd, HOST, installDoc, OWNER_PW, seedInstall, type Install, type RouteModule } from "./world";

let recover: RouteModule;
let login: RouteModule;
let products: RouteModule;
let license: RouteModule;
let w: Install;
const KEY = { privateKeyPem: TEST_PRIVATE_KEY_PEM, kid: TEST_KID };
const NEW_PW = "Recovered-pass-5678";
const token = () => signRecoveryToken({ lid: "LIC-2026-0042", domain: HOST, now: new Date() }, KEY).token;
const redeem = (t: string, body: Record<string, unknown> = {}) => call(recover, "POST", "/api/license/recover", { body: { token: t, newPassword: NEW_PW, ...body }, headers: { host: HOST } });

beforeEach(async () => {
    envBegin();
    process.env.ENTITLEMENTS_ENFORCEMENT = "on";
    process.env.WHATSAPP_ACCESS_TOKEN = "tok";
    process.env.WHATSAPP_PHONE_NUMBER_ID = "111222333";
    process.env.SMTP_HOST = "smtp.firm.test";
    process.env.SMTP_FROM = "no-reply@firm.test";
    hoisted.sendWhatsAppMessage.mockReset().mockResolvedValue(true);
    hoisted.sendMail.mockReset().mockResolvedValue({});
    invalidateSettingsCache();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    recover = (await import("@/app/api/license/recover/route")) as unknown as RouteModule;
    login = (await import("@/app/api/auth/login/route")) as unknown as RouteModule;
    products = (await import("@/app/api/firm-admin/products/route")) as unknown as RouteModule;
    license = (await import("@/app/api/license/route")) as unknown as RouteModule;
    w = await seedInstall({ lid: "LIC-2026-0042" });
});
afterEach(() => {
    envEnd();
    for (const k of ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "SMTP_HOST", "SMTP_FROM"]) delete process.env[k];
    vi.restoreAllMocks();
});
afterAll(() => envEnd());

describe("owner notified on redemption", () => {
    it("WhatsApp to the OLD phone and e-mail to the OLD address (not the new ones), naming the license, with no secret in the text", async () => {
        const db = await getDb();
        const before = await db.collection("users").findOne({ _id: w.owner.id });
        const r = await redeem(token(), { newEmail: "attacker-or-new@acme.test", newPhone: "9876500001" });
        expect(r.status).toBe(200);
        const wa = hoisted.sendWhatsAppMessage.mock.calls[0][0] as { recipient_mobile_number: string; messages: unknown[] };
        expect(wa.recipient_mobile_number).toContain(String(before!.phone));
        expect(JSON.stringify(wa)).toContain("LIC-2026-0042");
        expect(hoisted.sendMail).toHaveBeenCalledTimes(1);
        const mail = hoisted.sendMail.mock.calls[0][0] as { to: string; text: string };
        expect(mail.to).toBe(before!.email);
        for (const text of [JSON.stringify(wa), mail.text]) {
            expect(text).not.toContain(NEW_PW);
            expect(text).not.toContain("attacker-or-new@acme.test");
        }
        expect((await installDoc()).recoveryNotice).toMatchObject({ lid: "LIC-2026-0042", channels: expect.arrayContaining(["whatsapp", "email"]) });
    });

    it("a failing sender never undoes the recovery", async () => {
        hoisted.sendWhatsAppMessage.mockRejectedValue(new Error("meta down"));
        hoisted.sendMail.mockRejectedValue(new Error("smtp down"));
        expect((await redeem(token())).status).toBe(200);
        expect((await call(login, "POST", "/api/auth/login", { body: { identifier: w.owner.email, password: NEW_PW }, headers: { host: HOST } })).status).toBe(200);
    });

    it("nothing is set up: nobody is contacted, the recovery still works", async () => {
        for (const k of ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "SMTP_HOST", "SMTP_FROM"]) delete process.env[k];
        invalidateSettingsCache();
        expect((await redeem(token())).status).toBe(200);
        expect(hoisted.sendWhatsAppMessage).not.toHaveBeenCalled();
        expect(hoisted.sendMail).not.toHaveBeenCalled();
    });
});

describe("old sessions are rejected after redemption", () => {
    it("a token the owner (or whoever stole the session) held before the recovery stops working; a fresh sign-in works", async () => {
        // a real sign-in token (it carries iat; the harness-signed ones do not)
        const heldLogin = await call(login, "POST", "/api/auth/login", { body: { identifier: w.owner.email, password: OWNER_PW }, headers: { host: HOST } });
        const held = { ...w.owner, token: heldLogin.body.token };
        expect((await as(license, held, "GET", "/api/license")).status).toBe(200);
        await new Promise((resolve) => setTimeout(resolve, 1200)); // JWT iat has one-second resolution
        expect((await redeem(token())).status).toBe(200);
        const old = await as(license, held, "GET", "/api/license");
        expect(old.status).toBe(401);
        const fresh = await call(login, "POST", "/api/auth/login", { body: { identifier: w.owner.email, password: NEW_PW }, headers: { host: HOST } });
        expect(fresh.status).toBe(200);
        expect((await call(license, "GET", "/api/license", { token: fresh.body.token, headers: { host: HOST } })).status).toBe(200);
        expect((await call(login, "POST", "/api/auth/login", { body: { identifier: w.owner.email, password: OWNER_PW }, headers: { host: HOST } })).status).toBe(401);
    }, 15000);

    it("other users' sessions are untouched", async () => {
        await new Promise((resolve) => setTimeout(resolve, 1200));
        await redeem(token());
        expect((await as(products, w.admin, "GET", "/api/firm-admin/products")).status).toBe(200);
    }, 15000);
});

describe("EMAIL_IN_USE", () => {
    it("an e-mail used by another account (admin or employee, any case) is 409 EMAIL_IN_USE, the token stays valid and nothing changes", async () => {
        const t = token();
        const db = await getDb();
        const before = await db.collection("users").findOne({ _id: w.owner.id });
        for (const email of [w.admin.email, w.employee.email.toUpperCase()]) {
            const r = await redeem(t, { newEmail: email });
            expect({ status: r.status, code: r.body.code }).toEqual({ status: 409, code: "EMAIL_IN_USE" });
        }
        const after = await db.collection("users").findOne({ _id: w.owner.id });
        expect({ password: after!.password, email: after!.email }).toEqual({ password: before!.password, email: before!.email });
        expect((await installDoc()).usedRecoveryNonces).toHaveLength(0);
        expect(hoisted.sendMail).not.toHaveBeenCalled();
        expect((await redeem(t, { newEmail: "free.address@acme.test" })).status).toBe(200); // the very same token still works
    });

    it("the owner's own current e-mail is allowed", async () => {
        expect((await redeem(token(), { newEmail: w.owner.email })).status).toBe(200);
    });
});
