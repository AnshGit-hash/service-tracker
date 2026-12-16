// T-205 follow-up to docs/REVIEW_LIC_R2.md: C2 (a malformed firms.entitlements must not make the guards fail open) and
// H2 (WhatsApp attachments must never be served as an active type from the app's origin). Both groups FAIL until the fix lands.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invalidateAll } from "@/lib/entitlements/cache";
import { getDb } from "../../../ws/helpers";
import { as, envBegin, envEnd, seedInstall, type Install, type RouteModule } from "./world";

let w: Install;
const R: Record<string, RouteModule> = {};
beforeEach(async () => {
    envBegin();
    process.env.ENTITLEMENTS_ENFORCEMENT = "on";
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    R.stock = (await import("@/app/api/stock/route")) as unknown as RouteModule;
    R.employees = (await import("@/app/api/firm-admin/employees/route")) as unknown as RouteModule;
    R.firmMedia = (await import("@/app/api/firm-admin/whatsapp/media/[mediaId]/route")) as unknown as RouteModule;
    R.masterMedia = (await import("@/app/api/master-admin/whatsapp/media/[mediaId]/route")) as unknown as RouteModule;
    w = await seedInstall({ modules: ["service-requests", "contacts", "products", "companies", "employees", "whatsapp-notifications"], limits: { employees: 1 } });
});
afterEach(() => {
    envEnd();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});
afterAll(() => envEnd());

describe("C2: a malformed firm document in the firm's own DB must fail CLOSED (no module unlocked, no limit lifted)", () => {
    const BAD: [string, unknown][] = [
        ["limits is a number", { "entitlements.limits": 1 }],
        ["limits is a string", { "entitlements.limits": "unlimited" }],
        ["limits is null", { "entitlements.limits": null }],
        ["modules is a number", { "entitlements.modules": 7 }],
        ["entitlements is a string", { entitlements: "all" }],
        ["entitlements is an array", { entitlements: [] }],
    ];
    for (const [label, set] of BAD) {
        it(`${label}: stock stays 403, the employee limit still holds`, async () => {
            const db = await getDb();
            await db.collection("firms").updateOne({ _id: w.firmId }, { $set: set as never });
            invalidateAll();
            const stock = await as(R.stock, w.admin, "GET", "/api/stock");
            expect({ label, ok: stock.status >= 200 && stock.status < 300 }).toEqual({ label, ok: false });
            await as(R.employees, w.admin, "POST", "/api/firm-admin/employees", { body: { name: "A", email: "a1@acme.test", phone: "9800000001", password: "Aa1!tester-xyz-long" } });
            const over = await as(R.employees, w.admin, "POST", "/api/firm-admin/employees", { body: { name: "B", email: "b1@acme.test", phone: "9800000002", password: "Aa1!tester-xyz-long" } });
            expect({ label, status: over.status }).toEqual({ label, status: 403 });
        });
    }
    it("the firm document deleted (Firm not found) does not turn checks off either", async () => {
        const db = await getDb();
        await db.collection("firms").deleteOne({ _id: w.firmId });
        invalidateAll();
        const stock = await as(R.stock, w.admin, "GET", "/api/stock");
        expect(stock.status).toBeGreaterThanOrEqual(400);
    });
});

describe("H2: attachments are never served as an active type from the app's origin", () => {
    const serve = (mime: string) => {
        vi.stubGlobal("fetch", vi.fn(async (url: string) =>
            /\/v[\d.]+\/\d+$/.test(String(url))
                ? new Response(JSON.stringify({ url: "https://lookaside.example/file", mime_type: mime }), { status: 200 })
                : new Response("<script>alert(document.cookie)</script>", { status: 200, headers: { "content-type": mime } })));
    };
    const ACTIVE = ["text/html", "text/html; charset=utf-8", "TEXT/HTML", "image/svg+xml", "application/xhtml+xml", "text/xml", "application/xml", "text/javascript", "application/javascript", "application/x-shockwave-flash", "weird", ""];
    const SAFE = ["image/jpeg", "image/png", "application/pdf", "audio/ogg"];
    const expectLocked = (headers: Headers, mime: string) => {
        expect({ mime, type: headers.get("content-type"), cd: headers.get("content-disposition"), nosniff: headers.get("x-content-type-options") }).toEqual({ mime, type: "application/octet-stream", cd: "attachment", nosniff: "nosniff" });
        expect(headers.get("content-security-policy")).toMatch(/sandbox/);
    };
    beforeEach(() => {
        process.env.WHATSAPP_ACCESS_TOKEN = "tok";
        process.env.WHATSAPP_PHONE_NUMBER_ID = "111222333";
    });
    afterEach(() => {
        delete process.env.WHATSAPP_ACCESS_TOKEN;
        delete process.env.WHATSAPP_PHONE_NUMBER_ID;
    });

    for (const mime of ACTIVE) {
        it(`single-firm inbox route (owner), claimed "${mime}": a download, never rendered`, async () => {
            serve(mime);
            const r = await (R.firmMedia as any).GET(
                new (await import("next/server")).NextRequest("http://firm.test/api/firm-admin/whatsapp/media/123", { headers: { cookie: `token=${w.owner.token}`, host: "firm.test", "x-real-ip": "10.1.1.1" } }),
                { params: Promise.resolve({ mediaId: "123" }) },
            );
            expect(r.status).toBe(200);
            expectLocked(r.headers, mime);
        });
    }
    for (const mime of SAFE) {
        it(`single-firm inbox route, claimed "${mime}": shown inline (images, audio, PDF stay usable) with nosniff`, async () => {
            serve(mime);
            const r = await (R.firmMedia as any).GET(
                new (await import("next/server")).NextRequest("http://firm.test/api/firm-admin/whatsapp/media/123", { headers: { cookie: `token=${w.owner.token}`, host: "firm.test", "x-real-ip": "10.1.1.2" } }),
                { params: Promise.resolve({ mediaId: "123" }) },
            );
            expect(r.headers.get("content-type")).toBe(mime);
            expect(r.headers.get("x-content-type-options")).toBe("nosniff");
        });
    }
    it("SaaS master-admin route: same rules", async () => {
        process.env.SMARTCARE_EDITION = "saas";
        const { mkUser } = await import("./world");
        const master = await mkUser("masterAdmin", null, "Master-pass-12345");
        for (const mime of ["text/html", "image/svg+xml"]) {
            serve(mime);
            const r = await as(R.masterMedia, master, "GET", "/api/master-admin/whatsapp/media/123", { params: { mediaId: "123" } });
            expect(r.status).toBe(200);
        }
        serve("text/html");
        const raw = await (R.masterMedia as any).GET(
            new (await import("next/server")).NextRequest("http://smarttcare.com/api/master-admin/whatsapp/media/123", { headers: { cookie: `token=${master.token}`, host: "smarttcare.com", "x-real-ip": "10.1.1.3" } }),
            { params: Promise.resolve({ mediaId: "123" }) },
        );
        expectLocked(raw.headers, "text/html");
    });
});
