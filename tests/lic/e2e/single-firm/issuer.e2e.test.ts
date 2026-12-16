// T-205 / US-016..018: the license issuer in the SaaS master admin over HTTP, with the TEST signing key, and the loop closed:
// what it issues installs on a single-firm server. Includes the recovery-token hardening (password re-entry, 3 per license, 10 per admin).
import bcrypt from "bcryptjs";
import { ObjectId } from "mongodb";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLicenseFile } from "@/lib/license/format";
import { verifyRecoveryToken, verifyRevocationToken } from "@/lib/license/tokens";
import { registerTestPublicKey } from "@/lib/license/trusted-keys";
import { verifyLicenseText } from "@/lib/license/verify";
import { getDb } from "../../../ws/helpers";
import { TEST_KID, TEST_PRIVATE_KEY_PEM, TEST_PUBLIC_KEY_PEM } from "../../fixtures/test-keys";
import { call, envBegin, envEnd, HOST, mkUser, type Person, type RouteModule } from "./world";
import { resetAll } from "../../../ws/helpers";

const R: Record<string, RouteModule> = {};
const MASTER_PW = "Master-pass-12345";
let master: Person;
let firmAdmin: Person;
const MODULES = ["service-requests", "contacts", "products", "companies", "stock", "employees"];
const future = () => `${new Date().getUTCFullYear() + 1}-12-10`;
const input = (over: Record<string, unknown> = {}) => ({
    firm: { legalName: "Acme Electronics Pvt Ltd", contactName: "Sunil Verma", email: "it@acme.example", phone: "+919800000000", address: "12 MG Road, Pune" },
    domains: ["service.acme.example"],
    hosting: "self",
    modules: MODULES,
    limits: { employees: 25, engineers: null, monthlyServiceRequests: null, products: null, storageGb: 50, branches: null },
    updatesUntil: future(),
    whiteLabel: false,
    revocationCheck: true,
    ...over,
});
// issue and reissue need the master admin's own password; a body that names `password` (even undefined) is sent as it is
const post = (route: RouteModule, who: Person | null, url: string, body: unknown, params: Record<string, string> = {}) => {
    const needsPassword = (route === R.licenses || route === R.reissue) && body && typeof body === "object" && !("password" in body);
    return call(route, "POST", url, { token: who?.token, body: needsPassword ? { ...(body as object), password: MASTER_PW } : body, params, headers: { host: "smarttcare.com" } });
};
const issue = (over: Record<string, unknown> = {}, who: Person | null = master) => post(R.licenses, who, "/api/master-admin/licenses", input(over));

beforeEach(async () => {
    envBegin("saas");
    delete process.env.APP_PUBLIC_URL;
    registerTestPublicKey(TEST_KID, TEST_PUBLIC_KEY_PEM);
    process.env.LICENSE_SIGNING_KEY = TEST_PRIVATE_KEY_PEM;
    process.env.ENTITLEMENTS_ENFORCEMENT = "on";
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const [k, f] of Object.entries({ licenses: "master-admin/licenses", one: "master-admin/licenses/[lid]", reissue: "master-admin/licenses/[lid]/reissue", revoke: "master-admin/licenses/[lid]/revoke", recovery: "master-admin/licenses/[lid]/recovery-token", download: "master-admin/licenses/[lid]/download", status: "licenses/status" })) {
        R[k] = (await import(/* @vite-ignore */ `@/app/api/${f}/route`)) as unknown as RouteModule;
    }
    await resetAll();
    const db = await getDb();
    master = await mkUser("masterAdmin", null, MASTER_PW);
    const firmId = new ObjectId();
    await db.collection("firms").insertOne({ _id: firmId, name: "SaaS firm", type: "distributor", subscriptionTier: "advanced" });
    firmAdmin = await mkUser("firmAdmin", firmId, "Admin-pass-12345");
});
afterEach(() => {
    envEnd();
    delete process.env.LICENSE_SIGNING_KEY;
    vi.restoreAllMocks();
});
afterAll(() => envEnd());

describe("who may use the issuer", () => {
    it("only a signed-in master admin: no token 401, a firm admin 403, on every route", async () => {
        const calls: [RouteModule, string, Record<string, string>][] = [[R.licenses, "/api/master-admin/licenses", {}], [R.reissue, "/x", { lid: "LIC-1" }], [R.revoke, "/x", { lid: "LIC-1" }], [R.recovery, "/x", { lid: "LIC-1" }]];
        for (const [route, url, params] of calls) {
            expect((await post(route, null, url, input(), params)).status).toBe(401);
            expect((await post(route, firmAdmin, url, input(), params)).status).toBe(403);
        }
        for (const who of [null, firmAdmin]) {
            expect((await call(R.licenses, "GET", "/x", { token: who?.token, headers: { host: "smarttcare.com" } })).status).toBe(who ? 403 : 401);
            expect((await call(R.one, "GET", "/x", { token: who?.token, params: { lid: "LIC-1" }, headers: { host: "smarttcare.com" } })).status).toBe(who ? 403 : 401);
            expect((await call(R.download, "GET", "/x", { token: who?.token, params: { lid: "LIC-1" }, headers: { host: "smarttcare.com" } })).status).toBe(who ? 403 : 401);
        }
        expect(await (await getDb()).collection("licenses").countDocuments()).toBe(0);
    });
});

describe("no signing key", () => {
    it("503 SIGNING_KEY_MISSING on issue, reissue and recovery token; the preview needs no key; nothing is stored", async () => {
        const first = await issue();
        expect(first.status).toBe(201);
        delete process.env.LICENSE_SIGNING_KEY;
        const lid = first.body.lid;
        for (const r of [await issue({ domains: ["b.example"] }), await post(R.reissue, master, "/x", { limits: { employees: 30 } }, { lid }), await post(R.recovery, master, "/x", { verifiedHow: "phone call", password: MASTER_PW }, { lid })]) {
            expect({ status: r.status, code: r.body.code }).toEqual({ status: 503, code: "SIGNING_KEY_MISSING" });
        }
        const preview = await call(R.licenses, "POST", "/api/master-admin/licenses?preview=true", { token: master.token, body: input(), headers: { host: "smarttcare.com" } });
        expect(preview.status).toBe(200);
        expect(preview.body.summary).toMatchObject({ firmLegalName: "Acme Electronics Pvt Ltd" });
        expect(await (await getDb()).collection("licenses").countDocuments()).toBe(1);
        // a key that is not trusted is refused too
        process.env.LICENSE_SIGNING_KEY = "-----BEGIN PRIVATE KEY-----\nAAAA\n-----END PRIVATE KEY-----";
        expect((await issue({ domains: ["c.example"] })).body.code).toBe("SIGNING_KEY_MISSING");
        expect(JSON.stringify((await issue({ domains: ["c.example"] })).body)).not.toContain("BEGIN");
    });
});

describe("issue, list, download, and the loop closes on a single-firm server", () => {
    it("issues a license that verifies for its domain, is stored, listed, downloadable and installs on a single-firm install", async () => {
        const r = await issue();
        expect(r.status).toBe(201);
        expect(r.body).toMatchObject({ seq: 1, summary: { firmLegalName: "Acme Electronics Pvt Ltd" } });
        const ok = verifyLicenseText(r.body.licenseText, { appPublicUrl: "https://service.acme.example" });
        expect(ok.ok).toBe(true);
        expect(verifyLicenseText(r.body.licenseText, { appPublicUrl: "https://evil.example" })).toMatchObject({ ok: false });
        expect(JSON.stringify(r.body)).not.toContain("PRIVATE KEY");
        const list = await call(R.licenses, "GET", "/x", { token: master.token, headers: { host: "smarttcare.com" } });
        expect(JSON.stringify(list.body)).toContain(r.body.lid);
        expect(JSON.stringify(list.body)).not.toContain(parseLicenseFile(r.body.licenseText)!.licenseJws);
        const dl = await (R.download as any).GET(new (await import("next/server")).NextRequest(`http://smarttcare.com/api/master-admin/licenses/${r.body.lid}/download`, { headers: { cookie: `token=${master.token}`, "x-real-ip": "10.4.4.4" } }), { params: Promise.resolve({ lid: r.body.lid }) });
        expect(dl.status).toBe(200);
        expect(dl.headers.get("content-disposition")).toMatch(/attachment/);
        expect(await dl.text()).toBe(r.body.licenseText);
        expect((await call(R.one, "GET", "/x", { token: master.token, params: { lid: "LIC-0000-0000" }, headers: { host: "smarttcare.com" } })).status).toBe(404);

        // close the loop: a single-firm install accepts it, shows the modules and limit, and nothing else
        process.env.SMARTCARE_EDITION = "single-firm";
        process.env.APP_PUBLIC_URL = "https://service.acme.example";
        const { seedInstall, as } = await import("./world");
        const w = await seedInstall({ noLicense: true, domains: ["service.acme.example"] });
        const lic = (await import("@/app/api/license/route")) as unknown as RouteModule;
        const installed = await as(lic, w.owner, "POST", "/api/license", { body: { licenseText: r.body.licenseText }, headers: { host: "service.acme.example" } });
        expect(installed.status).toBe(200);
        const view = await as(lic, w.owner, "GET", "/api/license", { headers: { host: "service.acme.example" } });
        expect(view.body.modules.stock).toBe(true);
        expect(view.body.modules["on-site"]).toBe(false);
        expect(view.body.limits.find((l: { resource: string }) => l.resource === "employees")).toMatchObject({ limit: 25 });
    });

    it("validation: a bad domain, past date, unknown module, module without its dependency, extra field are all 400/422, nothing stored", async () => {
        for (const over of [{ domains: ["https://a.example"] }, { domains: [] }, { updatesUntil: "2020-01-01" }, { modules: ["time-travel"] }, { modules: ["stock"] }, { extra: true }, { limits: { employees: -1 } }]) {
            const r = await issue(over);
            expect([400, 422], JSON.stringify(over)).toContain(r.status);
        }
        expect(await (await getDb()).collection("licenses").countDocuments()).toBe(0);
    });
});

describe("issue and reissue need the master admin's password again", () => {
    it("missing, wrong, empty and non-string passwords are 403 PASSWORD_INCORRECT; nothing is signed or stored", async () => {
        for (const password of [undefined, "wrong-wrong-12345", "", 12345, { $ne: "x" }]) {
            const r = await issue({ password });
            expect({ status: r.status, code: r.body.code }).toEqual({ status: 403, code: "PASSWORD_INCORRECT" });
            expect(JSON.stringify(r.body)).not.toContain("licenseText");
        }
        expect(await (await getDb()).collection("licenses").countDocuments()).toBe(0);
    });

    it("the preview needs no password", async () => {
        const r = await call(R.licenses, "POST", "/api/master-admin/licenses?preview=true", { token: master.token, body: input(), headers: { host: "smarttcare.com" } });
        expect(r.status).toBe(200);
        expect(r.body.summary).toBeDefined();
    });

    it("reissue: missing and wrong password are 403 and the license stays at seq 1", async () => {
        const lid = (await issue()).body.lid as string;
        for (const password of [undefined, "wrong-wrong-12345"]) {
            const r = await post(R.reissue, master, "/x", { limits: { employees: 40 }, password }, { lid });
            expect({ status: r.status, code: r.body.code }).toEqual({ status: 403, code: "PASSWORD_INCORRECT" });
        }
        expect((await call(R.one, "GET", "/x", { token: master.token, params: { lid }, headers: { host: "smarttcare.com" } })).body.versions).toHaveLength(1);
    });

    it("5 wrong passwords an hour are allowed; the 6th is 429 even with the right one; a firm admin is refused outright", async () => {
        for (let i = 0; i < 5; i++) expect((await issue({ password: `wrong-${i}-Abcdef12` })).status).toBe(403);
        const locked = await issue();
        expect({ status: locked.status, code: locked.body.code }).toEqual({ status: 429, code: "RATE_LIMITED" });
        expect((await issue({}, firmAdmin)).status).toBe(403);
    });

    it("20 issues or reissues per admin per day: the 21st is 429; another master admin is not affected", async () => {
        for (let i = 0; i < 20; i++) expect((await issue({ domains: [`d${i}.acme.example`] })).status, `issue ${i}`).toBe(201);
        const over = await issue({ domains: ["over.acme.example"] });
        expect({ status: over.status, code: over.body.code }).toEqual({ status: 429, code: "RATE_LIMITED" });
        const other = await mkUser("masterAdmin", null, MASTER_PW);
        expect((await issue({ domains: ["other.acme.example"] }, other)).status).toBe(201);
    }, 60000);

    it("the audit entries say passwordConfirmed:true and never hold the password", async () => {
        const lid = (await issue()).body.lid as string;
        await post(R.reissue, master, "/x", { limits: { employees: 40 } }, { lid });
        const db = await getDb();
        for (const action of ["license.issue", "license.reissue"]) {
            const rows = await db.collection("entitlementAudit").find({ action }).toArray();
            expect(rows, action).toHaveLength(1);
            expect(rows[0].after.passwordConfirmed).toBe(true);
            expect(JSON.stringify(rows[0])).not.toContain(MASTER_PW);
        }
        expect(JSON.stringify(await db.collection("licenses").find({}).toArray())).not.toContain(MASTER_PW);
    });
});

describe("reissue and revoke", () => {
    it("a reissue that REMOVES a module needs reduce:true (409 REDUCTION_NOT_CONFIRMED naming it); then seq 2 installs over seq 1 and not the other way", async () => {
        const first = await issue();
        const lid = first.body.lid as string;
        const refused = await post(R.reissue, master, "/x", { modules: MODULES.filter((m) => m !== "stock") }, { lid });
        expect({ status: refused.status, code: refused.body.code }).toEqual({ status: 409, code: "REDUCTION_NOT_CONFIRMED" });
        expect(JSON.stringify(refused.body.reduced)).toContain("stock");
        expect((await call(R.one, "GET", "/x", { token: master.token, params: { lid }, headers: { host: "smarttcare.com" } })).body.versions).toHaveLength(1);
        const lower = await post(R.reissue, master, "/x", { limits: { employees: 10 } }, { lid });
        expect(lower.status).toBe(409); // a lower limit is a reduction too
        const done = await post(R.reissue, master, "/x", { modules: MODULES.filter((m) => m !== "stock"), reduce: true }, { lid });
        expect(done.status).toBe(201);
        expect(done.body.seq).toBe(2);
        const grow = await post(R.reissue, master, "/x", { limits: { employees: 40 } }, { lid });
        expect(grow.status).toBe(201);
        expect(grow.body.seq).toBe(3);
        const v2 = verifyLicenseText(done.body.licenseText, { appPublicUrl: "https://service.acme.example" });
        expect(v2.ok && v2.license.modules.includes("stock")).toBe(false);
        const { auditActions } = await import("./world");
        expect((await auditActions("license.reissue")).length).toBe(2);
    });

    it("revoke: the status endpoint then answers revoked (signed), reissue is 409 LICENSE_REVOKED, a second revoke is harmless, unknown lid 404", async () => {
        const first = await issue();
        const lid = first.body.lid as string;
        const statusOf = async () => {
            const res = await (R.status as any).GET(new (await import("next/server")).NextRequest(`http://smarttcare.com/api/licenses/status?lid=${lid}&seq=1`, { headers: { "x-real-ip": "10.8.8.8" } }));
            return { status: res.status as number, text: await res.text() };
        };
        const before = await statusOf();
        expect(before.status).toBe(200);
        expect(verifyRevocationToken(before.text, lid, new Date(), 1)).toMatchObject({ status: "active" });
        expect((await post(R.revoke, master, "/x", { note: "chargeback" }, { lid })).body).toEqual({ status: "revoked" });
        expect((await post(R.revoke, master, "/x", {}, { lid })).status).toBe(200);
        expect(verifyRevocationToken((await statusOf()).text, lid, new Date(), 1)).toMatchObject({ status: "revoked" });
        const re = await post(R.reissue, master, "/x", { limits: { employees: 30 } }, { lid });
        expect({ status: re.status, code: re.body.code }).toEqual({ status: 409, code: "LICENSE_REVOKED" });
        expect((await post(R.revoke, master, "/x", {}, { lid: "LIC-2099-0001" })).status).toBe(404);
        expect((await post(R.revoke, master, "/x", { note: "x".repeat(501) }, { lid })).status).toBeLessThan(500);
    });
});

describe("M1: a superseded version is not reported active", () => {
    it("after a reissue, /api/licenses/status for the OLD seq is not 'active', and a token about one seq is not accepted for another", async () => {
        const first = await issue();
        const lid = first.body.lid as string;
        expect((await post(R.reissue, master, "/x", { limits: { employees: 40 } }, { lid })).status).toBe(201);
        const ask = async (seq: number) => {
            const res = await (R.status as any).GET(new (await import("next/server")).NextRequest(`http://smarttcare.com/api/licenses/status?lid=${lid}&seq=${seq}`, { headers: { "x-real-ip": "10.8.8.9" } }));
            return (await res.text()) as string;
        };
        const old = verifyRevocationToken(await ask(1), lid, new Date(), 1);
        expect(old?.status).not.toBe("active");
        expect(verifyRevocationToken(await ask(2), lid, new Date(), 2)).toMatchObject({ status: "active" });
        expect(verifyRevocationToken(await ask(2), lid, new Date(), 1)).toBeNull();
    });
});

describe("recovery token hardening (review H1)", () => {
    let lid: string;
    beforeEach(async () => {
        lid = (await issue()).body.lid;
    });
    const recovery = (body: Record<string, unknown>, id = lid, who: Person = master) => post(R.recovery, who, "/x", body, { lid: id });

    it("password re-entry: missing, wrong, someone else's password and a firm admin's are 403 PASSWORD_INCORRECT; no token is returned", async () => {
        for (const body of [{ verifiedHow: "video call" }, { verifiedHow: "video call", password: "wrong-wrong-12345" }, { verifiedHow: "video call", password: "" }, { verifiedHow: "video call", password: 12345 }]) {
            const r = await recovery(body as Record<string, unknown>);
            expect({ status: r.status, code: r.body.code, token: r.body.token }).toEqual({ status: 403, code: "PASSWORD_INCORRECT", token: undefined });
        }
        expect((await recovery({ verifiedHow: "video call", password: MASTER_PW }, lid, firmAdmin)).status).toBe(403); // not a master admin at all
    });

    it("wrong passwords are limited: the 6th try in an hour is 429 even with the right password; success on a fresh admin clears the count", async () => {
        for (let i = 0; i < 5; i++) expect((await recovery({ verifiedHow: "call", password: `wrong-${i}-Abcdef12` })).status).toBe(403);
        const locked = await recovery({ verifiedHow: "call", password: MASTER_PW });
        expect({ status: locked.status, code: locked.body.code }).toEqual({ status: 429, code: "RATE_LIMITED" });
        const second = await mkUser("masterAdmin", null, MASTER_PW);
        expect((await recovery({ verifiedHow: "call", password: "wrong-Abcdef123" }, lid, second)).status).toBe(403);
        expect((await recovery({ verifiedHow: "call", password: MASTER_PW }, lid, second)).status).toBe(201);
    });

    it("a valid request returns a 48 h token for the license and domain that installs verify; the audit has the reason but neither token nor password", async () => {
        const r = await recovery({ verifiedHow: "video call with the owner", password: MASTER_PW });
        expect(r.status).toBe(201);
        const checked = verifyRecoveryToken(r.body.token, { installedLid: lid, licensedDomains: ["service.acme.example"], requestHost: "service.acme.example", now: new Date(), usedNonces: [] });
        expect(checked.ok).toBe(true);
        expect(Date.parse(r.body.expiresAt) - Date.now()).toBeGreaterThan(47 * 3600_000);
        expect(Date.parse(r.body.expiresAt) - Date.now()).toBeLessThanOrEqual(48 * 3600_000);
        const audit = JSON.stringify(await (await getDb()).collection("entitlementAudit").find({ action: "recovery.issue" }).toArray());
        expect(audit).toContain("video call with the owner");
        expect(audit).not.toContain(r.body.token);
        expect(audit).not.toContain(MASTER_PW);
    });

    it("validation and refusals: no reason, domain not on the license, unknown license, revoked license", async () => {
        expect((await recovery({ password: MASTER_PW })).status).toBe(400);
        expect((await recovery({ verifiedHow: "x", password: MASTER_PW })).status).toBe(400);
        expect((await recovery({ verifiedHow: "call", password: MASTER_PW, domain: "evil.example" })).status).toBe(400);
        expect((await recovery({ verifiedHow: "call", password: MASTER_PW }, "LIC-2099-0001")).status).toBe(404);
        await post(R.revoke, master, "/x", {}, { lid });
        expect((await recovery({ verifiedHow: "call", password: MASTER_PW })).body.code).toBe("LICENSE_REVOKED");
    });

    it("3 per license per day: the 4th is 429 RATE_LIMITED", async () => {
        for (let i = 0; i < 3; i++) expect((await recovery({ verifiedHow: "call", password: MASTER_PW })).status).toBe(201);
        const fourth = await recovery({ verifiedHow: "call", password: MASTER_PW });
        expect({ status: fourth.status, code: fourth.body.code }).toEqual({ status: 429, code: "RATE_LIMITED" });
    });

    it("10 per master admin per day, across licenses: the 11th is 429 although its own license has room", async () => {
        const lids = [lid];
        for (let i = 1; i < 4; i++) lids.push((await issue({ domains: [`d${i}.acme.example`] })).body.lid);
        let issued = 0;
        for (const id of lids) for (let i = 0; i < 3 && issued < 10; i++, issued++) expect((await recovery({ verifiedHow: "call", password: MASTER_PW }, id)).status, `${id}#${i}`).toBe(201);
        const eleventh = await recovery({ verifiedHow: "call", password: MASTER_PW }, lids[3]);
        expect({ status: eleventh.status, code: eleventh.body.code }).toEqual({ status: 429, code: "RATE_LIMITED" });
        // another master admin is not affected
        const other = await mkUser("masterAdmin", null, MASTER_PW);
        expect((await recovery({ verifiedHow: "call", password: MASTER_PW }, lids[3], other)).status).toBe(201);
    });
});
void HOST;
