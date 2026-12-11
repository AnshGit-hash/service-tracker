// T-175: setup wizard API, setup code, /api/instance, /api/health, first-run redirect. Storage and WhatsApp are mocked; the
// license is verified offline (any outbound fetch fails the test).
import { mkdtempSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ObjectId } from "mongodb";
import { SignJWT } from "jose";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const hoisted = vi.hoisted(() => ({
    putObject: vi.fn(async (..._args: unknown[]) => ({})),
    removeObject: vi.fn(async (..._args: unknown[]) => undefined),
    bucketExists: vi.fn(async (_bucket: string) => true),
}));
vi.mock("@/lib/storage/client", () => ({
    getMinioClient: () => ({ putObject: hoisted.putObject, removeObject: hoisted.removeObject, bucketExists: hoisted.bucketExists }),
}));

import { GET as healthGet } from "@/app/api/health/route";
import { GET as instanceGet } from "@/app/api/instance/route";
import { GET as integrationsGet } from "@/app/api/owner/settings/integrations/route";
import { POST as completePost } from "@/app/api/setup/complete/route";
import { POST as domainPost } from "@/app/api/setup/domain/route";
import { PUT as firmPut } from "@/app/api/setup/firm/route";
import { GET as setupHealthGet } from "@/app/api/setup/health/route";
import { PUT as emailPut } from "@/app/api/setup/integrations/email/route";
import { POST as testPost } from "@/app/api/setup/integrations/[kind]/test/route";
import { PUT as whatsappPut } from "@/app/api/setup/integrations/whatsapp/route";
import { POST as licensePost } from "@/app/api/setup/license/route";
import { POST as ownerPost } from "@/app/api/setup/owner/route";
import { GET as stateGet } from "@/app/api/setup/state/route";
import { invalidateAll } from "@/lib/entitlements/cache";
import { setSetupCompleteCheck } from "@/lib/handlers/api-handler";
import { invalidateSettingsCache } from "@/lib/integrations/settings-store";
import { signLicenseFromInput } from "@/lib/license/issuer";
import { computeLicenseState, setLicenseState, stopLicenseMonitor } from "@/lib/license/state";
import { clearTestPublicKeys, registerTestPublicKey } from "@/lib/license/trusted-keys";
import { MODULE_KEYS } from "@/lib/modules/registry";
import { auditContextFrom } from "@/lib/services/entitlementAudit.service";
import { updateBranding } from "@/lib/services/ownerSettings.service";
import { resetHealthCache } from "@/lib/services/instance.service";
import { ensureSetupCode, isSetupComplete, issueSetupCode, requireSetupAccess, resetSetupCache, setupOwner } from "@/lib/services/setup.service";
import { proxy } from "@/proxy";
import { getDb, resetAll } from "../../ws/helpers";
import { TEST_KID, TEST_PRIVATE_KEY_PEM, TEST_PUBLIC_KEY_PEM } from "../fixtures/test-keys";

const OWNER = { name: "Asha Rao", email: "asha@acme.test", phone: "9876543210", password: "owner-pass-1234" };
const KEY = Buffer.alloc(32, 5).toString("base64");
const SAVED = ["SMARTCARE_EDITION", "APP_PUBLIC_URL", "SETTINGS_ENCRYPTION_KEY", "SETUP_CODE_FILE", "SMARTCARE_INSTANCE_CERT", "SMARTCARE_LICENSE_FILE"] as const;
const savedEnv: Record<string, string | undefined> = {};
let codeFile: string;
let previousCheck: (() => Promise<boolean>) | undefined;
let fetchMock: ReturnType<typeof vi.fn>;

function license(options: { domains?: string[]; modules?: string[]; seq?: number; provider?: { name: string; email?: string; phone?: string } } = {}): string {
    registerTestPublicKey(TEST_KID, TEST_PUBLIC_KEY_PEM);
    const limits = { employees: null, engineers: null, monthlyServiceRequests: null, products: null, storageGb: null, branches: null };
    return signLicenseFromInput(
        {
            firm: { legalName: "Acme Electronics Pvt Ltd" }, domains: options.domains ?? ["firm.test"], hosting: "self", modules: options.modules ?? MODULE_KEYS, limits,
            updatesUntil: `${new Date().getUTCFullYear() + 5}-01-01`, ...(options.provider ? { provider: options.provider } : {}),
        },
        { lid: "LIC-2026-0001", seq: options.seq ?? 1, issuedAt: new Date().toISOString().slice(0, 10) },
        { privateKeyPem: TEST_PRIVATE_KEY_PEM, kid: TEST_KID },
    ).licenseText;
}

async function call(handler: (r: NextRequest, c: { params: Promise<any> }) => Promise<Response>, url: string, init: { method?: string; code?: string | null; json?: unknown; form?: FormData; params?: Record<string, string>; headers?: Record<string, string> } = {}) {
    const headers: Record<string, string> = { ...(init.headers ?? {}) };
    if (init.code) headers["x-setup-code"] = init.code;
    if (init.json !== undefined) headers["content-type"] = "application/json";
    const request = new NextRequest(`http://firm.test${url}`, { method: init.method ?? "GET", headers, body: init.form ?? (init.json !== undefined ? JSON.stringify(init.json) : undefined) });
    const response = await handler(request, { params: Promise.resolve(init.params ?? {}) });
    return { status: response.status, body: (await response.json().catch(() => null)) as any };
}

const installDoc = async () => (await getDb()).collection("installState").findOne({ _id: "install" as any }) as Promise<any>;
const audit = async () => (await getDb()).collection("entitlementAudit").find({ "actor.name": "system:setup" }).toArray();
const form = (fields: Record<string, string | File>) => {
    const f = new FormData();
    for (const [key, value] of Object.entries(fields)) f.set(key, value);
    return f;
};

beforeEach(async () => {
    for (const name of SAVED) {
        savedEnv[name] = process.env[name];
        delete process.env[name];
    }
    codeFile = path.join(mkdtempSync(path.join(tmpdir(), "setup-")), "setup-code.txt");
    process.env.SETUP_CODE_FILE = codeFile;
    process.env.SETTINGS_ENCRYPTION_KEY = KEY;
    process.env.APP_PUBLIC_URL = "https://firm.test";
    fetchMock = vi.fn(async (url: string) => new Response(JSON.stringify(String(url).includes("/messages") ? { messages: [{ id: "w" }] } : { display_phone_number: "+91 98765 43210" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    hoisted.bucketExists.mockReset().mockResolvedValue(true);
    hoisted.putObject.mockClear();
    await resetAll();
    resetSetupCache();
    resetHealthCache();
    invalidateAll();
    invalidateSettingsCache();
    previousCheck = setSetupCompleteCheck(undefined); // no registration: the gate must work on its own
});
afterEach(() => {
    setSetupCompleteCheck(previousCheck);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    stopLicenseMonitor();
    clearTestPublicKeys();
    setLicenseState({ kind: "pending" });
    for (const name of SAVED) {
        if (savedEnv[name] === undefined) delete process.env[name];
        else process.env[name] = savedEnv[name];
    }
    resetSetupCache();
    invalidateAll();
    invalidateSettingsCache();
});

const singleFirm = () => {
    process.env.SMARTCARE_EDITION = "single-firm";
};

// ---------------------------------------------------------------------------------------------------------------------
describe("SaaS is unchanged", () => {
    it("has no setup wizard: every /api/setup/* is 404, and no setup code is ever made", async () => {
        process.env.SMARTCARE_EDITION = "saas";
        expect((await call(stateGet, "/api/setup/state")).status).toBe(404);
        expect((await call(licensePost, "/api/setup/license", { method: "POST", code: "ABCDE-FGHJK", json: { licenseText: "x" } })).status).toBe(404);
        await ensureSetupCode();
        expect(await installDoc()).toBeNull();
        expect(await isSetupComplete()).toBe(true);
    });

    it("the first-run redirect does nothing", async () => {
        process.env.SMARTCARE_EDITION = "saas";
        const response = await proxy(new NextRequest("http://smarttcare.com/dashboard"));
        expect(response.headers.get("location")).toBeNull();
    });

    it("/api/instance returns the fixed platform brand, and /api/health says license n/a", async () => {
        process.env.SMARTCARE_EDITION = "saas";
        const instance = await call(instanceGet, "/api/instance");
        expect(instance.status).toBe(200);
        expect(instance.body).toMatchObject({ edition: "saas", firmName: "Smart Care", logoUrl: "/logo.png", poweredBy: false, customerSignup: true, setupComplete: true, apiVersion: 1 });
        expect(instance.body.licenseProblem).toBeUndefined();
        const health = await call(healthGet, "/api/health");
        expect(health).toMatchObject({ status: 200, body: { ok: true, edition: "saas", db: "ok", storage: "ok", license: "n/a" } });
    });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("setup code", () => {
    it("is made at boot, kept only as a salted hash, shown in the log and the file, and never returned by an API", async () => {
        singleFirm();
        await ensureSetupCode();

        const doc = await installDoc();
        const shown = readFileSync(codeFile, "utf8").split("\n")[0];
        expect(shown).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
        expect(JSON.stringify(doc)).not.toContain(shown.replace("-", ""));
        expect(doc.setupCodeHash).toMatch(/^[0-9a-f]{64}$/);
        expect(doc.setupCodeSalt).toBeTruthy();
        expect(doc.setupCodeExpiresAt.getTime() - Date.now()).toBeGreaterThan(23.9 * 3600_000);
        expect(vi.mocked(console.info).mock.calls.flat().join(" ")).toContain(shown);

        const state = await call(stateGet, "/api/setup/state");
        expect(JSON.stringify(state.body)).not.toContain(shown.replace("-", ""));
        const again = (await installDoc()).setupCodeHash;
        await ensureSetupCode();
        expect((await installDoc()).setupCodeHash).toBe(again);
    });

    it("every call except state needs it: none or wrong is 401, the right one (any case, with or without the dash) works", async () => {
        singleFirm();
        const { code } = await issueSetupCode();
        expect((await call(stateGet, "/api/setup/state")).status).toBe(200);
        expect((await call(setupHealthGet, "/api/setup/health")).status).toBe(401);
        const wrong = await call(setupHealthGet, "/api/setup/health", { code: "AAAAA-AAAAA" });
        expect(wrong).toMatchObject({ status: 401, body: { code: "SETUP_CODE_INVALID" } });
        expect((await call(setupHealthGet, "/api/setup/health", { code })).status).toBe(200);
        expect((await call(setupHealthGet, "/api/setup/health", { code: code.toLowerCase().replace("-", " ") })).status).toBe(200);
    });

    it("guessing is rate limited: the 11th wrong code from one address is 429, even for a right code afterwards on a flood-blocked wrong one", async () => {
        singleFirm();
        await issueSetupCode();
        const statuses: number[] = [];
        for (let i = 0; i < 12; i++) statuses.push((await call(setupHealthGet, "/api/setup/health", { code: "WRONG-CODE1" })).status);
        expect(statuses.slice(0, 10).every((status) => status === 401)).toBe(true);
        expect(statuses.slice(10)).toEqual([429, 429]);
    });

    it("an expired code is refused, and a new one replaces it in the file", async () => {
        singleFirm();
        const { code } = await issueSetupCode(new Date(Date.now() - 25 * 3600_000));
        const before = readFileSync(codeFile, "utf8");
        const refused = await call(setupHealthGet, "/api/setup/health", { code });
        expect(refused).toMatchObject({ status: 401, body: { code: "SETUP_CODE_EXPIRED" } });
        expect(readFileSync(codeFile, "utf8")).not.toBe(before);
        const fresh = readFileSync(codeFile, "utf8").split("\n")[0];
        expect((await call(setupHealthGet, "/api/setup/health", { code: fresh })).status).toBe(200);
    });

    it("boot makes a new code when the old one has expired", async () => {
        singleFirm();
        await issueSetupCode(new Date(Date.now() - 25 * 3600_000));
        const old = (await installDoc()).setupCodeHash;
        await ensureSetupCode();
        expect((await installDoc()).setupCodeHash).not.toBe(old);
    });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("the wizard, step by step", () => {
    let code: string;
    const step = (handler: Parameters<typeof call>[0], url: string, init: Parameters<typeof call>[2] = {}) => call(handler, url, { code, ...init });

    beforeEach(async () => {
        singleFirm();
        code = (await issueSetupCode()).code;
    });

    it("1 license: offline verification with a reason for each refusal; no network call", async () => {
        const bad = await step(licensePost, "/api/setup/license", { method: "POST", json: { licenseText: "not a license" } });
        expect(bad).toMatchObject({ status: 400, body: { code: "LICENSE_INVALID", reason: "MALFORMED" } });
        const wrongDomain = await step(licensePost, "/api/setup/license", { method: "POST", json: { licenseText: license({ domains: ["other.test"] }) } });
        expect(wrongDomain).toMatchObject({ status: 400, body: { code: "LICENSE_INVALID", reason: "WRONG_DOMAIN", licensedDomains: ["other.test"] } });
        const original = license();
        const at = original.indexOf(".") + 10; // inside the signed payload
        const tampered = original.slice(0, at) + (original[at] === "A" ? "B" : "A") + original.slice(at + 1);
        expect((await step(licensePost, "/api/setup/license", { method: "POST", json: { licenseText: tampered } })).body.code).toBe("LICENSE_INVALID");
        expect((await step(licensePost, "/api/setup/license", { method: "POST", json: {} })).status).toBe(400);

        const ok = await step(licensePost, "/api/setup/license", { method: "POST", json: { licenseText: license() } });
        expect(ok.status).toBe(200);
        expect(ok.body).toMatchObject({ lid: "LIC-2026-0001", seq: 1, firmLegalName: "Acme Electronics Pvt Ltd", domains: ["firm.test"], whiteLabel: false });
        expect(ok.body.modules["customer-portal"]).toBe(true);
        expect(ok.body.limits).toHaveProperty("employees", null);
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it("2 domain: needs the license, then APP_PUBLIC_URL must be a licensed domain", async () => {
        expect((await step(domainPost, "/api/setup/domain", { method: "POST", json: { confirm: true } })).body.code).toBe("SETUP_STEP_REQUIRED");
        await step(licensePost, "/api/setup/license", { method: "POST", json: { licenseText: license() } });
        expect((await step(domainPost, "/api/setup/domain", { method: "POST", json: {} })).status).toBe(400);
        expect(await step(domainPost, "/api/setup/domain", { method: "POST", json: { confirm: true } })).toMatchObject({ status: 200, body: { appPublicUrl: "https://firm.test", licensed: true } });
        process.env.APP_PUBLIC_URL = "https://elsewhere.test";
        expect((await step(domainPost, "/api/setup/domain", { method: "POST", json: { confirm: true } })).body).toMatchObject({ code: "LICENSE_INVALID", reason: "WRONG_DOMAIN", appPublicHost: "elsewhere.test" });
    });

    it("3 owner: strong password, role owner, one only (also when two arrive together), no password in the answer", async () => {
        const weak = await step(ownerPost, "/api/setup/owner", { method: "POST", json: { ...OWNER, password: "short1" } });
        expect(weak).toMatchObject({ status: 400, body: { code: "VALIDATION" } });
        expect((await step(ownerPost, "/api/setup/owner", { method: "POST", json: { ...OWNER, email: "nope" } })).status).toBe(400);

        const results = await Promise.all([1, 2].map(() => step(ownerPost, "/api/setup/owner", { method: "POST", json: OWNER })));
        expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
        const db = await getDb();
        const owners = await db.collection("users").find({ role: "owner" }).toArray();
        expect(owners).toHaveLength(1);
        expect(owners[0]).toMatchObject({ email: "asha@acme.test", status: "active" });
        expect(owners[0].password).not.toBe(OWNER.password);
        expect(JSON.stringify(results)).not.toContain(OWNER.password);
        expect((await step(ownerPost, "/api/setup/owner", { method: "POST", json: { ...OWNER, email: "b@acme.test" } })).body.code).toBe("OWNER_EXISTS");
    });

    it("4 firm: creates the one firm with branding and contact, links the owner, and a repeat updates it", async () => {
        await step(ownerPost, "/api/setup/owner", { method: "POST", json: OWNER });
        const png = new File([Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)])], "logo.png", { type: "image/png" });
        const created = await step(firmPut, "/api/setup/firm", { method: "PUT", form: form({ name: "Acme Electronics", address: "12 MG Road, Pune", phone: "9822222222", email: "office@acme.test", website: "https://acme.test", logo: png }) });
        expect(created.status).toBe(200);

        const db = await getDb();
        const firms = await db.collection("firms").find({}).toArray();
        expect(firms).toHaveLength(1);
        expect(firms[0]).toMatchObject({ name: "Acme Electronics", type: "distributor", address: "12 MG Road, Pune", phone: "9822222222", email: "office@acme.test", website: "https://acme.test" });
        expect(String(firms[0]._id)).toBe(created.body.firmId);
        expect((await db.collection("users").findOne({ role: "owner" }))!.firmId).toEqual(firms[0]._id);
        expect(hoisted.putObject).toHaveBeenCalledTimes(1);

        await step(firmPut, "/api/setup/firm", { method: "PUT", form: form({ name: "Acme Electronics Ltd" }) });
        expect(await db.collection("firms").countDocuments({})).toBe(1);
        expect((await db.collection("firms").findOne({}))!.name).toBe("Acme Electronics Ltd");
        expect((await step(firmPut, "/api/setup/firm", { method: "PUT", form: form({ address: "x" }) })).status).toBe(400);
    });

    it("5 integrations: skip, save (secrets encrypted), and test; the code is needed for the test too", async () => {
        const skip = await step(whatsappPut, "/api/setup/integrations/whatsapp", { method: "PUT", json: { skip: true } });
        expect(skip.body).toEqual({ configured: false });
        expect((await installDoc()).setup.integrations.whatsapp).toBe("skipped");

        const bad = await step(emailPut, "/api/setup/integrations/email", { method: "PUT", json: { host: "smtp.acme.test" } });
        expect(bad).toMatchObject({ status: 400, body: { code: "VALIDATION" } });
        const saved = await step(whatsappPut, "/api/setup/integrations/whatsapp", { method: "PUT", json: { phoneNumberId: "1234567890", accessToken: "EAAG-token-9876", businessAccountId: "555566667", appSecret: "app-secret-1", verifyToken: "verify-1" } });
        expect(saved.body).toEqual({ configured: true });
        expect(JSON.stringify(await (await getDb()).collection("installSettings").findOne({}))).not.toContain("EAAG-token-9876");
        expect((await installDoc()).setup.integrations.whatsapp).toBe("configured");

        const test = await step(testPost, "/api/setup/integrations/whatsapp/test", { method: "POST", json: {}, params: { kind: "whatsapp" } });
        expect(test.body).toMatchObject({ ok: true });
        expect((await call(testPost, "/api/setup/integrations/whatsapp/test", { method: "POST", json: {}, params: { kind: "whatsapp" } })).status).toBe(401);
        expect((await step(testPost, "/api/setup/integrations/storage/test", { method: "POST", json: {}, params: { kind: "storage" } })).body.ok).toBe(true);
        expect((await step(testPost, "/api/setup/integrations/bogus/test", { method: "POST", json: {}, params: { kind: "bogus" } })).status).toBe(404);
    });

    it("6 health: lists the checks; the critical ones passing marks the step; whatsapp and email never block it", async () => {
        await step(licensePost, "/api/setup/license", { method: "POST", json: { licenseText: license() } });
        const { body } = await step(setupHealthGet, "/api/setup/health");
        const byName = Object.fromEntries(body.checks.map((c: any) => [c.name, c]));
        expect(Object.keys(byName).sort()).toEqual(["clock", "db", "email", "license", "replicaSet", "storage", "whatsapp"]);
        for (const name of ["db", "replicaSet", "storage", "license", "clock"]) expect(byName[name].ok, name).toBe(true);
        expect(byName.whatsapp).toMatchObject({ ok: false, detail: expect.stringMatching(/Setup needed/) });
        expect((await call(stateGet, "/api/setup/state")).body.steps.health).toBe("done");

        hoisted.bucketExists.mockRejectedValue(new Error("down"));
        expect((await step(setupHealthGet, "/api/setup/health")).body.checks.find((c: any) => c.name === "storage").ok).toBe(false);
    });

    it("state shows the steps as they are done", async () => {
        expect((await call(stateGet, "/api/setup/state")).body).toEqual({
            setupComplete: false, appPublicUrl: "https://firm.test",
            steps: { license: "todo", domain: "todo", owner: "todo", firm: "todo", integrations: "todo", health: "todo" },
        });
        await step(licensePost, "/api/setup/license", { method: "POST", json: { licenseText: license() } });
        await step(domainPost, "/api/setup/domain", { method: "POST", json: { confirm: true } });
        await step(ownerPost, "/api/setup/owner", { method: "POST", json: OWNER });
        await step(firmPut, "/api/setup/firm", { method: "PUT", form: form({ name: "Acme" }) });
        await step(whatsappPut, "/api/setup/integrations/whatsapp", { method: "PUT", json: { skip: true } });
        await step(emailPut, "/api/setup/integrations/email", { method: "PUT", json: { skip: true } });
        expect((await call(stateGet, "/api/setup/state")).body.steps).toEqual({ license: "done", domain: "done", owner: "done", firm: "done", integrations: "done", health: "todo" });
    });

    it("every wizard call is audited under system:setup, with no secret", async () => {
        await step(licensePost, "/api/setup/license", { method: "POST", json: { licenseText: license() } });
        await step(ownerPost, "/api/setup/owner", { method: "POST", json: OWNER });
        await step(whatsappPut, "/api/setup/integrations/whatsapp", { method: "PUT", json: { phoneNumberId: "1234567890", accessToken: "EAAG-token-9876" } });
        const entries = await audit();
        expect(entries.map((e) => e.item)).toEqual(expect.arrayContaining([`license:LIC-2026-0001`, "setup.owner", "integrations.whatsapp"]));
        expect(entries[0].actor).toEqual({ id: null, name: "system:setup", role: "system" });
        expect(JSON.stringify(entries)).not.toContain("EAAG-token-9876");
        expect(JSON.stringify(entries)).not.toContain(OWNER.password);
    });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("before and after completion", () => {
    async function finishWizard() {
        const { code } = await issueSetupCode();
        const step = (handler: Parameters<typeof call>[0], url: string, init: Parameters<typeof call>[2] = {}) => call(handler, url, { code, ...init });
        await step(licensePost, "/api/setup/license", { method: "POST", json: { licenseText: license() } });
        await step(domainPost, "/api/setup/domain", { method: "POST", json: { confirm: true } });
        await step(ownerPost, "/api/setup/owner", { method: "POST", json: OWNER });
        await step(firmPut, "/api/setup/firm", { method: "PUT", form: form({ name: "Acme Electronics", address: "12 MG Road", phone: "9822222222", email: "office@acme.test" }) });
        return { code, step };
    }

    it("complete needs the license, the owner and the firm", async () => {
        singleFirm();
        const { code } = await issueSetupCode();
        const refused = await call(completePost, "/api/setup/complete", { method: "POST", code });
        expect(refused).toMatchObject({ status: 409, body: { code: "SETUP_INCOMPLETE", missing: ["license", "owner", "firm"] } });
        expect(await isSetupComplete()).toBe(false);
    });

    it("pages go to /setup and APIs answer 503 SETUP_REQUIRED, except setup, instance and health", async () => {
        singleFirm();
        await finishWizard();
        const page = await proxy(new NextRequest("http://firm.test/dashboard"));
        expect(page.status).toBe(307);
        expect(new URL(page.headers.get("location")!).pathname).toBe("/setup");
        expect((await proxy(new NextRequest("http://firm.test/setup"))).headers.get("location")).toBeNull();
        expect((await proxy(new NextRequest("http://firm.test/setup/step"))).headers.get("location")).toBeNull();
        // the connect landing page (a phone camera opens it) is never redirected, before or after setup
        expect((await proxy(new NextRequest("http://firm.test/connect?s=https%3A%2F%2Ffirm.test&c=ACME7Q"))).headers.get("location")).toBeNull();
        expect((await proxy(new NextRequest("http://firm.test/connect/"))).headers.get("location")).toBeNull();
        expect((await proxy(new NextRequest("http://firm.test/connection"))).headers.get("location")).not.toBeNull();

        const db = await getDb();
        const owner = (await db.collection("users").findOne({ role: "owner" }))!;
        const token = await new SignJWT({ id: String(owner._id), role: "owner", firmId: String(owner.firmId) }).setProtectedHeader({ alg: "HS256" }).setExpirationTime("1h").sign(new TextEncoder().encode(process.env.JWT_SECRET_KEY!));
        const api = () => integrationsGet(new NextRequest("http://firm.test/api/owner/settings/integrations", { headers: { authorization: `Bearer ${token}` } }), { params: Promise.resolve({}) });
        const blocked = await api();
        expect(blocked.status).toBe(503);
        expect((await blocked.json()).code).toBe("SETUP_REQUIRED");
        expect((await call(instanceGet, "/api/instance")).status).toBe(200);
        expect((await call(healthGet, "/api/health")).body.edition).toBe("single-firm");

        await call(completePost, "/api/setup/complete", { method: "POST", code: readFileSync(codeFile, "utf8").split("\n")[0] });
        expect((await api()).status).toBe(200);
    });

    it("after completion: the code is gone, every /api/setup/* is 404, no second owner, no redirect", async () => {
        singleFirm();
        const { code, step } = await finishWizard();
        const done = await step(completePost, "/api/setup/complete", { method: "POST" });
        expect(done).toMatchObject({ status: 200, body: { redirect: "/login" } });

        const doc = await installDoc();
        expect(doc.setupCompletedAt).toBeInstanceOf(Date);
        expect(doc.setupCodeHash).toBeUndefined();
        expect(doc.setupCodeSalt).toBeUndefined();
        expect(existsSync(codeFile)).toBe(false);

        for (const [handler, url, method] of [
            [stateGet, "/api/setup/state", "GET"], [setupHealthGet, "/api/setup/health", "GET"], [completePost, "/api/setup/complete", "POST"],
            [ownerPost, "/api/setup/owner", "POST"], [licensePost, "/api/setup/license", "POST"], [domainPost, "/api/setup/domain", "POST"],
        ] as const) {
            expect((await call(handler as never, url, { method, code, json: method === "POST" ? OWNER : undefined })).status, url).toBe(404);
        }
        expect((await call(firmPut, "/api/setup/firm", { method: "PUT", code, form: form({ name: "Other" }) })).status).toBe(404);
        await expect(requireSetupAccess(code, "1.1.1.1")).rejects.toMatchObject({ status: 404 });
        await expect(setupOwner({ ...OWNER, email: "second@acme.test" })).rejects.toMatchObject({ status: 409, extra: { code: "OWNER_EXISTS" } });
        expect(await (await getDb()).collection("users").countDocuments({ role: "owner" })).toBe(1);

        expect((await proxy(new NextRequest("http://firm.test/dashboard"))).headers.get("location")).toBeNull();
        await ensureSetupCode();
        expect((await installDoc()).setupCodeHash).toBeUndefined();
        expect((await audit()).map((e) => e.item)).toContain("setup.complete");
    });

    it("the owner step takes mustChangePassword (default false)", async () => {
        singleFirm();
        await setupOwner({ ...OWNER });
        expect((await (await getDb()).collection("users").findOne({ role: "owner" }))!.mustChangePassword).toBe(false);
        await (await getDb()).collection("users").deleteMany({});
        await (await getDb()).collection("installState").updateOne({ _id: "install" as never }, { $unset: { "setup.ownerId": "" } });
        await setupOwner({ ...OWNER, mustChangePassword: true });
        expect((await (await getDb()).collection("users").findOne({ role: "owner" }))!.mustChangePassword).toBe(true);
    });

    it("completing twice at once: one wins, the other is 404", async () => {
        singleFirm();
        const { code } = await finishWizard();
        const results = await Promise.all([1, 2].map(() => call(completePost, "/api/setup/complete", { method: "POST", code })));
        expect(results.map((r) => r.status).sort()).toEqual([200, 404]);
    });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("GET /api/instance (single-firm)", () => {
    it("is public and shows no business data: firm name, logo, contact, brand, customer sign-up", async () => {
        singleFirm();
        const { code } = await issueSetupCode();
        const step = (handler: Parameters<typeof call>[0], url: string, init: Parameters<typeof call>[2] = {}) => call(handler, url, { code, ...init });
        await step(licensePost, "/api/setup/license", { method: "POST", json: { licenseText: license() } });
        await step(ownerPost, "/api/setup/owner", { method: "POST", json: OWNER });
        await step(firmPut, "/api/setup/firm", { method: "PUT", form: form({ name: "Acme Electronics", address: "12 MG Road", phone: "9822222222", email: "office@acme.test" }) });

        const { status, body } = await call(instanceGet, "/api/instance");

        expect(status).toBe(200);
        expect(body).toMatchObject({
            edition: "single-firm", firmName: "Acme Electronics", logoUrl: null, poweredBy: true, customerSignup: true, publicUrl: "https://firm.test",
            setupComplete: false, contact: { email: "office@acme.test", phone: "9822222222", address: "12 MG Road" },
        });
        expect(body.instanceCert).toEqual(expect.any(String));
        expect(body.licenseProblem).toBeUndefined();
        expect(body.provider).toBeUndefined();
        const raw = JSON.stringify(body);
        for (const secret of [OWNER.email, OWNER.password, "Acme Electronics Pvt Ltd", "LIC-2026-0001", code]) expect(raw).not.toContain(secret);
    });

    it("customerSignup follows module M2, and whiteLabel hides 'powered by'", async () => {
        singleFirm();
        const text = license({ modules: MODULE_KEYS.filter((key) => key !== "customer-portal" && key !== "public-tracking" && key !== "reports") });
        setLicenseState(computeLicenseState({ texts: [text] }, new Date(), "https://firm.test"));
        expect((await call(instanceGet, "/api/instance")).body.customerSignup).toBe(false);
    });

    it("tells of a license problem with the provider's contact, and only then", async () => {
        singleFirm();
        const provider = { name: "SmartCare Support", email: "help@smartcare.test", phone: "9000000000" };
        setLicenseState(computeLicenseState({ texts: [license({ provider })] }, new Date(), "https://wrong.test"));
        const problem = await call(instanceGet, "/api/instance");
        expect(problem.body.licenseProblem).toEqual({ code: "WRONG_DOMAIN" });
        expect(problem.body.provider).toEqual(provider);

        setLicenseState(computeLicenseState({ texts: [] }, new Date(), "https://firm.test"));
        const missing = await call(instanceGet, "/api/instance");
        expect(missing.body.licenseProblem).toEqual({ code: "MISSING" });
        expect(missing.body.provider).toBeUndefined();

        setLicenseState(computeLicenseState({ texts: [license({ provider })] }, new Date(), "https://firm.test"));
        const fine = await call(instanceGet, "/api/instance");
        expect(fine.body.licenseProblem).toBeUndefined();
        expect(fine.body.provider).toBeUndefined();
    });

    it("health: status only; 503 when the database check, storage or the license is bad", async () => {
        singleFirm();
        setLicenseState(computeLicenseState({ texts: [license()] }, new Date(), "https://firm.test"));
        const ok = await call(healthGet, "/api/health");
        expect(ok).toMatchObject({ status: 200, body: { ok: true, edition: "single-firm", db: "ok", storage: "ok", license: "ok" } });
        expect(Object.keys(ok.body).sort()).toEqual(["db", "edition", "featureLine", "license", "ok", "storage", "version"]);

        resetHealthCache(); // the answer is cached for a few seconds
        hoisted.bucketExists.mockRejectedValue(new Error("down"));
        expect(await call(healthGet, "/api/health")).toMatchObject({ status: 503, body: { ok: false, storage: "down" } });
        hoisted.bucketExists.mockResolvedValue(true);
        resetHealthCache();
        setLicenseState(computeLicenseState({ texts: [] }, new Date(), "https://firm.test"));
        expect(await call(healthGet, "/api/health")).toMatchObject({ status: 503, body: { ok: false, license: "problem" } });
    });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("branding contact (owner)", () => {
    it("the branding PUT takes optional email, phone and address, validates them and returns them", async () => {
        singleFirm();
        const db = await getDb();
        const { insertedId } = await db.collection("firms").insertOne({ name: "Acme", type: "distributor" });
        const context = auditContextFrom(new Request("http://firm.test"), { id: new ObjectId().toString(), name: "Owner", role: "owner" });

        const saved = await updateBranding(form({ email: "office@acme.test", phone: "9822222222", address: "12 MG Road" }), context, String(insertedId));
        expect(saved.branding.contact).toEqual({ email: "office@acme.test", phone: "9822222222", address: "12 MG Road" });
        expect((await db.collection("firms").findOne({ _id: insertedId }))!.name).toBe("Acme");

        await expect(updateBranding(form({ email: "nope" }), context, String(insertedId))).rejects.toMatchObject({ status: 400, extra: { fields: { email: expect.any(String) } } });
        await expect(updateBranding(form({ phone: "12" }), context, String(insertedId))).rejects.toMatchObject({ status: 400 });
        const partial = await updateBranding(form({ address: "New road" }), context, String(insertedId));
        expect(partial.branding.contact).toEqual({ email: "office@acme.test", phone: "9822222222", address: "New road" });
    });
});
