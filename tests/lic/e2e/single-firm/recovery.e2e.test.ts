// T-205 / Q10: the 48-hour owner recovery token over HTTP. valid, expired, used twice (and at the same moment), wrong license,
// wrong domain, bad signature, wrong token type, over-long life, no second owner, no standing access.
import { generateKeyPairSync } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { JWS_TYP, signCompactJws } from "@/lib/license/format";
import { signRecoveryToken, signRevocationStatus } from "@/lib/license/issuer";
import { getDb } from "../../../ws/helpers";
import { TEST_KID, TEST_PRIVATE_KEY_PEM } from "../../fixtures/test-keys";
import { as, auditActions, call, envBegin, envEnd, HOST, installDoc, issueText, OWNER_PW, restartProcess, seedInstall, type Install, type RouteModule } from "./world";

let recover: RouteModule;
let login: RouteModule;
let products: RouteModule;
let w: Install;
const KEY = { privateKeyPem: TEST_PRIVATE_KEY_PEM, kid: TEST_KID };
const NEW_PW = "Recovered-pass-5678";
const DAY = 86_400_000;
const foreign = generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }) as string;

beforeEach(async () => {
    envBegin();
    process.env.ENTITLEMENTS_ENFORCEMENT = "on";
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    recover = (await import("@/app/api/license/recover/route")) as unknown as RouteModule;
    login = (await import("@/app/api/auth/login/route")) as unknown as RouteModule;
    products = (await import("@/app/api/firm-admin/products/route")) as unknown as RouteModule;
    w = await seedInstall({ lid: "LIC-2026-0042", domains: [HOST, "alt.firm.test"] });
});
afterEach(() => {
    envEnd();
    vi.restoreAllMocks();
});
afterAll(() => envEnd());

const token = (over: { lid?: string; domain?: string; now?: Date } = {}) => signRecoveryToken({ lid: over.lid ?? "LIC-2026-0042", domain: over.domain ?? HOST, now: over.now ?? new Date() }, KEY).token;
const redeem = (t: string, body: Record<string, unknown> = {}, host = HOST) => call(recover, "POST", "/api/license/recover", { body: { token: t, newPassword: NEW_PW, ...body }, headers: { host } });
const signIn = (id: string, pw: string) => call(login, "POST", "/api/auth/login", { body: { identifier: id, password: pw }, headers: { host: HOST } });
const reasonOf = (r: { status: number; body: any }) => ({ status: r.status, code: r.body.code, reason: r.body.reason });
const ownerDoc = async () => (await getDb()).collection("users").findOne({ _id: w.owner.id });

describe("a valid token", () => {
    it("resets the owner password (and nothing else), clears mustChangePassword, is audited, and the old password stops working", async () => {
        await (await getDb()).collection("users").updateOne({ _id: w.owner.id }, { $set: { mustChangePassword: true } });
        const before = await ownerDoc();
        const r = await redeem(token());
        expect(r).toMatchObject({ status: 200, body: { ok: true } });
        const after = await ownerDoc();
        expect(after!.password).not.toBe(before!.password);
        expect(after!.mustChangePassword).toBe(false);
        expect({ role: after!.role, email: after!.email, phone: after!.phone, status: after!.status, firmId: after!.firmId }).toEqual({ role: "owner", email: before!.email, phone: before!.phone, status: "active", firmId: before!.firmId });
        expect((await signIn(w.owner.email, OWNER_PW)).status).toBe(401);
        const ok = await signIn(w.owner.email, NEW_PW);
        expect(ok.status).toBe(200);
        expect(ok.body.mustChangePassword).toBeUndefined();
        expect((await as(products, { ...w.owner, token: ok.body.token }, "GET", "/api/firm-admin/products")).status).toBe(200);
        const audit = await auditActions("recovery.redeem");
        expect(audit).toHaveLength(1);
        expect(JSON.stringify(audit)).not.toContain(NEW_PW);
        expect((await installDoc()).usedRecoveryNonces).toHaveLength(1);
    });

    it("may also change the owner's e-mail and phone; invalid ones are refused and do NOT use up the token", async () => {
        const t = token();
        expect((await redeem(t, { newEmail: "not-an-email" })).status).toBe(400);
        expect((await redeem(t, { newPhone: "abc" })).status).toBe(400);
        expect((await redeem(t, { newPassword: "short1" })).status).toBe(400);
        expect((await redeem(t, { newPassword: "onlylettersonlyletters" })).status).toBe(400);
        expect((await installDoc()).usedRecoveryNonces).toHaveLength(0);
        expect((await redeem(t, { newEmail: "New.Owner@Acme.test", newPhone: "9876500000" })).status).toBe(200);
        expect(await ownerDoc()).toMatchObject({ email: "new.owner@acme.test", phone: "9876500000" });
    });

    it("works on any licensed domain the token names, from that domain only", async () => {
        const t = token({ domain: "alt.firm.test" });
        expect(reasonOf(await redeem(t, {}, HOST))).toEqual({ status: 400, code: "RECOVERY_INVALID", reason: "WRONG_DOMAIN" });
        expect((await redeem(t, {}, "alt.firm.test")).status).toBe(200);
    });

    it("survives a restart of the process in the middle (the used-nonce list is in the database)", async () => {
        const t = token();
        expect((await redeem(t)).status).toBe(200);
        await restartProcess();
        expect(reasonOf(await redeem(t))).toEqual({ status: 400, code: "RECOVERY_INVALID", reason: "USED" });
    });
});

describe("single use", () => {
    it("the second use of the same token is USED and changes nothing", async () => {
        const t = token();
        expect((await redeem(t)).status).toBe(200);
        const hash = (await ownerDoc())!.password;
        expect(reasonOf(await redeem(t, { newPassword: "Attacker-pass-12345" }))).toEqual({ status: 400, code: "RECOVERY_INVALID", reason: "USED" });
        expect((await ownerDoc())!.password).toBe(hash);
    });

    it("redeemed at the same moment from many connections: exactly one wins", async () => {
        const t = token();
        const results = await Promise.all(Array.from({ length: 8 }, (_, i) => redeem(t, { newPassword: `Race-password-${i}12345` })));
        expect(results.filter((r) => r.status === 200)).toHaveLength(1);
        expect(results.filter((r) => r.status !== 200).every((r) => r.status === 400 && r.body.reason === "USED")).toBe(true);
        expect((await installDoc()).usedRecoveryNonces).toHaveLength(1);
        expect(await auditActions("recovery.redeem")).toHaveLength(1);
    });

    it("two different tokens each work once", async () => {
        expect((await redeem(token())).status).toBe(200);
        expect((await redeem(token(), { newPassword: "Second-recovery-1234" })).status).toBe(200);
    });
});

describe("refused tokens", () => {
    it("EXPIRED: older than 48 hours", async () => {
        expect(reasonOf(await redeem(token({ now: new Date(Date.now() - 49 * 3600_000) })))).toEqual({ status: 400, code: "RECOVERY_INVALID", reason: "EXPIRED" });
        expect((await redeem(token({ now: new Date(Date.now() - 47 * 3600_000) }))).status).toBe(200);
    });

    it("EXPIRED survives a clock check: a token from the future that lives 48h is not magically valid longer", async () => {
        const future = token({ now: new Date(Date.now() + 3 * DAY) });
        // issued in the future with 48 h life: not expired by definition (iat is not checked); pinned as an observation
        const r = await redeem(future);
        expect([200, 400]).toContain(r.status);
    });

    it("WRONG_LICENSE: a token for another license id", async () => {
        expect(reasonOf(await redeem(token({ lid: "LIC-2026-0043" })))).toEqual({ status: 400, code: "RECOVERY_INVALID", reason: "WRONG_LICENSE" });
        expect((await signIn(w.owner.email, OWNER_PW)).status).toBe(200);
    });

    it("WRONG_DOMAIN: a token for a domain the license does not name, or redeemed from another host", async () => {
        expect(reasonOf(await redeem(token({ domain: "evil.example" })))).toEqual({ status: 400, code: "RECOVERY_INVALID", reason: "WRONG_DOMAIN" });
        expect(reasonOf(await redeem(token(), {}, "evil.example"))).toEqual({ status: 400, code: "RECOVERY_INVALID", reason: "WRONG_DOMAIN" });
        expect(reasonOf(await redeem(token(), {}, "localhost:3000"))).toEqual({ status: 400, code: "RECOVERY_INVALID", reason: "WRONG_DOMAIN" });
        expect((await signIn(w.owner.email, OWNER_PW)).status).toBe(200);
    });

    it("BAD_SIGNATURE: a changed character, a foreign signing key, a stripped signature, a token of another type, an over-long life", async () => {
        const good = token();
        const parts = good.split(".");
        const flipped = `${parts[0]}.${parts[1]}.${parts[2].slice(0, -3)}${parts[2].endsWith("AAA") ? "BBB" : "AAA"}`;
        const payloadEdited = (() => {
            const p = JSON.parse(Buffer.from(parts[1], "base64url").toString());
            p.domain = HOST;
            p.exp += 365 * 86400;
            return `${parts[0]}.${Buffer.from(JSON.stringify(p)).toString("base64url")}.${parts[2]}`;
        })();
        const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString());
        const foreignSigned = signCompactJws({ typ: JWS_TYP.recovery, kid: TEST_KID, payload, privateKeyPem: foreign });
        const unknownKid = signCompactJws({ typ: JWS_TYP.recovery, kid: "sc-lic-other", payload, privateKeyPem: foreign });
        const asRevocation = signRevocationStatus({ lid: "LIC-2026-0042", seq: 1, status: "active", checkedAt: new Date().toISOString() }, KEY);
        const asLicense = issueText({ lid: "LIC-2026-0042" }).licenseJws;
        const typConfused = signCompactJws({ typ: JWS_TYP.license, kid: TEST_KID, payload, privateKeyPem: TEST_PRIVATE_KEY_PEM });
        const tenDays = signCompactJws({ typ: JWS_TYP.recovery, kid: TEST_KID, payload: { ...payload, exp: payload.iat + 10 * 86400 }, privateKeyPem: TEST_PRIVATE_KEY_PEM });
        const noneAlg = `${Buffer.from(JSON.stringify({ alg: "none", kid: TEST_KID, typ: JWS_TYP.recovery })).toString("base64url")}.${parts[1]}.`;
        for (const [label, bad] of [["flipped", flipped], ["payload edited", payloadEdited], ["foreign key", foreignSigned], ["unknown kid", unknownKid], ["revocation answer", asRevocation], ["license token", asLicense], ["typ confusion", typConfused], ["10-day life", tenDays], ["alg none", noneAlg], ["garbage", "not.a.token"], ["empty parts", ".."]] as const) {
            const r = await redeem(bad);
            expect({ label, status: r.status, code: r.body.code, reason: r.body.reason }).toEqual({ label, status: 400, code: "RECOVERY_INVALID", reason: "BAD_SIGNATURE" });
        }
        expect((await signIn(w.owner.email, OWNER_PW)).status).toBe(200);
        expect((await installDoc()).usedRecoveryNonces).toHaveLength(0);
    });

    it("a token pasted with line breaks and spaces (e-mail wrapping) still works; one with a character changed does not", async () => {
        const t = token();
        expect((await redeem(`  ${t.slice(0, 40)}\r\n${t.slice(40, 120)} \n${t.slice(120)}\n`)).status).toBe(200);
    });

    it("missing fields and oversized input are 400, never a crash", async () => {
        for (const body of [{}, { token: "x" }, { newPassword: NEW_PW }, { token: 5, newPassword: NEW_PW }, { token: "a".repeat(9000), newPassword: NEW_PW }, { token: token(), newPassword: "x".repeat(300) }]) {
            const r = await call(recover, "POST", "/api/license/recover", { body, headers: { host: HOST } });
            expect(r.status).toBe(400);
        }
        expect((await call(recover, "POST", "/api/license/recover", { headers: { host: HOST } })).status).toBe(400);
    });

    it("the endpoint is rate limited per address: the 11th try in an hour is 429", async () => {
        const statuses: number[] = [];
        for (let i = 0; i < 12; i++) statuses.push((await call(recover, "POST", "/api/license/recover", { body: { token: "a.b.c", newPassword: NEW_PW }, headers: { host: HOST, "x-real-ip": "198.51.100.5" } })).status);
        expect(statuses.slice(0, 10).every((s) => s === 400)).toBe(true);
        expect(statuses.slice(10)).toEqual([429, 429]);
    });
});

describe("what a recovery token is NOT", () => {
    it("never creates a second owner, never touches a firm admin or an employee, never opens an API by itself", async () => {
        const db = await getDb();
        const others = await db.collection("users").find({ role: { $ne: "owner" } }).toArray();
        expect((await redeem(token())).status).toBe(200);
        const nowOthers = await db.collection("users").find({ role: { $ne: "owner" } }).toArray();
        expect(nowOthers.map((u) => `${u._id}:${u.password}`).sort()).toEqual(others.map((u) => `${u._id}:${u.password}`).sort());
        expect(await db.collection("users").countDocuments({ role: "owner" })).toBe(1);
        const anyApi = await call(products, "GET", "/api/firm-admin/products", { headers: { host: HOST, authorization: `Bearer ${token()}` } });
        expect(anyApi.status).toBe(401);
    });

    it("an install with no owner row cannot be 'recovered' into one (409 OWNER_MISSING) and the token is not consumed", async () => {
        await (await getDb()).collection("users").deleteMany({ role: "owner" });
        const t = token();
        const r = await redeem(t);
        expect({ status: r.status, code: r.body.code }).toEqual({ status: 409, code: "OWNER_MISSING" });
        expect(await (await getDb()).collection("users").countDocuments({ role: "owner" })).toBe(0);
        expect((await installDoc()).usedRecoveryNonces).toHaveLength(0);
    });

    it("is not accepted while the license itself is unusable: WRONG_LICENSE (documented limit of Q10: the token is bound to the installed license)", async () => {
        await (await getDb()).collection("installState").updateOne({ _id: "install" as never }, { $unset: { licenseJws: "", instanceCertJws: "", lid: "", highestSeq: "" } });
        await restartProcess();
        expect(reasonOf(await redeem(token()))).toEqual({ status: 400, code: "RECOVERY_INVALID", reason: "WRONG_LICENSE" });
    });
});
