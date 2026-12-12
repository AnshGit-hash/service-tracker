// R3 wave A, QA (T-210): company-code directory and connect QR over HTTP, through the real master-admin issuer routes and the
// real public/owner routes. SaaS side first, then the single-firm side.
import { ObjectId } from "mongodb";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerTestPublicKey } from "@/lib/license/trusted-keys";
import { getDb, resetAll } from "../../../ws/helpers";
import { TEST_KID, TEST_PRIVATE_KEY_PEM, TEST_PUBLIC_KEY_PEM } from "../../fixtures/test-keys";
import { as, call, envBegin, envEnd, HOST, mkUser, seedInstall, type Person, type RouteModule } from "./world";

const R: Record<string, RouteModule> = {};
const MASTER_PW = "Master-pass-12345";
let master: Person;
let firmAdmin: Person;
const future = () => `${new Date().getUTCFullYear() + 1}-12-10`;
const input = (over: Record<string, unknown> = {}) => ({
    firm: { legalName: "Acme Electronics Pvt Ltd", contactName: "Sunil Verma", email: "it@acme.example", phone: "+919800000000", address: "12 MG Road, Pune" },
    domains: ["service.acme.example"],
    hosting: "self",
    modules: ["service-requests", "contacts", "products", "companies"],
    limits: { employees: 25, engineers: null, monthlyServiceRequests: null, products: null, storageGb: 50, branches: null },
    updatesUntil: future(),
    whiteLabel: false,
    revocationCheck: false,
    directory: { enabled: true, code: "ACME7Q" },
    password: MASTER_PW,
    ...over,
});
const ma = (route: RouteModule, url: string, body: unknown, params: Record<string, string> = {}) => call(route, "POST", url, { token: master.token, body, params, headers: { host: "smarttcare.com" } });
const issue = (over: Record<string, unknown> = {}) => ma(R.licenses, "/api/master-admin/licenses", input(over));
const reissue = (lid: string, over: Record<string, unknown>) => ma(R.reissue, "/x", { password: MASTER_PW, ...over }, { lid });
const lookup = (code: string, ip = `10.9.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`) =>
    call(R.directory, "GET", `/api/directory/${encodeURIComponent(code)}`, { params: { code }, headers: { "x-real-ip": ip, host: "smarttcare.com" } });
const entries = async () => (await getDb()).collection("directory").find({}).toArray();

beforeEach(async () => {
    envBegin("saas");
    delete process.env.APP_PUBLIC_URL;
    registerTestPublicKey(TEST_KID, TEST_PUBLIC_KEY_PEM);
    process.env.LICENSE_SIGNING_KEY = TEST_PRIVATE_KEY_PEM;
    process.env.ENTITLEMENTS_ENFORCEMENT = "on";
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const [k, f] of Object.entries({ licenses: "master-admin/licenses", reissue: "master-admin/licenses/[lid]/reissue", revoke: "master-admin/licenses/[lid]/revoke", directory: "directory/[code]", qr: "firm-admin/connect-qr" })) {
        R[k] = (await import(/* @vite-ignore */ `@/app/api/${f}/route`)) as unknown as RouteModule;
    }
    await resetAll();
    const db = await getDb();
    master = await mkUser("masterAdmin", null, MASTER_PW);
    const firmId = new ObjectId();
    await db.collection("firms").insertOne({ _id: firmId, name: "SaaS firm", type: "distributor", subscriptionTier: "advanced" });
    firmAdmin = await mkUser("firmAdmin", firmId, "Admin-pass-12345");
});
afterEach(() => { envEnd(); delete process.env.LICENSE_SIGNING_KEY; vi.restoreAllMocks(); });
afterAll(() => envEnd());

describe("R3 directory: unknown, switched-off and malformed codes are indistinguishable", () => {
    it("same status, body and headers for never-existed, reissued-away, revoked, malformed, hostile and injected codes", async () => {
        const a = await issue();
        expect(a.status, JSON.stringify(a.body)).toBe(201);
        const b = await issue({ domains: ["b.example"], directory: { enabled: true, code: "BEST42" } });
        expect(b.status).toBe(201);
        const c = await issue({ domains: ["c.example"], directory: { enabled: true, code: "CAFE23" } });
        // BEST42 revoked, CAFE23 changed away from, ACME7Q live
        expect((await ma(R.revoke, "/x", {}, { lid: b.body.lid })).status).toBe(200);
        expect((await reissue(c.body.lid, { directory: { enabled: true, code: "DUNE88" } })).status).toBe(201);
        const live = await lookup("ACME7Q");
        expect(live.status).toBe(200);
        expect(live.body).toEqual({ serverUrl: "https://service.acme.example", firmName: "Acme Electronics Pvt Ltd" });
        const probes = ["ZZZZZZ", "BEST42", "CAFE23", "bad", "", "ACME0O", "ACME7", "ACME7QQ", "a".repeat(5000), "ACME7Q%00", "{$ne:1}", "../../etc", "ACME7Q' OR '1'='1", "ＡＣＭＥ７Ｑ", "%E0%A4%A", ".*", "$where"];
        const shape = async (code: string) => { const r = await lookup(code); return { status: r.status, body: r.body, cache: r.headers.get("cache-control"), type: r.headers.get("content-type") }; };
        const baseline = await shape("ZZZZZZ");
        expect(baseline.status).toBe(404);
        for (const code of probes) expect(await shape(code), JSON.stringify(code)).toEqual(baseline);
        // the live code must not leak through case/whitespace games that a client could not otherwise know: it is case-insensitive, documented
        expect((await lookup("acme7q")).status).toBe(200);
        expect((await lookup(" ACME7Q\n")).status).toBe(200); // pasted codes are trimmed (intended)
    });

    it("the rate limit applies to every lookup (including malformed ones), 429 + Retry-After, and is per address", async () => {
        await issue();
        for (let i = 0; i < 20; i++) expect((await lookup(i % 2 ? "bad" : "ACME7Q", "10.77.0.1")).status).toBe(i % 2 ? 404 : 200);
        const over = await lookup("ACME7Q", "10.77.0.1");
        expect(over.status).toBe(429);
        expect(Number(over.headers.get("retry-after"))).toBeGreaterThan(0);
        expect(JSON.stringify(over.body)).not.toContain("Acme");
        expect((await lookup("ACME7Q", "10.77.0.2")).status).toBe(200);
    });

    it("single-firm: 404 EDITION_NOT_AVAILABLE", async () => {
        await issue();
        process.env.SMARTCARE_EDITION = "single-firm";
        const r = await lookup("ACME7Q");
        expect(r.status).toBe(404);
        expect(r.body.code).toBe("EDITION_NOT_AVAILABLE");
    });
});

describe("R3 directory: issue, reissue and revoke keep it in sync", () => {
    it("issue writes, reissue with a new address updates in place, new code switches the old off, removal switches off, revoke switches off", async () => {
        const a = await issue();
        const lid = a.body.lid as string;
        expect(await entries()).toMatchObject([{ _id: "ACME7Q", lid, active: true, serverUrl: "https://service.acme.example" }]);
        expect((await reissue(lid, { domains: ["erp.acme.example"], reduce: true })).status).toBe(201);
        expect((await lookup("ACME7Q")).body.serverUrl).toBe("https://erp.acme.example");
        expect((await reissue(lid, { directory: { enabled: true, code: "BEST42" } })).status).toBe(201);
        expect((await lookup("ACME7Q")).status).toBe(404);
        expect((await lookup("BEST42")).status).toBe(200);
        expect((await reissue(lid, { directory: { enabled: false } })).status).toBe(201);
        expect((await lookup("BEST42")).status).toBe(404);
        expect((await entries()).map((e) => e.active)).toEqual([false, false]);
        // turn it back on with the original code: allowed for the owner of that code
        expect((await reissue(lid, { directory: { enabled: true, code: "ACME7Q" } })).status).toBe(201);
        expect((await lookup("ACME7Q")).status).toBe(200);
        // revoke: off, and a revoked license cannot be re-issued back on
        expect((await ma(R.revoke, "/x", {}, { lid })).status).toBe(200);
        expect((await lookup("ACME7Q")).status).toBe(404);
        const again = await reissue(lid, { directory: { enabled: true, code: "ACME7Q" } });
        expect(again.status).toBe(409);
        expect((await lookup("ACME7Q")).status).toBe(404);
    });

    it("a code another license uses, or one a switched-off license left behind, is 409 DIRECTORY_CODE_TAKEN and nothing is stored", async () => {
        const a = await issue();
        const live = await issue({ domains: ["b.example"] });
        expect(live.status).toBe(409);
        expect(live.body.code).toBe("DIRECTORY_CODE_TAKEN");
        expect((await reissue(a.body.lid, { directory: { enabled: false } })).status).toBe(201);
        const reused = await issue({ domains: ["b.example"] });
        expect(reused.status).toBe(409);
        expect(reused.body.code).toBe("DIRECTORY_CODE_TAKEN");
        // a second license reissued onto the switched-off code is refused too, and does not move the entry
        const other = await issue({ domains: ["c.example"], directory: { enabled: true, code: "CAFE23" } });
        const steal = await reissue(other.body.lid, { directory: { enabled: true, code: "ACME7Q" } });
        expect(steal.status).toBe(409);
        expect((await lookup("ACME7Q")).status).toBe(404);
        const rows = await entries();
        expect(rows.find((e) => String(e._id) === "ACME7Q")!.lid).toBe(a.body.lid);
        expect(await (await getDb()).collection("licenses").countDocuments()).toBe(2);
    });

    it("two issuers racing for one code: exactly one wins, one directory row", async () => {
        const results = await Promise.all([issue({ domains: ["a.example"] }), issue({ domains: ["b.example"] }), issue({ domains: ["c.example"] })]);
        const codes = results.map((r) => r.status).sort();
        expect(codes).toEqual([201, 409, 409]);
        expect(await entries()).toHaveLength(1);
        expect(await (await getDb()).collection("licenses").countDocuments()).toBe(1);
    });

    it("a malformed requested code is rejected (400), never stored", async () => {
        for (const code of ["ab", "ACME0Q", "acme7q!", "ACME7QX", "ILLEGAL"]) {
            const r = await issue({ directory: { enabled: true, code } });
            expect([400, 422], `${code}: ${JSON.stringify(r.body)}`).toContain(r.status);
        }
        expect(await entries()).toHaveLength(0);
    });

    it("directory entries never carry anything but the public fields on the wire", async () => {
        await issue();
        const r = await lookup("ACME7Q");
        expect(Object.keys(r.body).sort()).toEqual(["firmName", "serverUrl"]);
    });
});

describe("R3 connect QR (GET /api/firm-admin/connect-qr)", () => {
    it("SaaS: only firm admin/owner; origin is smarttcare.com whatever Host says; no code", async () => {
        const anon = await call(R.qr, "GET", "/x", { headers: { host: "smarttcare.com" } });
        expect(anon.status).toBe(401);
        const emp = await mkUser("employee", firmAdmin.id as never, "x-pass-123456", { firmId: new ObjectId() });
        expect((await call(R.qr, "GET", "/x", { token: emp.token, headers: { host: "smarttcare.com" } })).status).toBe(403);
        const r = await call(R.qr, "GET", "/x", { token: firmAdmin.token, headers: { host: "evil.example", "x-forwarded-host": "evil.example" } });
        expect(r.status).toBe(200);
        expect(r.body).toEqual({ qrText: "https://smarttcare.com/connect?s=https%3A%2F%2Fsmarttcare.com", directoryCode: null });
        expect(r.headers.get("cache-control")).toBe("no-store");
    });
});

describe("R3 connect QR, single-firm", () => {
    it("origin comes from APP_PUBLIC_URL and ignores Host / X-Forwarded-Host; owner and firm admin only; carries the licensed code", async () => {
        envEnd();
        envBegin("single-firm");
        const inst = await seedInstall({ lid: "LIC-2026-0007" });
        const owner = await as(R.qr, inst.owner, "GET", "/api/firm-admin/connect-qr", { headers: { host: "evil.example", "x-forwarded-host": "evil.example", forwarded: "host=evil.example" } });
        expect(owner.status, JSON.stringify(owner.body)).toBe(200);
        expect(owner.body.qrText.startsWith(`https://${HOST}/connect?s=`)).toBe(true);
        expect(JSON.stringify(owner.body)).not.toContain("evil.example");
        expect((await as(R.qr, inst.admin, "GET", "/x")).status).toBe(200);
        expect((await as(R.qr, inst.employee, "GET", "/x")).status).toBe(403);
        expect((await as(R.qr, null, "GET", "/x")).status).toBe(401);
        // a path, query, credentials or case in APP_PUBLIC_URL never reach the QR
        process.env.APP_PUBLIC_URL = "https://User:Pw@Firm.Test:8443/some/path?x=1#frag";
        const odd = await as(R.qr, inst.owner, "GET", "/x");
        expect(odd.body.qrText.startsWith("https://firm.test:8443/connect?s=https%3A%2F%2Ffirm.test%3A8443")).toBe(true);
        expect(odd.body.qrText).not.toMatch(/User|Pw|some\/path|frag/);
    });

    it("APP_PUBLIC_URL unset or garbage: 503 PUBLIC_URL_MISSING (and never a QR built from the request)", async () => {
        envEnd();
        envBegin("single-firm");
        const inst = await seedInstall();
        delete process.env.APP_PUBLIC_URL;
        const r = await as(R.qr, inst.owner, "GET", "/x", { headers: { host: "evil.example" } });
        expect(r.status).toBe(503);
        expect(r.body.code).toBe("PUBLIC_URL_MISSING");
        for (const bad of ["", "   ", "not a url", "firm.test"]) {
            process.env.APP_PUBLIC_URL = bad;
            const x = await as(R.qr, inst.owner, "GET", "/x");
            expect(x.status, JSON.stringify(bad)).toBe(503);
        }
    });

    // BUG-R3-002 (fixed): `new URL(v).origin` is the string "null" for javascript:, data:, mailto: and file:, so these now answer 503.
    it("a non-http(s) APP_PUBLIC_URL is refused with 503, not turned into a 'null/connect' QR", async () => {
        envEnd();
        envBegin("single-firm");
        const inst = await seedInstall();
        for (const bad of ["javascript:alert(1)", "mailto:a@b.c", "data:text/html,hi", "file:///etc/passwd"]) {
            process.env.APP_PUBLIC_URL = bad;
            const x = await as(R.qr, inst.owner, "GET", "/x");
            expect(x.status, `${bad} -> ${JSON.stringify(x.body)}`).toBe(503);
        }
    });
});
