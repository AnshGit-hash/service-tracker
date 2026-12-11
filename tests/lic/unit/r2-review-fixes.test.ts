// R2 review fixes (docs/REVIEW_LIC_R2.md): H2 media headers, M3 reset password policy, M4 storage edition, L6 public status limits.
import { ObjectId } from "mongodb";
import { NextRequest } from "next/server";
import { SignJWT } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({ bucketExists: vi.fn(async (_b: string) => true) }));
vi.mock("@/lib/storage/client", () => ({ getMinioClient: () => ({ bucketExists: hoisted.bucketExists }) }));

import { GET as masterMedia } from "@/app/api/master-admin/whatsapp/media/[mediaId]/route";
import { GET as healthGet } from "@/app/api/health/route";
import { GET as instanceGet } from "@/app/api/instance/route";
import { isInlineSafe, mediaHeaders } from "@/lib/whatsapp-media";
import { fetchFirmMedia } from "@/lib/services/firmWhatsApp.service";
import { resetHealthCache } from "@/lib/services/instance.service";
import { resetPasswordWithOtp, updateAnyUserPassword } from "@/lib/services/passwordReset.service";
import { issueSelectionToken } from "@/lib/security/selection-token";
import { getStorageConfig, isOwnStorageUrl, isSaasEdition } from "@/lib/storage/config";
import { getDb, resetAll } from "../../ws/helpers";

const SAVED = ["SMARTCARE_EDITION", "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "STORAGE_PUBLIC_URL", "MINIO_PUBLIC_URL", "SETTINGS_ENCRYPTION_KEY"] as const;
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

    it("an address over 60 calls a minute gets 429 on health and on instance; others are fine", async () => {
        for (let i = 0; i < 60; i++) expect((await ask(healthGet, "/api/health", "9.9.9.9")).status).not.toBe(429);
        const blocked = await ask(healthGet, "/api/health", "9.9.9.9");
        expect(blocked.status).toBe(429);
        expect(blocked.headers.get("retry-after")).toBeTruthy();
        expect((await ask(healthGet, "/api/health", "8.8.8.8")).status).not.toBe(429);

        for (let i = 0; i < 60; i++) expect((await ask(instanceGet, "/api/instance", "7.7.7.7")).status).toBe(200);
        expect((await ask(instanceGet, "/api/instance", "7.7.7.7")).status).toBe(429);
    });
});
