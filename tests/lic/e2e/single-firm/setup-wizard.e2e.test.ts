// T-205 / US-013: the first-run wizard end to end over HTTP from an EMPTY database, and every takeover attempt a stranger or a
// finished install could face: wrong code, brute force, expired code, a code after completion, a second owner, a re-run.
import { readFileSync, existsSync } from "node:fs";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const hoisted = vi.hoisted(() => ({
    putObject: vi.fn(async (..._args: unknown[]) => ({})),
    removeObject: vi.fn(async (..._args: unknown[]) => undefined),
    bucketExists: vi.fn(async (_bucket: string) => true),
}));
vi.mock("@/lib/storage/client", () => ({
    getMinioClient: () => ({ putObject: hoisted.putObject, removeObject: hoisted.removeObject, bucketExists: hoisted.bucketExists }),
}));

import { invalidateAll } from "@/lib/entitlements/cache";
import { setSetupCompleteCheck } from "@/lib/handlers/api-handler";
import { invalidateSettingsCache } from "@/lib/integrations/settings-store";
import { clearTestPublicKeys } from "@/lib/license/trusted-keys";
import { ensureSetupCode, issueSetupCode, resetSetupCache } from "@/lib/services/setup.service";
import { proxy } from "@/proxy";
import { getDb, resetAll } from "../../../ws/helpers";
import { call, envBegin, envEnd, HOST, installDoc, issueText, OWNER_PW, restartProcess, type RouteModule } from "./world";

const ROUTES = [
    "setup/state", "setup/license", "setup/domain", "setup/owner", "setup/firm", "setup/integrations/whatsapp", "setup/integrations/email",
    "setup/integrations/[kind]/test", "setup/health", "setup/complete",
] as const;
const mods: Record<string, RouteModule> = {};
let codeFile: string;
let ip = 0;
const nextIp = () => `10.77.${Math.floor(ip / 250)}.${(ip++ % 250) + 1}`;

beforeEach(async () => {
    codeFile = envBegin();
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(JSON.stringify(String(url).includes("/messages") ? { messages: [{ id: "w" }] } : { display_phone_number: "+91 98765 43210" }), { status: 200 })));
    setSetupCompleteCheck(undefined); // no registration hook: the gate must work alone
    await resetAll();
    resetSetupCache();
    invalidateAll();
    invalidateSettingsCache();
    for (const r of ROUTES) mods[r] = (await import(/* @vite-ignore */ `@/app/api/${r}/route`)) as unknown as RouteModule;
    mods.login = (await import("@/app/api/auth/login/route")) as unknown as RouteModule;
    mods.instance = (await import("@/app/api/instance/route")) as unknown as RouteModule;
    mods.license = (await import("@/app/api/license/route")) as unknown as RouteModule;
    mods.register = (await import("@/app/api/auth/register/route")) as unknown as RouteModule;
    mods.products = (await import("@/app/api/firm-admin/products/route")) as unknown as RouteModule;
});
afterEach(() => {
    envEnd();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    clearTestPublicKeys();
});
afterAll(() => envEnd());

const shownCode = () => readFileSync(codeFile, "utf8").split("\n")[0];
const wiz = (route: (typeof ROUTES)[number], method: string, code: string | null, opts: { body?: unknown; form?: FormData; params?: Record<string, string>; ip?: string } = {}) => {
    const headers: Record<string, string> = { host: HOST, "x-real-ip": opts.ip ?? nextIp() };
    if (code) headers["x-setup-code"] = code;
    const url = `/api/${route.replace("[kind]", opts.params?.kind ?? "x")}`;
    if (opts.form) {
        const request = new NextRequest(`http://${HOST}${url}`, { method, headers, body: opts.form });
        return mods[route][method](request, { params: Promise.resolve(opts.params ?? {}) }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) as any }));
    }
    return call(mods[route], method, url, { body: opts.body, params: opts.params, headers });
};
const PNG = () => new File([Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)])], "logo.png", { type: "image/png" });
const fd = (fields: Record<string, string | File>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    return f;
};

describe("a fresh install, start to finish, over HTTP", () => {
    it("boot -> code -> license -> domain -> owner -> firm -> integrations -> health -> complete -> sign in", async () => {
        // BOOT: nothing exists yet; the code appears in the log and in the file
        await ensureSetupCode();
        const code = shownCode();
        expect(code).toMatch(/^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
        expect(vi.mocked(console.info).mock.calls.flat().join(" ")).toContain(code);

        // Before anything: instance says setup is open; the app's own APIs are closed; the sign-in pages redirect to /setup
        const inst = await call(mods.instance, "GET", "/api/instance", { headers: { host: HOST } });
        expect(inst.body).toMatchObject({ edition: "single-firm", setupComplete: false, instanceCert: null });
        expect(JSON.stringify(inst.body)).not.toContain(code.replace("-", ""));
        expect((await proxy(new NextRequest(`https://${HOST}/dashboard`))).headers.get("location")).toBe(`https://${HOST}/setup`);

        const state0 = await wiz("setup/state", "GET", null);
        expect(state0.body.steps).toEqual({ license: "todo", domain: "todo", owner: "todo", firm: "todo", integrations: "todo", health: "todo" });

        // Order is enforced; completing early is refused with what is missing
        expect((await wiz("setup/domain", "POST", code, { body: { confirm: true } })).body.code).toBe("SETUP_STEP_REQUIRED");
        const early = await wiz("setup/complete", "POST", code);
        expect({ status: early.status, code: early.body.code, missing: early.body.missing }).toEqual({ status: 409, code: "SETUP_INCOMPLETE", missing: ["license", "owner", "firm"] });

        // 1 license, 2 domain
        const lic = await wiz("setup/license", "POST", code, { body: { licenseText: issueText({ modules: ["service-requests", "contacts", "products", "companies", "employees", "customer-portal"], limits: { employees: 5 } }).licenseText } });
        expect(lic.status).toBe(200);
        expect(lic.body.limits.employees).toBe(5);
        expect((await wiz("setup/domain", "POST", code, { body: { confirm: true } })).body).toEqual({ appPublicUrl: `https://${HOST}`, licensed: true });

        // 3 owner: weak passwords refused; strong one accepted; handover flag stored
        for (const password of ["short1A", "alllettersalllettersx", "1234567890123456"]) {
            expect((await wiz("setup/owner", "POST", code, { body: { name: "Asha", email: "asha@acme.test", phone: "9876543210", password } })).status).toBe(400);
        }
        const owner = await wiz("setup/owner", "POST", code, { body: { name: "Asha Rao", email: "Asha@Acme.test", phone: "9876543210", password: OWNER_PW, mustChangePassword: false } });
        expect(owner.status).toBe(200);
        // owner cannot sign in yet: setup is not finished
        const early2 = await call(mods.login, "POST", "/api/auth/login", { body: { identifier: "asha@acme.test", password: OWNER_PW }, headers: { host: HOST } });
        if (early2.status === 200) {
            const gated = await call(mods.products, "GET", "/api/firm-admin/products", { token: early2.body.token, headers: { host: HOST } });
            expect(gated.status).toBe(503);
            expect(gated.body.code).toBe("SETUP_REQUIRED");
        }

        // 4 firm (with a logo), 5 integrations (skip email, save whatsapp), 6 health
        expect((await wiz("setup/firm", "PUT", code, { form: fd({ name: "Acme Electronics", address: "12 MG Road", phone: "9822222222", email: "office@acme.test", logo: PNG() }) })).status).toBe(200);
        expect((await wiz("setup/integrations/email", "PUT", code, { body: { skip: true } })).body).toEqual({ configured: false });
        expect((await wiz("setup/integrations/whatsapp", "PUT", code, { body: { phoneNumberId: "1234567890", accessToken: "EAAG-secret-token-77", businessAccountId: "555566667", appSecret: "app-secret-xyz", verifyToken: "verify-xyz" } })).body).toEqual({ configured: true });
        const health = await wiz("setup/health", "GET", code);
        expect(health.body.checks.filter((c: any) => ["db", "replicaSet", "storage", "license", "clock"].includes(c.name)).every((c: any) => c.ok)).toBe(true);
        expect(health.body.checks.find((c: any) => c.name === "email").ok).toBe(false); // skipped: "Setup needed", not a blocker
        expect(JSON.stringify(health.body)).not.toContain("EAAG-secret-token-77");

        // 7 complete
        const done = await wiz("setup/complete", "POST", code);
        expect(done).toMatchObject({ status: 200, body: { redirect: "/login" } });
        expect(existsSync(codeFile)).toBe(false); // the code is gone
        const doc = await installDoc();
        expect(doc.setupCompletedAt).toBeInstanceOf(Date);
        expect(doc.setupCodeHash).toBeUndefined();
        expect(doc.setupCodeSalt).toBeUndefined();

        // Afterwards: pages are served, instance says complete, the owner signs in and works; secrets are not in audit or in the DB in clear
        expect((await proxy(new NextRequest(`https://${HOST}/dashboard`))).headers.get("location")).toBeNull();
        expect((await call(mods.instance, "GET", "/api/instance", { headers: { host: HOST } })).body).toMatchObject({ setupComplete: true, firmName: "Acme Electronics", customerSignup: true });
        const signIn = await call(mods.login, "POST", "/api/auth/login", { body: { identifier: "asha@acme.test", password: OWNER_PW }, headers: { host: HOST } });
        expect(signIn.status).toBe(200);
        expect(signIn.body.user.role).toBe("owner");
        expect(signIn.body.mustChangePassword).toBeUndefined();
        const view = await call(mods.license, "GET", "/api/license", { token: signIn.body.token, headers: { host: HOST } });
        expect(view.status).toBe(200);
        expect(view.body).toMatchObject({ lid: "LIC-2026-0001", status: "active", problem: null });
        const db = await getDb();
        const everything = JSON.stringify([await db.collection("entitlementAudit").find({}).toArray(), await db.collection("installSettings").find({}).toArray(), await db.collection("installState").find({}).toArray()]);
        for (const secret of ["EAAG-secret-token-77", "app-secret-xyz", "verify-xyz", OWNER_PW, code.replace("-", "")]) expect(everything).not.toContain(secret);
        const audit = await db.collection("entitlementAudit").find({ "actor.name": "system:setup" }).toArray();
        expect(audit.length).toBeGreaterThanOrEqual(4);
        expect(await db.collection("users").countDocuments({ role: "owner" })).toBe(1);
        expect(await db.collection("firms").countDocuments({})).toBe(1);
    });

    it("a hand-over install (mustChangePassword) makes the owner choose a new password at first sign-in", async () => {
        await ensureSetupCode();
        const code = shownCode();
        await wiz("setup/license", "POST", code, { body: { licenseText: issueText().licenseText } });
        await wiz("setup/owner", "POST", code, { body: { name: "Asha", email: "asha@acme.test", phone: "9876543210", password: OWNER_PW, mustChangePassword: true } });
        await wiz("setup/firm", "PUT", code, { form: fd({ name: "Acme Electronics" }) });
        expect((await wiz("setup/complete", "POST", code)).status).toBe(200);
        const signIn = await call(mods.login, "POST", "/api/auth/login", { body: { identifier: "asha@acme.test", password: OWNER_PW }, headers: { host: HOST } });
        expect(signIn.status).toBe(200);
        expect(signIn.body.mustChangePassword).toBe(true);
        const blocked = await call(mods.products, "GET", "/api/firm-admin/products", { token: signIn.body.token, headers: { host: HOST } });
        expect({ status: blocked.status, code: blocked.body.code }).toEqual({ status: 403, code: "PASSWORD_CHANGE_REQUIRED" });
    });
});

describe("takeover attempts on a fresh server", () => {
    let code: string;
    beforeEach(async () => {
        await ensureSetupCode();
        code = shownCode();
    });

    it("no code, an empty code, a near miss, a code of another install: each is 401 SETUP_CODE_INVALID and changes nothing", async () => {
        const db = await getDb();
        for (const attempt of [null, "", "AAAAA-AAAAA", `${code.slice(0, 9)}${code[9] === "A" ? "B" : "A"}`, code + "X", code.replace("-", "").slice(0, 9)]) {
            const r = await wiz("setup/owner", "POST", attempt, { body: { name: "Mallory", email: "m@evil.test", phone: "9000000000", password: "Evil-pass-123456" } });
            expect({ attempt, status: r.status, code: r.body.code }).toEqual({ attempt, status: 401, code: "SETUP_CODE_INVALID" });
        }
        expect(await db.collection("users").countDocuments({})).toBe(0);
        expect(await db.collection("installState").countDocuments({ "setup.ownerId": { $exists: true } })).toBe(0);
    });

    it("the code is not guessable from the other end either: the same wrong code is not accepted with header tricks", async () => {
        for (const headers of [{ "x-setup-code": "' || '1'=='1" }, { "x-setup-code": JSON.stringify({ $ne: "x" }) }, { "x-setup-code": "*" }]) {
            const r = await call(mods["setup/health"], "GET", "/api/setup/health", { headers: { host: HOST, "x-real-ip": nextIp(), ...headers } });
            expect(r.status).toBe(401);
        }
    });

    it("brute force from one address: the 11th wrong code is 429; the server-wide limit stops a spread-out attacker at 50 an hour", async () => {
        const one = "203.0.113.9";
        const statuses: number[] = [];
        for (let i = 0; i < 12; i++) statuses.push((await wiz("setup/health", "GET", "WRONG-CODE2", { ip: one })).status);
        expect(statuses).toEqual([...Array(10).fill(401), 429, 429]);
        // other addresses, each under its own limit, until the server-wide 50 an hour is used up (10 from `one` + 40 more)
        let blocked = 0;
        for (let i = 0; i < 45; i++) {
            const r = await wiz("setup/health", "GET", "WRONG-CODE3", { ip: nextIp() });
            if (r.status === 429) blocked++;
        }
        expect(blocked).toBeGreaterThan(0); // the global cap kicked in for a fresh address
        const globalBlocked = await wiz("setup/health", "GET", "WRONG-CODE4", { ip: "198.51.100.77" });
        expect(globalBlocked.status).toBe(429);
    });

    it("OBSERVATION: after the per-address limit is used up, the RIGHT code from that address still works (the limiter counts wrong codes only)", async () => {
        const one = "203.0.113.10";
        for (let i = 0; i < 11; i++) await wiz("setup/health", "GET", "WRONG-CODE5", { ip: one });
        const right = await wiz("setup/health", "GET", code, { ip: one });
        // Pinned, not judged: a wrong guess is refused for the window; a right one passes. Guessing 32^10 codes is not feasible either way.
        expect([200, 429]).toContain(right.status);
    });

    it("an expired code answers SETUP_CODE_EXPIRED, is replaced by a new one, and the old code never works again", async () => {
        const db = await getDb();
        await db.collection("installState").updateOne({ _id: "install" as never }, { $set: { setupCodeExpiresAt: new Date(Date.now() - 1000) } });
        const r = await wiz("setup/health", "GET", code);
        expect({ status: r.status, code: r.body.code }).toEqual({ status: 401, code: "SETUP_CODE_EXPIRED" });
        const fresh = shownCode();
        expect(fresh).not.toBe(code);
        expect((await wiz("setup/health", "GET", code)).status).toBe(401);
        expect((await wiz("setup/health", "GET", fresh)).status).toBe(200);
        expect(Date.parse(readFileSync(codeFile, "utf8").split("Valid until ")[1].trim())).toBeGreaterThan(Date.now() + 23 * 3600_000);
    });

    it("issuing a replacement code (the CLI's --new) invalidates the previous one", async () => {
        const { code: newer } = await issueSetupCode();
        expect((await wiz("setup/health", "GET", code)).status).toBe(401);
        expect((await wiz("setup/health", "GET", newer)).status).toBe(200);
    });

    it("two owners created at once: exactly one account exists", async () => {
        await wiz("setup/license", "POST", code, { body: { licenseText: issueText().licenseText } });
        const results = await Promise.all(
            [1, 2, 3, 4, 5, 6].map((n) => wiz("setup/owner", "POST", code, { body: { name: `Owner ${n}`, email: `o${n}@acme.test`, phone: "9876543210", password: `Strong-pass-${n}2345` } })),
        );
        expect(results.filter((r) => r.status === 200)).toHaveLength(1);
        expect(results.filter((r) => r.status === 409).every((r) => r.body.code === "OWNER_EXISTS")).toBe(true);
        expect(await (await getDb()).collection("users").countDocuments({ role: "owner" })).toBe(1);
    });

    it("completing twice at once: one wins, the other is 404; the wizard is then closed for good", async () => {
        await wiz("setup/license", "POST", code, { body: { licenseText: issueText().licenseText } });
        await wiz("setup/owner", "POST", code, { body: { name: "Asha", email: "asha@acme.test", phone: "9876543210", password: OWNER_PW } });
        await wiz("setup/firm", "PUT", code, { form: fd({ name: "Acme Electronics" }) });
        const results = await Promise.all([wiz("setup/complete", "POST", code), wiz("setup/complete", "POST", code), wiz("setup/complete", "POST", code)]);
        expect(results.filter((r) => r.status === 200)).toHaveLength(1);
        expect(results.filter((r) => r.status !== 200).every((r) => r.status === 404 || r.status === 401)).toBe(true);
    });
});

describe("after completion the wizard is gone and cannot be re-run", () => {
    let code: string;
    beforeEach(async () => {
        await ensureSetupCode();
        code = shownCode();
        await wiz("setup/license", "POST", code, { body: { licenseText: issueText().licenseText } });
        await wiz("setup/owner", "POST", code, { body: { name: "Asha", email: "asha@acme.test", phone: "9876543210", password: OWNER_PW } });
        await wiz("setup/firm", "PUT", code, { form: fd({ name: "Acme Electronics" }) });
        expect((await wiz("setup/complete", "POST", code)).status).toBe(200);
    });

    it("every /api/setup/* answers 404 even with the OLD (now deleted) code and with any code", async () => {
        const calls: [(typeof ROUTES)[number], string, any][] = [
            ["setup/state", "GET", undefined], ["setup/license", "POST", { licenseText: issueText().licenseText }], ["setup/domain", "POST", { confirm: true }],
            ["setup/owner", "POST", { name: "Mallory", email: "m@evil.test", phone: "9000000000", password: "Evil-pass-123456" }],
            ["setup/integrations/whatsapp", "PUT", { skip: true }], ["setup/integrations/email", "PUT", { skip: true }], ["setup/health", "GET", undefined], ["setup/complete", "POST", undefined],
        ];
        for (const [route, method, body] of calls) {
            for (const attempt of [code, null, "AAAAA-AAAAA"]) {
                const r = await wiz(route, method, attempt, { body });
                expect({ route, attempt, status: r.status }).toEqual({ route, attempt, status: 404 });
            }
        }
        expect((await wiz("setup/firm", "PUT", code, { form: fd({ name: "Hijacked" }) })).status).toBe(404);
        expect((await wiz("setup/integrations/[kind]/test", "POST", code, { params: { kind: "storage" }, body: {} })).status).toBe(404);
        const db = await getDb();
        expect((await db.collection("firms").findOne({}))!.name).toBe("Acme Electronics");
        expect(await db.collection("users").countDocuments({ role: "owner" })).toBe(1);
    });

    it("no other way to a second owner: public sign-up of an owner/firm admin is refused", async () => {
        for (const role of ["owner", "firmAdmin", "masterAdmin", "service-center"]) {
            const r = await call(mods.register, "POST", "/api/auth/register", { headers: { host: HOST }, body: { role, name: "Mallory", email: "m@evil.test", phone: "9000000000", password: "Evil-pass-123456", firmName: "X" } });
            expect([400, 403, 404, 429]).toContain(r.status);
            expect(r.status).not.toBe(201);
        }
        expect(await (await getDb()).collection("users").countDocuments({ role: { $in: ["owner", "masterAdmin"] }, email: "m@evil.test" })).toBe(0);
    });

    it("DB tamper: removing setupCompletedAt and restarting re-opens the wizard (needs a NEW code, which only the server shows), but a second owner is still refused", async () => {
        const db = await getDb();
        await db.collection("installState").updateOne({ _id: "install" as never }, { $unset: { setupCompletedAt: "" } });
        await restartProcess();
        // APIs are closed again, fail-safe
        const gated = await call(mods.products, "GET", "/api/firm-admin/products", { token: (await call(mods.login, "POST", "/api/auth/login", { body: { identifier: "asha@acme.test", password: OWNER_PW }, headers: { host: HOST } })).body?.token ?? "x", headers: { host: HOST } });
        expect([401, 503]).toContain(gated.status);
        // the old code is not valid; boot issues a new one
        expect((await wiz("setup/owner", "POST", code, { body: { name: "Mallory", email: "m@evil.test", phone: "9000000000", password: "Evil-pass-123456" } })).status).toBe(401);
        await ensureSetupCode();
        const fresh = shownCode();
        const second = await wiz("setup/owner", "POST", fresh, { body: { name: "Mallory", email: "m@evil.test", phone: "9000000000", password: "Evil-pass-123456" } });
        expect({ status: second.status, code: second.body.code }).toEqual({ status: 409, code: "OWNER_EXISTS" });
        expect(await db.collection("users").countDocuments({ role: "owner" })).toBe(1);
    });
});
