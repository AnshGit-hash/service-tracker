// Security hotfix: WhatsApp media must never be active content on the app origin.
import { NextRequest } from "next/server";
import { SignJWT } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as masterMedia } from "@/app/api/master-admin/whatsapp/media/[mediaId]/route";
import { isInlineSafe, mediaHeaders } from "@/lib/whatsapp-media";
import { getDb, resetAll } from "./helpers";

let savedToken: string | undefined;
beforeEach(async () => {
    savedToken = process.env.WHATSAPP_ACCESS_TOKEN;
    process.env.WHATSAPP_ACCESS_TOKEN = "tok";
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await resetAll();
});
afterEach(() => {
    if (savedToken === undefined) delete process.env.WHATSAPP_ACCESS_TOKEN;
    else process.env.WHATSAPP_ACCESS_TOKEN = savedToken;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

/** Meta answers the media lookup, then the download with the sender's claimed type. */
function stubMeta(mime: string) {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (String(url).includes("download.test") ? new Response("<script>alert(1)</script>", { headers: { "content-type": mime } }) : new Response(JSON.stringify({ url: "https://download.test/f", mime_type: mime }), { status: 200 }))));
}

describe("WhatsApp media headers", () => {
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

    it("audio is an explicit list: what WhatsApp delivers plays inline, any other audio/* is a download", () => {
        for (const type of ["audio/ogg", "audio/mpeg", "audio/mp4", "audio/aac", "audio/amr"]) {
            expect(mediaHeaders(type), type).toMatchObject({ "Content-Type": type, "Content-Disposition": "inline" });
        }
        // Voice notes arrive with a codec parameter.
        expect(mediaHeaders("audio/ogg; codecs=opus")).toMatchObject({ "Content-Type": "audio/ogg", "Content-Disposition": "inline" });
        for (const type of ["audio/x+xml", "audio/svg+xml", "audio/html", "audio/unknown"]) {
            expect(mediaHeaders(type), type).toMatchObject({ "Content-Type": "application/octet-stream", "Content-Disposition": "attachment" });
        }
    });

    it("the master-admin route serves HTML and SVG as downloads and a JPEG inline, and still requires a master admin", async () => {
        const db = await getDb();
        const { insertedId } = await db.collection("users").insertOne({ role: "masterAdmin", status: "active", name: "M", email: "m@x.test", firmId: null });
        const jwt = await new SignJWT({ id: String(insertedId), role: "masterAdmin" }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode(process.env.JWT_SECRET_KEY!));
        const get = (headers: Record<string, string>) => masterMedia(new NextRequest("http://x.test/api/master-admin/whatsapp/media/12345", { headers }), { params: Promise.resolve({ mediaId: "12345" }) });
        const authed = () => get({ authorization: `Bearer ${jwt}` });
        for (const mime of ["text/html", "image/svg+xml"]) {
            stubMeta(mime);
            const response = await authed();
            expect(response.headers.get("content-type"), mime).toBe("application/octet-stream");
            expect(response.headers.get("content-disposition")).toBe("attachment");
            expect(response.headers.get("x-content-type-options")).toBe("nosniff");
            expect(response.headers.get("content-security-policy")).toMatch(/^sandbox/);
        }
        stubMeta("image/jpeg");
        const image = await authed();
        expect(image.headers.get("content-type")).toBe("image/jpeg");
        expect(image.headers.get("content-disposition")).toBe("inline");
        expect((await get({})).status).toBeGreaterThanOrEqual(401);
    });
});
