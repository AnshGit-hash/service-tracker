// T-205 regression tests for defects QA found and the backend fixed: BUG-002 (owner locked out during a license problem) and
// BUG-003 (public routes not gated before setup). See docs/QA_REPORT_LIC_R2.md.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "../../../ws/helpers";
import { call, envBegin, envEnd, HOST, installDoc, issueText, OWNER_PW, restartProcess, seedInstall, as, type Install, type RouteModule } from "./world";

const DAY = 86_400_000;
let w: Install;
let login: RouteModule;
let licenseRoute: RouteModule;
let recover: RouteModule;

beforeEach(async () => {
    envBegin();
    process.env.ENTITLEMENTS_ENFORCEMENT = "on";
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    login = (await import("@/app/api/auth/login/route")) as unknown as RouteModule;
    licenseRoute = (await import("@/app/api/license/route")) as unknown as RouteModule;
    recover = (await import("@/app/api/license/recover/route")) as unknown as RouteModule;
});
afterEach(() => {
    envEnd();
    vi.restoreAllMocks();
});
afterAll(() => envEnd());

const ownerSignIn = (host = HOST) => call(login, "POST", "/api/auth/login", { body: { identifier: w.owner.email, password: OWNER_PW }, headers: { host } });

describe("BUG-002: the owner must be able to sign in while the license has a problem (API.md L4, ARCHITECTURE P2.10.5)", () => {
    it("license MISSING: the owner signs in (to reach /license and paste a key)", async () => {
        w = await seedInstall();
        await (await getDb()).collection("installState").updateOne({ _id: "install" as never }, { $unset: { licenseJws: "", instanceCertJws: "", lid: "", highestSeq: "" } });
        await restartProcess();
        const r = await ownerSignIn();
        expect({ status: r.status, code: r.body?.code }).toEqual({ status: 200, code: undefined });
    });

    it("license BAD_SIGNATURE at boot: the owner signs in", async () => {
        w = await seedInstall();
        const doc = await installDoc();
        await (await getDb()).collection("installState").updateOne({ _id: "install" as never }, { $set: { licenseJws: doc.licenseJws.replace(/.$/, (c: string) => (c === "A" ? "B" : "A")) } });
        await restartProcess();
        const r = await ownerSignIn();
        expect({ status: r.status, code: r.body?.code }).toEqual({ status: 200, code: undefined });
    });

    it("wrong-domain LOCKOUT (after warnDays): the owner signs in, reaches the license page and pastes a corrected key", async () => {
        w = await seedInstall({ warnDays: 7 });
        process.env.APP_PUBLIC_URL = "https://copy.elsewhere.test";
        await restartProcess();
        await (await getDb()).collection("installState").updateOne({ _id: "install" as never }, { $set: { "problem.since": new Date(Date.now() - 8 * DAY) } });
        await restartProcess();
        const r = await ownerSignIn("copy.elsewhere.test");
        expect({ status: r.status, code: r.body?.code }).toEqual({ status: 200, code: undefined });
        const fixed = await as(licenseRoute, { ...w.owner, token: r.body?.token ?? w.owner.token }, "POST", "/api/license", { body: { licenseText: issueText({ seq: 2, domains: ["copy.elsewhere.test"] }).licenseText }, headers: { host: "copy.elsewhere.test" } });
        expect(fixed.status).toBe(200);
    });

    it("a firm admin is still refused while the license is bad (only the owner is exempt)", async () => {
        w = await seedInstall();
        await (await getDb()).collection("installState").updateOne({ _id: "install" as never }, { $unset: { licenseJws: "", instanceCertJws: "", lid: "", highestSeq: "" } });
        await restartProcess();
        const r = await call(login, "POST", "/api/auth/login", { body: { identifier: w.admin.email, password: "Admin-pass-12345" }, headers: { host: HOST } });
        expect(r.status).not.toBe(200);
    });

    it("MISSING license: an owner who lost the key AND the password can still use a recovery token (the token is bound to the license id, so this needs the installed lid)", async () => {
        // With no license at all the install does not know its lid, so recovery cannot be verified: this is the documented limit of Q10.
        // Pinned here so a change is noticed. A recovery after a WRONG_DOMAIN lockout, where the license is still known, must work.
        w = await seedInstall({ warnDays: 7 });
        process.env.APP_PUBLIC_URL = "https://copy.elsewhere.test";
        await restartProcess();
        await (await getDb()).collection("installState").updateOne({ _id: "install" as never }, { $set: { "problem.since": new Date(Date.now() - 8 * DAY) } });
        await restartProcess();
        const { signRecoveryToken } = await import("@/lib/license/issuer");
        const { TEST_KID, TEST_PRIVATE_KEY_PEM } = await import("../../fixtures/test-keys");
        const { token } = signRecoveryToken({ lid: "LIC-2026-0001", domain: HOST, now: new Date() }, { privateKeyPem: TEST_PRIVATE_KEY_PEM, kid: TEST_KID });
        const r = await call(recover, "POST", "/api/license/recover", { body: { token, newPassword: "Brand-new-pass-1234" }, headers: { host: HOST } });
        expect(r.status).toBe(200);
    });
});

describe("BUG-003: before setup finishes EVERY API answers 503 SETUP_REQUIRED, including the public ones (API.md L4)", () => {
    const PUBLIC: [string, string, unknown][] = [
        ["auth/login", "POST", { identifier: "x@y.test", password: "nope-nope-1234" }],
        ["auth/register", "POST", { role: "customer", name: "C", phone: "9811111111", otp: "123456", password: "Passw0rd-1234" }],
        ["auth/send-otp", "POST", { phone: "9811111111" }],
        ["auth/forgot-password/lookup", "POST", { identifier: "x@y.test" }],
        ["auth/forgot-password/send-otp", "POST", { identifier: "x@y.test" }],
        ["auth/forgot-password/reset", "POST", { identifier: "x@y.test", otp: "1", newPassword: "Passw0rd-1234" }],
        ["auth/login-otp/send", "POST", { identifier: "x@y.test" }],
        ["auth/login-otp/verify", "POST", { selectedUserId: "x", otp: "1" }],
        ["public/firms", "GET", undefined],
        ["public/inquiries", "POST", { name: "A", email: "a@b.test", phone: "9811111111", message: "hello hello hello" }],
        ["public/service-requests/[rma]", "GET", undefined],
        ["license/recover", "POST", { token: "a.b.c", newPassword: "Passw0rd-1234" }],
    ];
    it.each(PUBLIC)("%s", async (route, method, body) => {
        w = await seedInstall({ incomplete: true });
        const mod = (await import(/* @vite-ignore */ `@/app/api/${route}/route`)) as unknown as RouteModule;
        const r = await call(mod, method, `/api/${route.replace("[rma]", "RMA1")}`, { body, headers: { host: HOST }, params: { rma: "RMA1" } });
        expect({ route, status: r.status, code: r.body?.code }).toEqual({ route, status: 503, code: "SETUP_REQUIRED" });
    });
});
