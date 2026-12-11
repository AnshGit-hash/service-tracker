// T-205 addendum: the owner keeps exports during a license lockout, /api/instance marks a damaged key's provider unverified,
// and the single-firm WhatsApp webhook stores nothing when the WhatsApp module (M18) is not licensed.
import { createHmac } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getDb } from "../../../ws/helpers";
import { mutateToken } from "./licenseForge";
import { as, call, envBegin, envEnd, HOST, installDoc, issueText, restartProcess, seedInstall, type Install, type RouteModule } from "./world";

const R: Record<string, RouteModule> = {};
let w: Install;
beforeEach(async () => {
    envBegin();
    process.env.ENTITLEMENTS_ENFORCEMENT = "on";
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const [k, f] of Object.entries({ exports: "firm-admin/exports", instance: "instance", webhook: "whatsapp/webhook", products: "firm-admin/products" })) {
        R[k] = (await import(/* @vite-ignore */ `@/app/api/${f}/route`)) as unknown as RouteModule;
    }
});
afterEach(() => {
    envEnd();
    delete process.env.WHATSAPP_APP_SECRET;
    vi.restoreAllMocks();
});
afterAll(() => envEnd());

describe("exports during a license lockout", () => {
    for (const [label, tweak] of [
        ["license MISSING", async () => (await getDb()).collection("installState").updateOne({ _id: "install" as never }, { $unset: { licenseJws: "", instanceCertJws: "", lid: "", highestSeq: "" } })],
        ["license BAD_SIGNATURE", async () => (await getDb()).collection("installState").updateOne({ _id: "install" as never }, { $set: { licenseJws: (await import("@/lib/license/format")).parseLicenseFile(mutateToken(issueText().licenseText, "license", 30))!.licenseJws } })],
    ] as const) {
        it(`${label}: the owner can list exports; a firm admin and an employee are refused`, async () => {
            w = await seedInstall();
            await tweak();
            await restartProcess();
            expect((await as(R.products, w.admin, "GET", "/api/firm-admin/products")).status).toBe(503);
            expect((await as(R.exports, w.owner, "GET", "/api/firm-admin/exports")).status).toBe(200);
            expect((await as(R.exports, w.admin, "GET", "/api/firm-admin/exports")).status).toBe(503);
            expect((await as(R.exports, w.employee, "GET", "/api/firm-admin/exports")).status).toBeGreaterThanOrEqual(403);
        });
    }
});

describe("/api/instance with a damaged stored key", () => {
    it("shows the provider from the stored text as providerVerified:false; a healthy key adds no provider fields", async () => {
        w = await seedInstall({ provider: { name: "SmartCare Support", phone: "+91 90000 00000" } });
        const good = await call(R.instance, "GET", "/api/instance", { headers: { host: HOST, "x-real-ip": "10.20.0.1" } });
        expect(good.body.licenseProblem).toBeUndefined(); // a healthy license shows no provider fields
        expect(good.body.providerVerified).toBeUndefined();
        const doc = await installDoc();
        const text = issueText({ provider: { name: "SmartCare Support", phone: "+91 90000 00000" } }).licenseText;
        const jws = (await import("@/lib/license/format")).parseLicenseFile(text)!.licenseJws;
        const damaged = (await import("@/lib/license/format")).parseLicenseFile(mutateToken(text, "license", jws.length - 6))!.licenseJws; // the signature is damaged, the text still reads
        await (await getDb()).collection("installState").updateOne({ _id: "install" as never }, { $set: { licenseJws: damaged } });
        void doc;
        await restartProcess();
        const bad = await call(R.instance, "GET", "/api/instance", { headers: { host: HOST, "x-real-ip": "10.20.0.2" } });
        expect(bad.status).toBe(200);
        expect(bad.body).toMatchObject({ providerVerified: false, licenseProblem: { code: expect.any(String) } });
        expect(JSON.stringify(bad.body)).not.toMatch(/eyJ[\w-]{20,}/); // never the key itself
    });
});

describe("single-firm WhatsApp webhook and the WhatsApp module (M18)", () => {
    const SECRET = "app-secret-value-abc123";
    const payload = (id: string) => JSON.stringify({ entry: [{ changes: [{ value: { contacts: [{ wa_id: "919876543210", profile: { name: "Cust" } }], messages: [{ from: "919876543210", id, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: "hello" } }] } }] }] });
    const post = (body: string) =>
        (R.webhook as any).POST(new NextRequest("http://firm.test/api/whatsapp/webhook", { method: "POST", body, headers: { "x-hub-signature-256": `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`, "x-real-ip": "10.21.0.1" } }));
    const stored = async () => (await getDb()).collection("whatsapp_messages").countDocuments({});

    it("M18 not licensed: a correctly signed message is acknowledged 200 'ignored' and nothing is stored", async () => {
        process.env.WHATSAPP_APP_SECRET = SECRET;
        w = await seedInstall({ modules: ["service-requests", "contacts", "products", "companies", "employees"] });
        const res = await post(payload("wamid.A1"));
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ status: "ignored" });
        expect(await stored()).toBe(0);
        // a bad signature is still refused outright
        const bad = await (R.webhook as any).POST(new NextRequest("http://firm.test/api/whatsapp/webhook", { method: "POST", body: payload("wamid.A2"), headers: { "x-hub-signature-256": "sha256=00", "x-real-ip": "10.21.0.2" } }));
        expect(bad.status).toBe(401);
    });

    it("M18 licensed: the same message is stored once, and a repeat of it is not duplicated", async () => {
        process.env.WHATSAPP_APP_SECRET = SECRET;
        w = await seedInstall({ modules: ["service-requests", "contacts", "products", "companies", "employees", "whatsapp-notifications"] });
        expect(await (await post(payload("wamid.B1"))).json()).toEqual({ status: "ok" });
        await post(payload("wamid.B1"));
        expect(await stored()).toBe(1);
    });

    it("setup not finished or license locked: dropped too", async () => {
        process.env.WHATSAPP_APP_SECRET = SECRET;
        w = await seedInstall({ incomplete: true, modules: ["service-requests", "contacts", "products", "companies", "employees", "whatsapp-notifications"] });
        expect(await (await post(payload("wamid.C1"))).json()).toEqual({ status: "ignored" });
        expect(await stored()).toBe(0);
    });
});
