// T-205 / US-015: every bad-license case, over HTTP and across a simulated restart.
//   missing, malformed, bad signature, unknown key, wrong edition, wrong firm, older seq, wrong domain (warning, then lockout,
//   persisting across a restart), revoked, clock rolled back, unknown module names, updates-until passed.
// Also: changing ANY character of a key fails it (US-012).
import { generateKeyPairSync } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mutateToken, signCompactJwsFor } from "./licenseForge";
import { signRevocationStatus } from "@/lib/license/issuer";
import { checkRevocation } from "@/lib/license/revocation";
import { verifyLicenseText } from "@/lib/license/verify";
import { parseLicenseFile } from "@/lib/license/format";
import { licenseState } from "@/lib/license/state";
import { getDb } from "../../../ws/helpers";
import { TEST_KID, TEST_PRIVATE_KEY_PEM } from "../../fixtures/test-keys";
import { as, call, envBegin, envEnd, HOST, installDoc, issueText, restartProcess, seedInstall, type Install, type RouteModule } from "./world";

let licenseRoute: RouteModule;
let instanceRoute: RouteModule;
let healthRoute: RouteModule;
let products: RouteModule;
let login: RouteModule;
let setupLicense: RouteModule;
beforeAll(async () => {
    licenseRoute = (await import("@/app/api/license/route")) as unknown as RouteModule;
    instanceRoute = (await import("@/app/api/instance/route")) as unknown as RouteModule;
    healthRoute = (await import("@/app/api/health/route")) as unknown as RouteModule;
    products = (await import("@/app/api/firm-admin/products/route")) as unknown as RouteModule;
    login = (await import("@/app/api/auth/login/route")) as unknown as RouteModule;
    setupLicense = (await import("@/app/api/setup/license/route")) as unknown as RouteModule;
});

const DAY = 86_400_000;
let w: Install;
beforeEach(async () => {
    envBegin();
    process.env.ENTITLEMENTS_ENFORCEMENT = "on"; // the supported production setting; BUG-001 covers the other values
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
    envEnd();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

const listProducts = (person: Install["admin"] | null, host = HOST) => as(products, person, "GET", "/api/firm-admin/products", { headers: { host } });
const paste = (text: string) => as(licenseRoute, w.owner, "POST", "/api/license", { body: { licenseText: text } });

// A foreign signing key: valid Ed25519, trusted by nobody.
const foreign = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }) as string;

describe("pasting a key on an installed copy (POST /api/license, owner): each reason code, and the old key stays", () => {
    beforeEach(async () => {
        w = await seedInstall({ seq: 2, lid: "LIC-2026-0007", modules: ["service-requests", "contacts", "products", "companies", "employees"] });
    });

    const stillRunsOnOldKey = async () => {
        expect(licenseState()).toMatchObject({ kind: "active", license: { payload: { seq: 2, lid: "LIC-2026-0007" } } });
        expect((await listProducts(w.admin)).status).toBe(200);
    };

    it("MALFORMED: not a license at all, empty blocks, a duplicated block", async () => {
        const good = issueText({ seq: 3, lid: "LIC-2026-0007" }).licenseText;
        for (const text of ["hello", "-----BEGIN SMARTCARE LICENSE-----\n-----END SMARTCARE LICENSE-----", good + good, good.split("-----BEGIN SMARTCARE INSTANCE")[0]]) {
            const r = await paste(text);
            expect({ status: r.status, code: r.body.code, reason: r.body.reason }).toEqual({ status: 400, code: "LICENSE_INVALID", reason: "MALFORMED" });
        }
        await stillRunsOnOldKey();
    });

    it("BAD_SIGNATURE (or MALFORMED for structure): one changed character in the license token, its signature, or the certificate", async () => {
        const good = issueText({ seq: 3, lid: "LIC-2026-0007" }).licenseText;
        const tokens = parseLicenseFile(good)!;
        const cases: [string, string][] = [
            ["signature of the license", mutateToken(good, "license", tokens.licenseJws.length - 5)],
            ["payload of the license", mutateToken(good, "license", tokens.licenseJws.indexOf(".") + 20)],
            ["signature of the certificate", mutateToken(good, "certificate", tokens.instanceCertJws.length - 5)],
            ["payload of the certificate", mutateToken(good, "certificate", tokens.instanceCertJws.indexOf(".") + 20)],
        ];
        for (const [label, text] of cases) {
            const r = await paste(text);
            expect({ label, status: r.status, code: r.body.code }).toEqual({ label, status: 400, code: "LICENSE_INVALID" });
            expect(["BAD_SIGNATURE", "MALFORMED"]).toContain(r.body.reason);
        }
        await stillRunsOnOldKey();
    });

    it("BAD_SIGNATURE: an edited payload under the original signature (a firm adds a module)", async () => {
        const good = issueText({ seq: 3, lid: "LIC-2026-0007" }).licenseText;
        const { licenseJws, instanceCertJws } = parseLicenseFile(good)!;
        const [h, p, s] = licenseJws.split(".");
        const payload = JSON.parse(Buffer.from(p, "base64url").toString());
        payload.limits.employees = null;
        payload.modules = ["service-requests", "stock", "products", "contacts", "companies"];
        const forged = `${h}.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.${s}`;
        const r = await paste(`-----BEGIN SMARTCARE LICENSE-----\n${forged}\n-----END SMARTCARE LICENSE-----\n-----BEGIN SMARTCARE INSTANCE CERTIFICATE-----\n${instanceCertJws}\n-----END SMARTCARE INSTANCE CERTIFICATE-----\n`);
        expect({ status: r.status, reason: r.body.reason }).toEqual({ status: 400, reason: "BAD_SIGNATURE" });
        await stillRunsOnOldKey();
    });

    it("UNKNOWN_KEY: genuine Ed25519 signature by a key this build does not trust, and a trusted kid with a foreign key", async () => {
        const r = await paste(signCompactJwsFor({ edition: "single-firm", lid: "LIC-2026-0007", seq: 3, kid: "sc-lic-someone-else", privateKeyPem: foreign }));
        expect({ status: r.status, reason: r.body.reason }).toEqual({ status: 400, reason: "UNKNOWN_KEY" });
        // The trusted kid, signed by the wrong private key = signature failure, not a pass
        const r2 = await paste(signCompactJwsFor({ edition: "single-firm", lid: "LIC-2026-0007", seq: 3, privateKeyPem: foreign }));
        expect({ status: r2.status, reason: r2.body.reason }).toEqual({ status: 400, reason: "BAD_SIGNATURE" });
        await stillRunsOnOldKey();
    });

    it("WRONG_EDITION: a genuine key issued for the SaaS edition", async () => {
        const text = signCompactJwsFor({ edition: "saas", lid: "LIC-2026-0007", seq: 3 });
        const r = await paste(text);
        expect({ status: r.status, reason: r.body.reason }).toEqual({ status: 400, reason: "WRONG_EDITION" });
        await stillRunsOnOldKey();
    });

    it("WRONG_FIRM: a genuine key of another license id", async () => {
        const r = await paste(issueText({ seq: 9, lid: "LIC-2026-0099" }).licenseText);
        expect({ status: r.status, reason: r.body.reason }).toEqual({ status: 400, reason: "WRONG_FIRM" });
        await stillRunsOnOldKey();
    });

    it("OLDER_THAN_INSTALLED: a lower seq of the same license is refused, an equal or higher one is accepted", async () => {
        const older = await paste(issueText({ seq: 1, lid: "LIC-2026-0007" }).licenseText);
        expect({ status: older.status, reason: older.body.reason }).toEqual({ status: 400, reason: "OLDER_THAN_INSTALLED" });
        await stillRunsOnOldKey();
        const higher = await paste(issueText({ seq: 3, lid: "LIC-2026-0007" }).licenseText);
        expect(higher.status).toBe(200);
        expect(higher.body.seq).toBe(3);
        expect((await installDoc()).highestSeq).toBe(3);
    });

    it("WRONG_DOMAIN: a key for another domain than APP_PUBLIC_URL names the licensed domains", async () => {
        const r = await paste(issueText({ seq: 3, lid: "LIC-2026-0007", domains: ["service.other-firm.test"] }).licenseText);
        expect({ status: r.status, reason: r.body.reason, domains: r.body.licensedDomains }).toEqual({ status: 400, reason: "WRONG_DOMAIN", domains: ["service.other-firm.test"] });
        await stillRunsOnOldKey();
    });

    it("a refused paste changes nothing in the database; an accepted one is audited and applies without a restart", async () => {
        const db = await getDb();
        const before = await installDoc();
        await paste("garbage");
        await paste(issueText({ seq: 1, lid: "LIC-2026-0007" }).licenseText);
        const after = await installDoc();
        expect(after.licenseJws).toBe(before.licenseJws);
        expect(after.highestSeq).toBe(before.highestSeq);
        expect(await db.collection("entitlementAudit").countDocuments({ action: "license.install" })).toBe(1); // only the seeding install
        // Add-on: v3 adds stock. No restart.
        const v3 = issueText({ seq: 3, lid: "LIC-2026-0007", modules: ["service-requests", "contacts", "products", "companies", "employees", "stock"] });
        expect((await paste(v3.licenseText)).status).toBe(200);
        const stock = (await import("@/app/api/stock/route")) as unknown as RouteModule;
        expect((await as(stock, w.admin, "GET", "/api/stock")).status).toBe(200);
        expect(await db.collection("entitlementAudit").countDocuments({ action: "license.install" })).toBe(2);
    });

    it("only the owner may paste: a firm admin and an employee are refused", async () => {
        const text = issueText({ seq: 3, lid: "LIC-2026-0007" }).licenseText;
        expect((await as(licenseRoute, w.admin, "POST", "/api/license", { body: { licenseText: text } })).status).toBe(403);
        expect((await as(licenseRoute, w.employee, "POST", "/api/license", { body: { licenseText: text } })).status).toBe(403);
        expect((await as(licenseRoute, null, "POST", "/api/license", { body: { licenseText: text } })).status).toBe(401);
        expect((await installDoc()).highestSeq).toBe(2);
    });

    it("two pastes at the same time leave the higher seq installed", async () => {
        const [a, b] = await Promise.all([paste(issueText({ seq: 3, lid: "LIC-2026-0007" }).licenseText), paste(issueText({ seq: 4, lid: "LIC-2026-0007" }).licenseText)]);
        expect([a.status, b.status].every((s) => s === 200 || s === 400)).toBe(true);
        expect((await installDoc()).highestSeq).toBe(4);
    });
});

describe("a fresh install: the wizard's license step (POST /api/setup/license) gives the same reasons", () => {
    beforeEach(async () => {
        w = await seedInstall({ incomplete: true, noLicense: true });
        const { issueSetupCode } = await import("@/lib/services/setup.service");
        const { code } = await issueSetupCode();
        (globalThis as any).__code = code;
    });
    const step = (text: string) => as(setupLicense, null, "POST", "/api/setup/license", { body: { licenseText: text }, headers: { "x-setup-code": (globalThis as any).__code } });

    it.each([
        ["MALFORMED", () => "not a key"],
        ["UNKNOWN_KEY", () => signCompactJwsFor({ edition: "single-firm", lid: "LIC-2026-0001", seq: 1, kid: "sc-lic-someone-else", privateKeyPem: foreign })],
        ["WRONG_EDITION", () => signCompactJwsFor({ edition: "saas", lid: "LIC-2026-0001", seq: 1 })],
        ["WRONG_DOMAIN", () => issueText({ domains: ["not-this-host.test"] }).licenseText],
    ])("%s", async (reason, text) => {
        const r = await step(text());
        expect({ status: r.status, code: r.body.code, reason: r.body.reason }).toEqual({ status: 400, code: "LICENSE_INVALID", reason });
        expect((await installDoc()).lid).toBeUndefined();
    });

    it("a changed character is BAD_SIGNATURE", async () => {
        const good = issueText().licenseText;
        const r = await step(mutateToken(good, "license", parseLicenseFile(good)!.licenseJws.length - 5));
        expect({ status: r.status, reason: r.body.reason }).toEqual({ status: 400, reason: "BAD_SIGNATURE" });
    });

    it("a good key installs offline (no network call)", async () => {
        const fetchSpy = vi.fn(() => {
            throw new Error("the wizard must not call the network");
        });
        vi.stubGlobal("fetch", fetchSpy);
        const r = await step(issueText().licenseText);
        expect(r.status).toBe(200);
        expect(r.body.lid).toBe("LIC-2026-0001");
        expect(fetchSpy).not.toHaveBeenCalled();
    });
});

describe("a copy that boots with no usable key: License problem (US-015), data untouched", () => {
    beforeEach(async () => {
        w = await seedInstall();
    });
    const db = () => getDb();

    async function corruptStoredKey(mutate: (text: string) => string) {
        const doc = await installDoc();
        const next = mutate(doc.licenseJws);
        await (await db()).collection("installState").updateOne({ _id: "install" as never }, { $set: { licenseJws: next } });
        await restartProcess();
    }

    it("MISSING: no key stored. Business APIs answer 503 LICENSE_INVALID, the owner can still sign in and reach the license page, instance says so", async () => {
        await (await db()).collection("installState").updateOne({ _id: "install" as never }, { $unset: { licenseJws: "", instanceCertJws: "", lid: "", highestSeq: "" } });
        await restartProcess();
        const usersBefore = await (await db()).collection("users").countDocuments();
        const r = await listProducts(w.admin);
        expect({ status: r.status, code: r.body.code, reason: r.body.reason }).toEqual({ status: 503, code: "LICENSE_INVALID", reason: "MISSING" });
        // an employee is not told why (no internals for ordinary users)
        const emp = await listProducts(w.employee);
        expect({ status: emp.status, code: emp.body.code, reason: emp.body.reason }).toEqual({ status: 503, code: "LICENSE_INVALID", reason: undefined });
        const inst = await call(instanceRoute, "GET", "/api/instance", { headers: { host: HOST } });
        expect(inst.body.licenseProblem).toEqual({ code: "MISSING" });
        expect((await call(healthRoute, "GET", "/api/health", { headers: { host: HOST } })).body.license).toBe("problem");
        // The owner reaches the license page with a token minted before the problem (the sign-in itself: see known-bugs, BUG-002)
        expect((await as(licenseRoute, w.owner, "GET", "/api/license")).body.status).toBe("unlicensed");
        expect((await as(licenseRoute, w.admin, "GET", "/api/license")).status).toBe(503);
        const fixed = await as(licenseRoute, w.owner, "POST", "/api/license", { body: { licenseText: issueText({ seq: 5 }).licenseText } });
        expect(fixed.status).toBe(200);
        expect((await listProducts(w.admin)).status).toBe(200);
        // nothing was deleted
        expect(await (await db()).collection("users").countDocuments()).toBe(usersBefore);
    });

    it("MALFORMED, BAD_SIGNATURE: damaged stored text is reported with its reason code at boot", async () => {
        await corruptStoredKey(() => "-----BEGIN SMARTCARE LICENSE-----\nnot-a-token\n-----END SMARTCARE LICENSE-----\n-----BEGIN SMARTCARE INSTANCE CERTIFICATE-----\nx.y.z\n-----END SMARTCARE INSTANCE CERTIFICATE-----");
        expect((await listProducts(w.admin)).body.reason).toBe("MALFORMED");
        w = await seedInstall();
        await corruptStoredKey((t) => {
            const [h, p, s] = t.split(".");
            return `${h}.${p}.${s.slice(0, -2)}${s.endsWith("AA") ? "BB" : "AA"}`;
        });
        const r = await listProducts(w.admin);
        expect({ status: r.status, reason: r.body.reason }).toEqual({ status: 503, reason: "BAD_SIGNATURE" });
    });

    it("UNKNOWN_KEY and WRONG_EDITION stored in the database are refused at boot too", async () => {
        const unknown = signCompactJwsFor({ edition: "single-firm", lid: "LIC-2026-0001", seq: 1, kid: "sc-lic-someone-else", privateKeyPem: foreign });
        await (await db()).collection("installState").updateOne({ _id: "install" as never }, { $set: { licenseJws: unknown } });
        await restartProcess();
        expect((await listProducts(w.admin)).body.reason).toBe("UNKNOWN_KEY");
        const saas = signCompactJwsFor({ edition: "saas", lid: "LIC-2026-0001", seq: 1 });
        await (await db()).collection("installState").updateOne({ _id: "install" as never }, { $set: { licenseJws: saas } });
        await restartProcess();
        expect((await listProducts(w.admin)).body.reason).toBe("WRONG_EDITION");
    });

    it("a damaged NEWEST key does not fall back to an older one (DECISIONS 2026-12-11): the install is unlicensed until the owner re-pastes", async () => {
        await (await import("@/lib/license/install")).installLicense(issueText({ seq: 2, modules: ["service-requests", "contacts", "products", "companies", "employees"] }).licenseText, (await import("@/lib/services/setup.service")).SETUP_ACTOR);
        const doc = await installDoc();
        await (await db()).collection("installState").updateOne({ _id: "install" as never }, { $set: { licenseJws: doc.licenseJws.replace(/.$/, (c: string) => (c === "A" ? "B" : "A")) } });
        await restartProcess();
        expect((await listProducts(w.admin)).status).toBe(503);
        expect(licenseState().kind).toBe("unlicensed");
    });

    it("WRONG_FIRM and OLDER_THAN_INSTALLED at boot: a stored key of another lid, or lower than highestSeq, is not used", async () => {
        const other = issueText({ lid: "LIC-2026-0500", seq: 4 }).licenseText;
        await (await db()).collection("installState").updateOne({ _id: "install" as never }, { $set: { licenseJws: other } });
        await restartProcess();
        expect((await listProducts(w.admin)).body.reason).toBe("WRONG_FIRM");
        w = await seedInstall({ seq: 3 });
        await (await db()).collection("installState").updateOne({ _id: "install" as never }, { $set: { licenseJws: issueText({ seq: 1 }).licenseText } });
        await restartProcess();
        expect((await listProducts(w.admin)).body.reason).toBe("OLDER_THAN_INSTALLED");
    });

    it("SMARTCARE_LICENSE_FILE: a missing file is MISSING, a good file is used, a damaged file is refused (and verification still applies)", async () => {
        const { writeFileSync, mkdtempSync } = await import("node:fs");
        const { tmpdir } = await import("node:os");
        const dir = mkdtempSync(`${tmpdir()}/t205-lic-`);
        process.env.SMARTCARE_LICENSE_FILE = `${dir}/none.txt`;
        await restartProcess();
        expect((await listProducts(w.admin)).body.reason).toBe("MISSING");
        const file = `${dir}/smartcare-license.txt`;
        process.env.SMARTCARE_LICENSE_FILE = file;
        writeFileSync(file, issueText({ seq: 1 }).licenseText);
        await restartProcess();
        expect((await listProducts(w.admin)).status).toBe(200);
        writeFileSync(file, issueText({ seq: 1 }).licenseText.replace(/.\n-----END SMARTCARE LICENSE/, (m) => (m[0] === "A" ? "B" : "A") + m.slice(1)));
        await restartProcess();
        expect((await listProducts(w.admin)).status).toBe(503);
        // the paste route refuses to write while a file manages the license
        expect((await paste(issueText({ seq: 6 }).licenseText)).status).toBe(409);
    });
});

describe("wrong domain: 7-day warning, then lockout; the window survives a restart (P2.10.5)", () => {
    const EVIL = "copy.elsewhere.test";
    beforeEach(async () => {
        w = await seedInstall({ warnDays: 7 });
    });

    async function timeTravel(days: number) {
        const doc = await installDoc();
        const since = new Date(Date.now() - days * DAY);
        await (await getDb()).collection("installState").updateOne({ _id: "install" as never }, { $set: { "problem.since": since } });
        expect(doc.problem?.code ?? (await installDoc()).problem.code).toBe("WRONG_DOMAIN");
    }

    it("a request from an unlicensed host is served during the warning window, and the window start is persisted", async () => {
        const r = await listProducts(w.admin, EVIL);
        expect(r.status).toBe(200);
        await vi.waitFor(async () => expect((await installDoc()).problem).toMatchObject({ code: "WRONG_DOMAIN" }));
        // the licensed host and loopback are always fine
        expect((await listProducts(w.admin, HOST)).status).toBe(200);
        expect((await listProducts(w.admin, "localhost:3000")).status).toBe(200);
        // while the owner sees the problem on the license page
        const view = await as(licenseRoute, w.owner, "GET", "/api/license");
        expect(view.status).toBe(200);
    });

    it("after warnDays the unlicensed host gets 503 LICENSE_INVALID (even after a restart); the licensed host keeps working; the owner reaches /api/license and /api/auth from the wrong host", async () => {
        await listProducts(w.admin, EVIL);
        await vi.waitFor(async () => expect((await installDoc()).problem).toBeTruthy());
        await timeTravel(6);
        await restartProcess();
        expect((await listProducts(w.admin, EVIL)).status).toBe(200); // day 6: still warning
        await timeTravel(8);
        await restartProcess(); // the lockout must not be reset by a restart
        const locked = await listProducts(w.admin, EVIL);
        expect({ status: locked.status, code: locked.body.code, reason: locked.body.reason }).toEqual({ status: 503, code: "LICENSE_INVALID", reason: "WRONG_DOMAIN" });
        expect((await listProducts(w.employee, EVIL)).body.reason).toBeUndefined();
        expect((await listProducts(w.admin, HOST)).status).toBe(200);
        expect((await as(licenseRoute, w.owner, "GET", "/api/license", { headers: { host: EVIL } })).status).toBe(200);
        expect((await call(instanceRoute, "GET", "/api/instance", { headers: { host: EVIL } })).status).toBe(200);
        // restart again: still locked
        await restartProcess();
        expect((await listProducts(w.admin, EVIL)).status).toBe(503);
    });

    it("APP_PUBLIC_URL for another domain at boot: active with problem WRONG_DOMAIN, window persisted, lockout after warnDays survives a restart and blocks business APIs", async () => {
        process.env.APP_PUBLIC_URL = `https://${EVIL}`;
        await restartProcess();
        expect(licenseState()).toMatchObject({ kind: "active", problem: { code: "WRONG_DOMAIN" } });
        expect((await installDoc()).problem).toMatchObject({ code: "WRONG_DOMAIN" });
        const headerHost = { host: EVIL };
        expect((await as(products, w.admin, "GET", "/api/firm-admin/products", { headers: headerHost })).status).toBe(200); // warning window
        await timeTravel(8);
        await restartProcess();
        const locked = await as(products, w.admin, "GET", "/api/firm-admin/products", { headers: headerHost });
        expect(locked.status).toBe(503);
        // the owner can still reach the license page, and a corrected key (new seq, right domain) restores service with no restart
        expect((await as(licenseRoute, w.owner, "GET", "/api/license", { headers: headerHost })).status).toBe(200);
        const fixed = await as(licenseRoute, w.owner, "POST", "/api/license", { body: { licenseText: issueText({ seq: 2, domains: [EVIL] }).licenseText }, headers: headerHost });
        expect(fixed.status).toBe(200);
        expect((await as(products, w.admin, "GET", "/api/firm-admin/products", { headers: headerHost })).status).toBe(200);
    });

    it("lockout cannot be dodged with the owner's master password (a master-override session is not exempt from a license lockout)", async () => {
        process.env.APP_PUBLIC_URL = `https://${EVIL}`;
        await restartProcess();
        await timeTravel(8);
        await restartProcess();
        // Sign in as the firm admin using the OWNER's password (master override). The login itself may be refused; if it
        // succeeds, the resulting session must still be locked out.
        const r = await call(login, "POST", "/api/auth/login", { body: { identifier: w.admin.email, password: "Owner-pass-12345" }, headers: { host: EVIL } });
        if (r.status === 200) {
            const { signToken } = await import("./world");
            const decoded = JSON.parse(Buffer.from(r.body.token.split(".")[1], "base64url").toString());
            expect(decoded.masterOverride).toBe(true);
            const session = await as(products, { ...w.admin, token: r.body.token }, "GET", "/api/firm-admin/products", { headers: { host: EVIL } });
            void signToken;
            expect(session.status).toBe(503);
        } else {
            expect([401, 403, 503]).toContain(r.status);
        }
    });
});

describe("revoked key (only when the license asks for revocation checks and the Founder's server answered)", () => {
    beforeEach(async () => {
        w = await seedInstall({ revocationCheck: true, warnDays: 7 });
    });

    it("a signed 'revoked' answer starts the warning window, then locks; the answer is stored and survives a restart", async () => {
        const db = await getDb();
        await db.collection("installState").updateOne({ _id: "install" as never }, { $set: { revocation: { lid: "LIC-2026-0001", seq: 1, status: "revoked", checkedAt: new Date() } } });
        await restartProcess();
        expect(licenseState()).toMatchObject({ kind: "active", problem: { code: "REVOKED" } });
        expect((await listProducts(w.admin)).status).toBe(200); // warning window
        await db.collection("installState").updateOne({ _id: "install" as never }, { $set: { "problem.since": new Date(Date.now() - 8 * DAY) } });
        await restartProcess();
        const locked = await listProducts(w.admin);
        expect(locked.status).toBe(403); // ACCESS_BLOCKED from the resolver
        expect(locked.body.code).toBe("ACCESS_BLOCKED");
        expect((await as(licenseRoute, w.owner, "GET", "/api/license")).status).toBe(200);
    });

    it("the revocation answer is verified: unsigned, wrong lid, stale and unreachable answers change nothing", async () => {
        const state = licenseState();
        if (state.kind !== "active") throw new Error("expected an active license");
        const key = { privateKeyPem: TEST_PRIVATE_KEY_PEM, kid: TEST_KID };
        const now = new Date();
        const answer = (over: Record<string, unknown>) => signRevocationStatus({ lid: "LIC-2026-0001", seq: 1, status: "revoked", checkedAt: now.toISOString(), ...over } as never, key);
        const respond = (body: string, status = 200) => (async () => new Response(body, { status })) as unknown as typeof fetch;
        const good = await checkRevocation(state.license, now, respond(answer({})));
        expect(good).toMatchObject({ status: "revoked" });
        expect(await checkRevocation(state.license, now, respond(answer({ lid: "LIC-2026-0002" })))).toBeNull();
        expect(await checkRevocation(state.license, now, respond(answer({ checkedAt: new Date(now.getTime() - 3 * DAY).toISOString() })))).toBeNull();
        expect(await checkRevocation(state.license, now, respond(answer({}).slice(0, -3) + "AAA"))).toBeNull();
        expect(await checkRevocation(state.license, now, respond("revoked"))).toBeNull();
        expect(await checkRevocation(state.license, now, respond(answer({}), 500))).toBeNull();
        expect(await checkRevocation(state.license, now, (async () => { throw new Error("offline"); }) as unknown as typeof fetch)).toBeNull();
        // a license WITHOUT revocationCheck ignores a stored 'revoked'
        w = await seedInstall({ revocationCheck: false });
        await (await getDb()).collection("installState").updateOne({ _id: "install" as never }, { $set: { revocation: { lid: "LIC-2026-0001", seq: 1, status: "revoked", checkedAt: new Date() } } });
        await restartProcess();
        expect(licenseState()).toMatchObject({ kind: "active", problem: null });
    });
});

describe("clock rolled back, unknown module names, updates-until passed: none of these lock the install", () => {
    it("clock far behind lastSeenAt is logged as tamper.detected (clock) and flagged on the license page, with no lockout", async () => {
        w = await seedInstall();
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        await (await getDb()).collection("installState").updateOne({ _id: "install" as never }, { $set: { lastSeenAt: new Date(Date.now() + 3 * DAY) } });
        await restartProcess();
        expect(warn.mock.calls.some((c) => String(c[0]).includes("tamper.detected (clock)"))).toBe(true);
        expect((await listProducts(w.admin)).status).toBe(200);
        expect((await as(licenseRoute, w.owner, "GET", "/api/license")).body.clock).toMatchObject({ suspect: true });
        // and lastSeenAt does not move backwards
        expect((await installDoc()).lastSeenAt.getTime()).toBeGreaterThan(Date.now() + 2 * DAY);
    });

    it("module names this build does not know are ignored safely (US-015)", async () => {
        const text = signCompactJwsFor({ edition: "single-firm", lid: "LIC-2026-0001", seq: 1, modules: ["service-requests", "contacts", "products", "companies", "teleportation", "__proto__", "constructor"] });
        const result = verifyLicenseText(text);
        expect(result.ok).toBe(true);
        if (result.ok) {
            expect(result.license.ignoredModules.sort()).toEqual(["__proto__", "constructor", "teleportation"]);
            expect(result.license.modules).toEqual(["service-requests", "contacts", "products", "companies"]);
        }
        w = await seedInstall();
        expect((await paste(text)).status).toBe(200);
        const view = await as(licenseRoute, w.owner, "GET", "/api/license");
        expect(view.body.modules.stock).toBe(false);
        expect(Object.keys(view.body.modules)).not.toContain("teleportation");
    });

    it("updatesUntil in the past: everything keeps working, the license page says updates are over (US-018)", async () => {
        w = await seedInstall({ updatesUntil: "2020-01-01", issuedAt: "2019-01-01" });
        expect((await listProducts(w.admin)).status).toBe(200);
        const view = await as(licenseRoute, w.owner, "GET", "/api/license");
        expect(view.body).toMatchObject({ updatesActive: false, updatesUntil: "2020-01-01", problem: null });
        expect((await call(healthRoute, "GET", "/api/health", { headers: { host: HOST } })).body.license).toBe("ok");
    });
});

describe("changing ANY single character of a key makes it fail (US-012)", () => {
    it("every character of both tokens, changed one at a time, fails verification", () => {
        issueText(); // registers the test public key
        const good = issueText().licenseText;
        expect(verifyLicenseText(good).ok).toBe(true);
        const tokens = parseLicenseFile(good)!;
        const survivors: string[] = [];
        let checked = 0;
        for (const [which, token] of [["license", tokens.licenseJws], ["certificate", tokens.instanceCertJws]] as const) {
            for (let i = 0; i < token.length; i++) {
                checked++;
                if (verifyLicenseText(mutateToken(good, which, i)).ok) survivors.push(`${which}[${i}]`);
            }
        }
        expect(checked).toBeGreaterThan(900);
        expect(survivors).toEqual([]);
    });

    it("only whitespace is free: re-wrapped lines, CRLF and a covering e-mail still verify", () => {
        issueText();
        const good = issueText().licenseText;
        expect(verifyLicenseText(`Dear customer,\r\n${good.replace(/\n/g, "\r\n")}\r\nRegards`).ok).toBe(true);
    });
});
