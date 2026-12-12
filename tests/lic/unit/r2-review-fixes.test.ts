// R2 review fixes (docs/REVIEW_LIC_R2.md): H2 media headers, M3 reset password policy, M4 storage edition, L6 public status limits.
import { ObjectId } from "mongodb";
import { NextRequest } from "next/server";
import { SignJWT } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
    bucketExists: vi.fn(async (_b: string) => true),
    lookup: vi.fn(async (_host: string, _options?: unknown): Promise<{ address: string }[]> => [{ address: "93.184.216.34" }]),
    createTransport: vi.fn(),
    sendMail: vi.fn(async () => ({})),
    verify: vi.fn(async () => true),
}));
vi.mock("node:dns/promises", async (importActual) => ({ ...(await importActual<typeof import("node:dns/promises")>()), lookup: hoisted.lookup }));
vi.mock("nodemailer", () => ({
    default: { createTransport: (options: unknown) => (hoisted.createTransport(options), { sendMail: hoisted.sendMail, verify: hoisted.verify }) },
}));
vi.mock("@/lib/storage/client", () => ({ getMinioClient: () => ({ bucketExists: hoisted.bucketExists }) }));

import { GET as masterMedia } from "@/app/api/master-admin/whatsapp/media/[mediaId]/route";
import { GET as healthGet } from "@/app/api/health/route";
import { GET as instanceGet } from "@/app/api/instance/route";
import { isFounderHosted, isNonPublicAddress, sendEmail, testEmail } from "@/lib/integrations/email";
import { setLicenseState } from "@/lib/license/state";
import { isInlineSafe, mediaHeaders } from "@/lib/whatsapp-media";
import { fetchFirmMedia } from "@/lib/services/firmWhatsApp.service";
import { resetHealthCache } from "@/lib/services/instance.service";
import { resetPasswordWithOtp, updateAnyUserPassword } from "@/lib/services/passwordReset.service";
import { issueSelectionToken } from "@/lib/security/selection-token";
import { getStorageConfig, isOwnStorageUrl, isSaasEdition } from "@/lib/storage/config";
import { getDb, resetAll } from "../../ws/helpers";

const SAVED = ["SMARTCARE_EDITION", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "STORAGE_PUBLIC_URL", "MINIO_PUBLIC_URL", "SETTINGS_ENCRYPTION_KEY", "FOUNDER_HOSTED", "SMTP_HOST", "SMTP_FROM", "SMTP_PORT"] as const;
const saved: Record<string, string | undefined> = {};

beforeEach(async () => {
    for (const name of SAVED) {
        saved[name] = process.env[name];
        delete process.env[name];
    }
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await resetAll();
    resetHealthCache();
});
afterEach(() => {
    for (const name of SAVED) {
        if (saved[name] === undefined) delete process.env[name];
        else process.env[name] = saved[name];
    }
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

/** Meta answers the media lookup, then the download with the sender's claimed type. */
function stubMeta(mime: string) {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (String(url).includes("download.test") ? new Response("<script>alert(1)</script>", { headers: { "content-type": mime } }) : new Response(JSON.stringify({ url: "https://download.test/f", mime_type: mime }), { status: 200 }))));
}

describe("H2: WhatsApp media is never active content on the app origin", () => {
    it("only passive types are inline; the rest is an octet-stream download; always nosniff and a sandbox CSP", () => {
        for (const type of ["image/jpeg", "image/png", "image/webp", "image/gif", "audio/ogg", "audio/mpeg", "video/mp4", "application/pdf"]) {
            expect(mediaHeaders(type), type).toMatchObject({ "Content-Type": type, "Content-Disposition": "inline" });
        }
        for (const type of ["text/html", "text/html; charset=utf-8", "image/svg+xml", "application/xhtml+xml", "text/xml", "application/javascript", "application/octet-stream", "", null, undefined, "TEXT/HTML", "text/html\r\nSet-Cookie: x=1", "audio/../html"]) {
            expect(mediaHeaders(type), String(type)).toMatchObject({ "Content-Type": "application/octet-stream", "Content-Disposition": "attachment" });
        }
        const headers = mediaHeaders("text/html");
        expect(headers["X-Content-Type-Options"]).toBe("nosniff");
        expect(headers["Content-Security-Policy"]).toMatch(/^sandbox/);
        expect(isInlineSafe("image/svg+xml")).toBe(false);
        expect(mediaHeaders("IMAGE/PNG; x=1")["Content-Type"]).toBe("image/png");
    });

    it("the single-firm inbox route serves an HTML document as a download", async () => {
        process.env.WHATSAPP_ACCESS_TOKEN = "tok";
        process.env.WHATSAPP_PHONE_NUMBER_ID = "123";
        stubMeta("text/html");
        const response = await fetchFirmMedia("12345");
        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toBe("application/octet-stream");
        expect(response.headers.get("content-disposition")).toBe("attachment");
        expect(response.headers.get("x-content-type-options")).toBe("nosniff");
        expect(response.headers.get("content-security-policy")).toMatch(/^sandbox/);
        stubMeta("image/jpeg");
        const image = await fetchFirmMedia("12345");
        expect(image.headers.get("content-type")).toBe("image/jpeg");
        expect(image.headers.get("content-disposition")).toBe("inline");
    });

    it("the SaaS master-admin route serves an HTML document and an SVG as downloads, a JPEG inline", async () => {
        process.env.WHATSAPP_ACCESS_TOKEN = "tok";
        const db = await getDb();
        const { insertedId } = await db.collection("users").insertOne({ role: "masterAdmin", status: "active", name: "M", email: "m@x.test", firmId: null });
        const jwt = await new SignJWT({ id: String(insertedId), role: "masterAdmin" }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode(process.env.JWT_SECRET_KEY!));
        const get = () => masterMedia(new NextRequest("http://x.test/api/master-admin/whatsapp/media/12345", { headers: { authorization: `Bearer ${jwt}` } }), { params: Promise.resolve({ mediaId: "12345" }) });
        for (const mime of ["text/html", "image/svg+xml"]) {
            stubMeta(mime);
            const response = await get();
            expect(response.headers.get("content-type"), mime).toBe("application/octet-stream");
            expect(response.headers.get("content-disposition")).toBe("attachment");
            expect(response.headers.get("x-content-type-options")).toBe("nosniff");
        }
        stubMeta("image/jpeg");
        const image = await get();
        expect(image.headers.get("content-type")).toBe("image/jpeg");
        expect(image.headers.get("content-security-policy")).toMatch(/^sandbox/);
    });
});

describe("M3: a reset cannot set a weak master password on a single-firm install", () => {
    async function user(role: string) {
        const { insertedId } = await (await getDb()).collection("users").insertOne({ role, status: "active", name: "U", email: `${role}@x.test`, phone: "9876543210", password: "old", firmId: new ObjectId() });
        return String(insertedId);
    }
    const reset = (id: string, newPassword: string) => resetPasswordWithOtp({ selectedUserId: issueSelectionToken(id, "password-reset"), otp: "000000", newPassword, ip: "1.1.1.1" });

    it("owner and firm admin: 12+ characters with letters and digits (the policy is checked before the code is used)", async () => {
        process.env.SMARTCARE_EDITION = "single-firm";
        for (const role of ["owner", "firmAdmin"]) {
            const id = await user(role);
            await expect(reset(id, "abc123")).rejects.toMatchObject({ status: 400, message: expect.stringContaining("12 characters") });
            await expect(reset(id, "onlyletterslong")).rejects.toMatchObject({ status: 400, extra: { code: "VALIDATION" } });
            await expect(reset(id, "Strong-pass-1234")).rejects.not.toMatchObject({ extra: { code: "VALIDATION" } }); // goes on to the (wrong) code
            await expect(updateAnyUserPassword(id, "abc123")).rejects.toThrow(/12 characters/);
            await expect(updateAnyUserPassword(id, "Strong-pass-1234")).resolves.toBeTruthy();
        }
    });

    it("an employee keeps the 6-character rule on a single-firm install, and SaaS is unchanged", async () => {
        process.env.SMARTCARE_EDITION = "single-firm";
        const employee = await user("employee");
        await expect(updateAnyUserPassword(employee, "abc123")).resolves.toBeTruthy();
        delete process.env.SMARTCARE_EDITION;
        const admin = await user("firmAdmin");
        await expect(updateAnyUserPassword(admin, "abc123")).resolves.toBeTruthy();
    });
});

describe("M4: storage follows the build's edition", () => {
    it("single-firm never defaults to, or trusts, the Founder's storage domain", () => {
        process.env.SMARTCARE_EDITION = "single-firm";
        expect(isSaasEdition()).toBe(false);
        const config = getStorageConfig();
        expect(config.publicOrigin).not.toContain("smarttcare");
        expect(config.acceptedBases.join(",")).not.toContain("smarttcare");
        expect(isOwnStorageUrl("https://storage.smarttcare.com/smart-care/photos/x.jpg")).toBe(false);
    });

    it("without the variable it is the SaaS edition, as before", () => {
        expect(isSaasEdition()).toBe(true);
        expect(getStorageConfig().publicOrigin).toBe("https://storage.smarttcare.com");
        expect(isOwnStorageUrl("https://storage.smarttcare.com/smart-care/photos/x.jpg")).toBe(true);
    });

    it("an explicit env object still selects the edition (for tests)", () => {
        expect(isSaasEdition({ SMARTCARE_EDITION: "single-firm" })).toBe(false);
        expect(isSaasEdition({})).toBe(true);
    });
});

describe("L6: public status endpoints", () => {
    const ask = (route: (request: NextRequest) => Promise<Response>, path: string, ip: string) => route(new NextRequest(`http://x.test${path}`, { headers: { "x-real-ip": ip } }));

    it("health pings storage at most once in a few seconds, whoever asks", async () => {
        hoisted.bucketExists.mockClear();
        for (let i = 0; i < 5; i++) await ask(healthGet, "/api/health", `10.0.0.${i}`);
        expect(hoisted.bucketExists).toHaveBeenCalledTimes(1);
    });

    it("health is never rate limited; instance is 60 a minute per address, and 600 for the shared unknown address", async () => {
        for (let i = 0; i < 70; i++) expect((await ask(healthGet, "/api/health", "9.9.9.9")).status).not.toBe(429);

        for (let i = 0; i < 60; i++) expect((await ask(instanceGet, "/api/instance", "7.7.7.7")).status).toBe(200);
        const blocked = await ask(instanceGet, "/api/instance", "7.7.7.7");
        expect(blocked.status).toBe(429);
        expect(blocked.headers.get("retry-after")).toBeTruthy();
        expect((await ask(instanceGet, "/api/instance", "8.8.8.8")).status).toBe(200);

        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const anonymous = () => instanceGet(new NextRequest("http://x.test/api/instance"));
        for (let i = 0; i < 70; i++) expect((await anonymous()).status).toBe(200); // past 60, still inside the shared 600
        expect(warn.mock.calls.filter((c) => String(c[0]).includes("CLIENT_IP_HEADER"))).toHaveLength(1);
    });
});

describe("L8: a Founder-hosted copy never connects to a private mail server", () => {
    beforeEach(() => {
        process.env.SMARTCARE_EDITION = "single-firm";
        process.env.SMTP_HOST = "mail.firm.test";
        process.env.SMTP_FROM = "no-reply@firm.test";
        hoisted.lookup.mockReset().mockResolvedValue([{ address: "93.184.216.34" }]);
        hoisted.createTransport.mockClear();
        hoisted.sendMail.mockClear();
        hoisted.verify.mockClear();
        vi.spyOn(console, "info").mockImplementation(() => undefined);
    });
    afterEach(() => setLicenseState({ kind: "not-applicable" } as never));

    it("classifies loopback, private, link-local, metadata, CGNAT, multicast and IPv6 equivalents as non-public", () => {
        for (const bad of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255", "::1", "::", "fe80::1", "fc00::1", "fd12::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "ff02::1", "nonsense"]) {
            expect(isNonPublicAddress(bad), bad).toBe(true);
        }
        for (const good of ["93.184.216.34", "8.8.8.8", "172.32.0.1", "100.63.255.255", "2606:4700::1111", "::ffff:8.8.8.8"]) {
            expect(isNonPublicAddress(good), good).toBe(false);
        }
    });

    it("founder-hosted by flag or by the license; not otherwise, and never in SaaS", () => {
        expect(isFounderHosted()).toBe(false);
        process.env.FOUNDER_HOSTED = "true";
        expect(isFounderHosted()).toBe(true);
        delete process.env.FOUNDER_HOSTED;
        setLicenseState({ kind: "active", license: { payload: { hosting: "founder" } } } as never);
        expect(isFounderHosted()).toBe(true);
        setLicenseState({ kind: "active", license: { payload: { hosting: "self" } } } as never);
        expect(isFounderHosted()).toBe(false);
        process.env.FOUNDER_HOSTED = "true";
        delete process.env.SMARTCARE_EDITION;
        expect(isFounderHosted()).toBe(false);
    });

    it("test and real sends refuse a name that resolves to a private address (even one of several), with the one generic message", async () => {
        process.env.FOUNDER_HOSTED = "true";
        for (const records of [[{ address: "127.0.0.1" }], [{ address: "93.184.216.34" }, { address: "169.254.169.254" }], [{ address: "10.0.0.5" }]]) {
            hoisted.lookup.mockResolvedValue(records);
            expect(await testEmail()).toEqual({ ok: false, detail: "Could not connect to the mail server" });
            expect(await sendEmail({ to: "a@b.test", subject: "s", text: "t" })).toBe(false);
        }
        process.env.SMTP_HOST = "169.254.169.254"; // a literal address needs no lookup
        expect(await testEmail()).toEqual({ ok: false, detail: "Could not connect to the mail server" });
        expect(hoisted.createTransport).not.toHaveBeenCalled();
        expect(hoisted.verify).not.toHaveBeenCalled();
        expect(hoisted.sendMail).not.toHaveBeenCalled();
    });

    it("a public name connects to the resolved address (pinned), keeping the name for TLS", async () => {
        process.env.FOUNDER_HOSTED = "true";
        expect((await testEmail()).ok).toBe(true);
        expect(hoisted.createTransport).toHaveBeenCalledWith(expect.objectContaining({ host: "93.184.216.34", tls: { servername: "mail.firm.test" } }));
        expect(await sendEmail({ to: "a@b.test", subject: "s", text: "t" })).toBe(true);
    });

    it("a self-hosted install may use a mail server on its own network", async () => {
        hoisted.lookup.mockResolvedValue([{ address: "192.168.1.20" }]);
        process.env.SMTP_HOST = "192.168.1.20";
        expect((await testEmail()).ok).toBe(true);
        expect(hoisted.lookup).not.toHaveBeenCalled();
        expect(hoisted.createTransport).toHaveBeenCalledWith(expect.objectContaining({ host: "192.168.1.20" }));
        expect(await sendEmail({ to: "a@b.test", subject: "s", text: "t" })).toBe(true);
    });
});
