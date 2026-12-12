// T-172: license issuer, register, recovery token and revocation status (docs/ARCHITECTURE.md P2.10.6-P2.10.8, API.md L3).
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import bcrypt from "bcrypt";
import { ObjectId } from "mongodb";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isEntitlementError } from "@/lib/entitlements/errors";
import { signLicenseFromInput } from "@/lib/license/issuer";
import { verifyRecoveryToken, verifyRevocationToken } from "@/lib/license/tokens";
import { clearTestPublicKeys, registerTestPublicKey } from "@/lib/license/trusted-keys";
import { parseLicenseFile } from "@/lib/license/format";
import { verifyLicenseText } from "@/lib/license/verify";
import type { AuditContext } from "@/lib/services/entitlementAudit.service";
import {
    downloadLicense,
    getLicense,
    issueLicense,
    issueRecoveryToken,
    licenseStatusToken,
    listLicenses,
    reissueLicense,
    revokeLicense,
} from "@/lib/services/licenseIssuer.service";
import { PlanError } from "@/lib/services/planHttp";
import { GET as statusRoute } from "@/app/api/licenses/status/route";
import { POST as issueRoute } from "@/app/api/master-admin/licenses/route";
import { getDb, resetAll } from "../../ws/helpers";
import { OTHER_PRIVATE_KEY_PEM, TEST_KID, TEST_PRIVATE_KEY_PEM, TEST_PUBLIC_KEY_PEM } from "../fixtures/test-keys";

const ADMIN_ID = new ObjectId().toString();
const ctx: AuditContext = { actor: { id: ADMIN_ID, name: "Raj", role: "masterAdmin" }, requestIp: "10.0.0.1", source: "web" };
const ADMIN_PW = "Master-pass-12345";
const MODULES = ["service-requests", "contacts", "products", "companies", "stock", "on-site", "engineers", "whatsapp-notifications", "mobile-app", "employees"];
const future = () => `${new Date().getUTCFullYear() + 1}-12-10`;

function body(overrides: Record<string, unknown> = {}) {
    return {
        firm: { legalName: "Acme Electronics Pvt Ltd", contactName: "Sunil Verma", email: "it@acme.example", phone: "+919800000000", address: "12 MG Road, Pune" },
        domains: ["service.acme.example"],
        hosting: "self",
        modules: MODULES,
        limits: { employees: 25, engineers: 15, monthlyServiceRequests: null, products: null, storageGb: 50, branches: 0 },
        updatesUntil: future(),
        whiteLabel: false,
        revocationCheck: true,
        warnDays: 7,
        directory: { enabled: true, code: "ACME7Q" },
        notes: "Deal #12",
        password: ADMIN_PW,
        provider: { name: "SmartCare Support", email: "support@smarttcare.com", phone: "+91 90000 00000" },
        ...overrides,
    };
}

async function rejection(promise: Promise<unknown>): Promise<unknown> {
    try {
        await promise;
    } catch (err) {
        return err;
    }
    throw new Error("expected a rejection");
}

const auditOf = async (action: string) => (await getDb()).collection("entitlementAudit").find({ action }).toArray();

beforeEach(async () => {
    await resetAll();
    await (await getDb()).collection("users").insertOne({ _id: new ObjectId(ADMIN_ID), role: "masterAdmin", name: "Raj", email: "raj@smarttcare.test", phone: "9000000000", status: "active", password: await bcrypt.hash(ADMIN_PW, 4) });
    registerTestPublicKey(TEST_KID, TEST_PUBLIC_KEY_PEM);
    process.env.LICENSE_SIGNING_KEY = TEST_PRIVATE_KEY_PEM;
    delete process.env.LICENSE_SIGNING_KEY_FILE;
    delete process.env.LICENSE_SIGNING_KID;
    delete process.env.SMARTCARE_EDITION;
});

afterEach(() => {
    clearTestPublicKeys();
    delete process.env.LICENSE_SIGNING_KEY;
    delete process.env.LICENSE_SIGNING_KEY_FILE;
});

/** Changes one character in the middle of the signature segment, so the token always differs. */
function flipMiddle(token: string): string {
    const at = token.lastIndexOf(".") + 1 + Math.floor((token.length - token.lastIndexOf(".") - 1) / 2);
    return token.slice(0, at) + (token[at] === "A" ? "B" : "A") + token.slice(at + 1);
}

describe("issue", () => {
    it("signs a two-block license that installs verify, stores it in the register and audits it", async () => {
        const result = await issueLicense(body(), ctx);
        if ("preview" in result) throw new Error("not a preview");
        expect(result.lid).toMatch(/^LIC-\d{4}-0001$/);
        expect(result.seq).toBe(1);
        const verified = verifyLicenseText(result.licenseText, { appPublicUrl: "https://service.acme.example" });
        expect(verified.ok).toBe(true);
        if (verified.ok) {
            expect(verified.license.modules).toEqual(expect.arrayContaining(MODULES));
            expect(verified.license.payload.directoryCode).toBe("ACME7Q");
            expect(verified.license.limits.branches).toBe(0);
        }
        expect(result.summary).toMatchObject({ lid: result.lid, firmLegalName: "Acme Electronics Pvt Ltd", directoryCode: "ACME7Q" });

        const doc = await (await getDb()).collection("licenses").findOne({ _id: result.lid as never });
        expect(doc).toMatchObject({ status: "active", currentSeq: 1, directoryCode: "ACME7Q" });
        expect(JSON.stringify(doc)).not.toContain("PRIVATE KEY");

        const audit = await auditOf("license.issue");
        expect(audit).toHaveLength(1);
        expect(audit[0]).toMatchObject({ licenseId: result.lid, note: "Deal #12", actor: { name: "Raj" } });
        expect(JSON.stringify(audit[0])).not.toContain(parseLicenseFile(result.licenseText)!.licenseJws);
    });

    it("numbers licenses in sequence and generates a directory code when none is given", async () => {
        const a = (await issueLicense(body({ directory: undefined }), ctx)) as { lid: string };
        const b = (await issueLicense(body({ directory: { enabled: true } }), ctx)) as { lid: string; summary: { directoryCode: string } };
        expect(a.lid).toMatch(/-0001$/);
        expect(b.lid).toMatch(/-0002$/);
        expect(b.summary.directoryCode).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/);
        expect(((await getLicense(a.lid)) as { directoryCode: string | null }).directoryCode).toBeNull();
    });

    it("refuses a directory code that is taken (409)", async () => {
        await issueLicense(body(), ctx);
        const err = (await rejection(issueLicense(body({ domains: ["other.example"] }), ctx))) as PlanError;
        expect(err).toBeInstanceOf(PlanError);
        expect(err.status).toBe(409);
        expect(await (await getDb()).collection("licenses").countDocuments()).toBe(1);
        expect(await auditOf("license.issue")).toHaveLength(1);
    });

    it("validates domains, dates, modules and limits (400) and dependencies (422)", async () => {
        const bad = async (overrides: Record<string, unknown>) => (await rejection(issueLicense(body(overrides), ctx))) as { name: string; issues?: { path: unknown[] }[] };
        expect((await bad({ domains: ["https://a.example"] })).name).toBe("ZodError");
        expect((await bad({ domains: ["a b"] })).name).toBe("ZodError");
        expect((await bad({ domains: [] })).name).toBe("ZodError");
        expect((await bad({ updatesUntil: "2020-01-01" })).issues![0].path).toEqual(["updatesUntil"]);
        expect((await bad({ modules: ["time-travel"] })).name).toBe("ZodError");
        expect((await bad({ limits: { employees: 1 } })).name).toBe("ZodError");
        expect((await bad({ extra: true })).name).toBe("ZodError");
        const dep = await rejection(issueLicense(body({ modules: ["service-requests"] }), ctx));
        expect(isEntitlementError(dep) && dep.status).toBe(422);
        expect(isEntitlementError(dep) && dep.code).toBe("MODULE_DEPENDENCY");
        expect(await (await getDb()).collection("licenses").countDocuments()).toBe(0);
    });

    it("normalises domains to lower case", async () => {
        const result = (await issueLicense(body({ domains: [" Service.ACME.example "] }), ctx)) as { licenseText: string };
        const v = verifyLicenseText(result.licenseText);
        expect(v.ok && v.license.payload.domains).toEqual(["service.acme.example"]);
    });

    it("preview returns the summary only: nothing signed, stored or audited, and no key is needed", async () => {
        delete process.env.LICENSE_SIGNING_KEY;
        const result = await issueLicense(body(), ctx, { preview: true });
        expect(result).toMatchObject({ preview: true, summary: { lid: null, firmLegalName: "Acme Electronics Pvt Ltd" } });
        expect(await (await getDb()).collection("licenses").countDocuments()).toBe(0);
        expect(await auditOf("license.issue")).toHaveLength(0);
    });
});

describe("signing key", () => {
    it("503 SIGNING_KEY_MISSING without env or file, and nothing is written", async () => {
        delete process.env.LICENSE_SIGNING_KEY;
        const err = (await rejection(issueLicense(body(), ctx))) as PlanError;
        expect(err.status).toBe(503);
        expect(err.extra.code).toBe("SIGNING_KEY_MISSING");
        expect(await (await getDb()).collection("licenses").countDocuments()).toBe(0);
        expect(((await rejection(issueRecoveryToken("LIC-2026-0001", { password: ADMIN_PW, verifiedHow: "call" }, ctx))) as PlanError).status).toBeOneOf([503, 404]);
    });

    it("reads the key from LICENSE_SIGNING_KEY_FILE", async () => {
        delete process.env.LICENSE_SIGNING_KEY;
        const file = join(mkdtempSync(join(tmpdir(), "lic172-")), "key.pem");
        writeFileSync(file, TEST_PRIVATE_KEY_PEM, { mode: 0o600 });
        process.env.LICENSE_SIGNING_KEY_FILE = file;
        const result = (await issueLicense(body(), ctx)) as { licenseText: string };
        expect(verifyLicenseText(result.licenseText).ok).toBe(true);
        process.env.LICENSE_SIGNING_KEY_FILE = join(tmpdir(), "does-not-exist.pem");
        delete process.env.LICENSE_SIGNING_KEY;
        expect(((await rejection(issueLicense(body({ directory: undefined }), ctx))) as PlanError).extra.code).toBe("SIGNING_KEY_MISSING");
    });

    it("refuses a key that does not match the trusted public key (issued licenses would never verify)", async () => {
        process.env.LICENSE_SIGNING_KEY = OTHER_PRIVATE_KEY_PEM;
        expect(((await rejection(issueLicense(body(), ctx))) as PlanError).extra.code).toBe("SIGNING_KEY_MISSING");
        process.env.LICENSE_SIGNING_KEY = "not a key";
        expect(((await rejection(issueLicense(body(), ctx))) as PlanError).extra.code).toBe("SIGNING_KEY_MISSING");
    });

    it("accepts the key with escaped newlines (single-line env values)", async () => {
        process.env.LICENSE_SIGNING_KEY = TEST_PRIVATE_KEY_PEM.trim().replace(/\n/g, "\\n");
        expect(verifyLicenseText(((await issueLicense(body(), ctx)) as { licenseText: string }).licenseText).ok).toBe(true);
    });
});

describe("reissue", () => {
    it("creates seq+1 over any subset, supersedes the old version and audits", async () => {
        const first = (await issueLicense(body(), ctx)) as { lid: string; licenseText: string };
        const second = (await reissueLicense(first.lid, { password: ADMIN_PW, modules: [...MODULES, "reports"], limits: { employees: 40 }, firm: { contactName: "New Contact" } }, ctx)) as {
            seq: number;
            licenseText: string;
        };
        expect(second.seq).toBe(2);
        const v2 = verifyLicenseText(second.licenseText, { installedLid: first.lid, installedHighestSeq: 1 });
        expect(v2.ok).toBe(true);
        if (v2.ok) {
            expect(v2.license.payload).toMatchObject({ seq: 2, supersedes: 1, domains: ["service.acme.example"], directoryCode: "ACME7Q" });
            expect(v2.license.payload.firm).toMatchObject({ legalName: "Acme Electronics Pvt Ltd", contactName: "New Contact" });
            expect(v2.license.limits).toMatchObject({ employees: 40, engineers: 15, storageGb: 50 });
            expect(v2.license.modules).toContain("reports");
        }
        // the first key is now older than what the install holds
        expect(verifyLicenseText(first.licenseText, { installedHighestSeq: 2 })).toMatchObject({ ok: false, reason: "OLDER_THAN_INSTALLED" });

        const detail = (await getLicense(first.lid)) as { versions: { seq: number; state: string }[] };
        expect(detail.versions.map((v) => [v.seq, v.state])).toEqual([[1, "superseded"], [2, "current"]]);
        expect(await auditOf("license.reissue")).toHaveLength(1);
        expect(((await listLicenses()) as { items: { currentSeq: number }[] }).items[0].currentSeq).toBe(2);
    });

    it("needs reduce:true to take modules or limits away (US-016)", async () => {
        const { lid } = (await issueLicense(body(), ctx)) as { lid: string };
        const dropModule = (await rejection(reissueLicense(lid, { password: ADMIN_PW, modules: MODULES.filter((m) => m !== "stock") }, ctx))) as PlanError;
        expect(dropModule.status).toBe(409);
        expect(dropModule.extra.code).toBe("REDUCTION_NOT_CONFIRMED");
        expect(dropModule.extra.reduced).toEqual([{ kind: "module", key: "stock" }]);

        const lower = (await rejection(reissueLicense(lid, { password: ADMIN_PW, limits: { employees: 10, monthlyServiceRequests: 100 } }, ctx))) as PlanError;
        expect(lower.extra.reduced).toEqual([
            { kind: "limit", key: "employees", from: 25, to: 10 },
            { kind: "limit", key: "monthlyServiceRequests", from: null, to: 100 },
        ]);
        expect(((await getLicense(lid)) as { versions: unknown[] }).versions).toHaveLength(1);

        const ok = (await reissueLicense(lid, { password: ADMIN_PW, modules: MODULES.filter((m) => m !== "stock"), reduce: true }, ctx)) as { seq: number; reduced: unknown[] };
        expect(ok.seq).toBe(2);
        expect(ok.reduced).toHaveLength(1);
        expect((await auditOf("license.reissue"))[0].internalNote).toContain("reduction confirmed");
    });

    it("raising limits or adding modules needs no confirmation; dependencies still apply", async () => {
        const { lid } = (await issueLicense(body(), ctx)) as { lid: string };
        expect(((await reissueLicense(lid, { password: ADMIN_PW, limits: { employees: null } }, ctx)) as { seq: number }).seq).toBe(2);
        const dep = await rejection(reissueLicense(lid, { password: ADMIN_PW, modules: ["customer-portal"] }, ctx));
        expect(isEntitlementError(dep) && dep.status).toBe(422);
    });

    it("404 for an unknown lid; refuses a revoked license", async () => {
        expect(((await rejection(reissueLicense("LIC-2026-9999", { password: ADMIN_PW,}, ctx))) as PlanError).status).toBe(404);
        const { lid } = (await issueLicense(body(), ctx)) as { lid: string };
        await revokeLicense(lid, { note: "chargeback" }, ctx);
        expect(((await rejection(reissueLicense(lid, { password: ADMIN_PW,}, ctx))) as PlanError).extra.code).toBe("LICENSE_REVOKED");
    });

    it("two concurrent re-issues cannot both claim the same seq", async () => {
        const { lid } = (await issueLicense(body(), ctx)) as { lid: string };
        const results = await Promise.allSettled([reissueLicense(lid, { password: ADMIN_PW, limits: { employees: 30 } }, ctx), reissueLicense(lid, { password: ADMIN_PW, limits: { employees: 31 } }, ctx)]);
        const detail = (await getLicense(lid)) as { versions: { seq: number }[] };
        expect(new Set(detail.versions.map((v) => v.seq)).size).toBe(detail.versions.length);
        expect(results.filter((r) => r.status === "fulfilled").length).toBe(detail.versions.length - 1);
    });
});

describe("register, download, revoke", () => {
    it("lists, shows history and downloads the exact file", async () => {
        const first = (await issueLicense(body(), ctx)) as { lid: string; licenseText: string };
        await reissueLicense(first.lid, { password: ADMIN_PW, whiteLabel: true }, ctx);
        const list = (await listLicenses()) as { items: Record<string, unknown>[] };
        expect(list.items[0]).toMatchObject({ lid: first.lid, firmLegalName: "Acme Electronics Pvt Ltd", status: "active", currentSeq: 2, hosting: "self", directoryCode: "ACME7Q" });
        const detail = (await getLicense(first.lid)) as { versions: { payload: unknown; issuedBy: { name: string } }[] };
        expect(detail.versions).toHaveLength(2);
        expect(detail.versions[0].issuedBy.name).toBe("Raj");
        expect(JSON.stringify(detail)).not.toContain("licenseJws");
        expect((await downloadLicense(first.lid, 1)).text).toBe(first.licenseText);
        const current = await downloadLicense(first.lid);
        const v = verifyLicenseText(current.text);
        expect(v.ok && v.license.payload.whiteLabel).toBe(true);
        expect(((await rejection(downloadLicense(first.lid, 9))) as PlanError).status).toBe(404);
    });

    it("revoke marks the license, audits once and is idempotent", async () => {
        const { lid } = (await issueLicense(body(), ctx)) as { lid: string };
        expect(await revokeLicense(lid, { note: "unpaid" }, ctx)).toEqual({ status: "revoked" });
        expect(await revokeLicense(lid, {}, ctx)).toEqual({ status: "revoked" });
        expect(((await getLicense(lid)) as { status: string }).status).toBe("revoked");
        const audit = await auditOf("license.revoke");
        expect(audit).toHaveLength(1);
        expect(audit[0].note).toBe("unpaid");
        expect(((await rejection(revokeLicense("LIC-2026-9999", {}, ctx))) as PlanError).status).toBe(404);
        expect(((await rejection(revokeLicense(lid, { note: 5 }, ctx))) as PlanError).status).toBe(400);
    });
});

describe("recovery token", () => {
    it("lives 48 hours, is bound to the license and domain, and is single use on the install", async () => {
        const { lid } = (await issueLicense(body(), ctx)) as { lid: string };
        const { token, expiresAt } = await issueRecoveryToken(lid, { password: ADMIN_PW, verifiedHow: "Video call, matched GST certificate" }, ctx);
        const iss = Date.now();
        expect(Date.parse(expiresAt) - iss).toBeGreaterThan(47.9 * 3600_000);
        expect(Date.parse(expiresAt) - iss).toBeLessThanOrEqual(48 * 3600_000);

        const base = { installedLid: lid, licensedDomains: ["service.acme.example"], requestHost: "service.acme.example:443", now: new Date(), usedNonces: [] as string[] };
        const ok = verifyRecoveryToken(token, base);
        expect(ok.ok).toBe(true);
        if (!ok.ok) return;
        expect(ok.payload).toMatchObject({ lid, domain: "service.acme.example", purpose: "owner-recovery" });
        expect(ok.payload.exp - ok.payload.iat).toBe(48 * 3600);

        expect(verifyRecoveryToken(token, { ...base, now: new Date(Date.now() + 47 * 3600_000) }).ok).toBe(true);
        expect(verifyRecoveryToken(token, { ...base, now: new Date(Date.now() + 48 * 3600_000 + 1000) })).toEqual({ ok: false, reason: "EXPIRED" });
        expect(verifyRecoveryToken(token, { ...base, usedNonces: [ok.payload.nonce] })).toEqual({ ok: false, reason: "USED" });
        expect(verifyRecoveryToken(token, { ...base, installedLid: "LIC-2026-0099" })).toEqual({ ok: false, reason: "WRONG_LICENSE" });
        expect(verifyRecoveryToken(token, { ...base, requestHost: "evil.example" })).toEqual({ ok: false, reason: "WRONG_DOMAIN" });
        expect(verifyRecoveryToken(token, { ...base, licensedDomains: ["moved.example"] })).toEqual({ ok: false, reason: "WRONG_DOMAIN" });
        expect(verifyRecoveryToken(flipMiddle(token), base)).toEqual({ ok: false, reason: "BAD_SIGNATURE" });
        expect(verifyRecoveryToken("garbage", base)).toEqual({ ok: false, reason: "BAD_SIGNATURE" });

        const second = await issueRecoveryToken(lid, { password: ADMIN_PW, verifiedHow: "again" }, ctx);
        expect(second.token).not.toBe(token);
    });

    it("a license or revocation token cannot be used as a recovery token", async () => {
        const { lid, licenseText } = (await issueLicense(body(), ctx)) as { lid: string; licenseText: string };
        const asRecovery = verifyRecoveryToken(parseLicenseFile(licenseText)!.licenseJws, { installedLid: lid, licensedDomains: ["service.acme.example"], requestHost: "service.acme.example", now: new Date(), usedNonces: [] });
        expect(asRecovery).toEqual({ ok: false, reason: "BAD_SIGNATURE" });
        expect(verifyRevocationToken(parseLicenseFile(licenseText)!.licenseJws, lid, new Date())).toBeNull();
    });

    it("audits who verified the owner, never the token, and refuses bad requests", async () => {
        const { lid } = (await issueLicense(body(), ctx)) as { lid: string };
        const { token } = await issueRecoveryToken(lid, { password: ADMIN_PW, verifiedHow: "Phone call to registered number" }, ctx);
        const audit = await auditOf("recovery.issue");
        expect(audit).toHaveLength(1);
        expect(audit[0].internalNote).toContain("Phone call");
        expect(JSON.stringify(audit[0])).not.toContain(token);
        expect(((await rejection(issueRecoveryToken(lid, {}, ctx))) as PlanError).status).toBe(400);
        expect(((await rejection(issueRecoveryToken(lid, { password: ADMIN_PW, verifiedHow: "call", domain: "other.example" }, ctx))) as PlanError).status).toBe(400);
        expect(((await rejection(issueRecoveryToken("LIC-2026-9999", { password: ADMIN_PW, verifiedHow: "call" }, ctx))) as PlanError).status).toBe(404);
        await revokeLicense(lid, {}, ctx);
        expect(((await rejection(issueRecoveryToken(lid, { password: ADMIN_PW, verifiedHow: "call" }, ctx))) as PlanError).extra.code).toBe("LICENSE_REVOKED");
    });
});

describe("recovery token step-up and limits (review H1)", () => {
    it("needs the master admin's own password again: none or a wrong one is refused, and nothing is signed or audited", async () => {
        const { lid } = (await issueLicense(body(), ctx)) as { lid: string };
        for (const password of [undefined, "", "Wrong-pass-12345", 12345]) {
            const err = (await rejection(issueRecoveryToken(lid, { verifiedHow: "call", password }, ctx))) as PlanError;
            expect([err.status, err.extra.code]).toEqual([403, "PASSWORD_INCORRECT"]);
        }
        expect(await auditOf("recovery.issue")).toHaveLength(0);
        // the password of another account does not do either
        const other = { ...ctx, actor: { id: new ObjectId().toString(), name: "X", role: "masterAdmin" } } as AuditContext;
        expect(((await rejection(issueRecoveryToken(lid, { verifiedHow: "call", password: ADMIN_PW }, other))) as PlanError).status).toBe(403);
        await issueRecoveryToken(lid, { verifiedHow: "call", password: ADMIN_PW }, ctx);
        const audit = await auditOf("recovery.issue");
        expect(audit).toHaveLength(1);
        expect(JSON.stringify(audit[0])).not.toContain(ADMIN_PW);
        expect(audit[0].after).toMatchObject({ passwordConfirmed: true });
    });

    it("limits wrong passwords, 3 tokens per license and 10 per master admin per day", async () => {
        const { lid } = (await issueLicense(body(), ctx)) as { lid: string };
        for (let n = 0; n < 3; n++) await issueRecoveryToken(lid, { verifiedHow: "call", password: ADMIN_PW }, ctx);
        const fourth = (await rejection(issueRecoveryToken(lid, { verifiedHow: "call", password: ADMIN_PW }, ctx))) as PlanError;
        expect(fourth.status).toBe(429);
        // another license of the same admin still works until the admin's own cap of 10
        const lids: string[] = [];
        for (let n = 0; n < 4; n++) lids.push(((await issueLicense(body({ domains: [`s${n}.acme.example`], directory: undefined }), ctx)) as { lid: string }).lid);
        for (const other of lids.slice(0, 2)) for (let n = 0; n < 3; n++) await issueRecoveryToken(other, { verifiedHow: "call", password: ADMIN_PW }, ctx); // 3 + 6 = 9 so far
        const burst = (await rejection(
            (async () => {
                for (let n = 0; n < 3; n++) await issueRecoveryToken(lids[3], { verifiedHow: "call", password: ADMIN_PW }, ctx);
            })(),
        )) as PlanError;
        expect(burst.status).toBe(429);
        const wrong = { ...ctx };
        for (let n = 0; n < 5; n++) await rejection(issueRecoveryToken(lid, { verifiedHow: "call", password: "bad-password-1234" }, wrong));
        expect(((await rejection(issueRecoveryToken(lid, { verifiedHow: "call", password: "bad-password-1234" }, wrong))) as PlanError).status).toBe(429);
    });
});

describe("issue and re-issue need the master admin's password (review H1)", () => {
    it("refuses a missing or wrong password before anything is signed or stored; preview needs none", async () => {
        const { password: _p, ...fields } = body();
        for (const password of [undefined, "", "Wrong-pass-12345"]) {
            const err = (await rejection(issueLicense({ ...fields, password }, ctx))) as PlanError;
            expect([err.status, err.extra.code]).toEqual([403, "PASSWORD_INCORRECT"]);
        }
        expect(await auditOf("license.issue")).toHaveLength(0);
        expect(((await issueLicense(fields, ctx, { preview: true })) as { preview: boolean }).preview).toBe(true);
        const { lid } = (await issueLicense(body(), ctx)) as { lid: string };
        const reissue = (await rejection(reissueLicense(lid, { limits: { employees: 40 } }, ctx))) as PlanError;
        expect([reissue.status, reissue.extra.code]).toEqual([403, "PASSWORD_INCORRECT"]);
        expect(((await reissueLicense(lid, { password: ADMIN_PW, limits: { employees: 40 } }, ctx)) as { seq: number }).seq).toBe(2);
        const audit = await auditOf("license.issue");
        expect(audit[0].after).toMatchObject({ passwordConfirmed: true });
        expect(JSON.stringify(audit)).not.toContain(ADMIN_PW);
        expect((await auditOf("license.reissue"))[0].after).toMatchObject({ passwordConfirmed: true });
    });
});

describe("superseded keys (review M1)", () => {
    it("the status answer is superseded for a seq below the current one, active for the current one", async () => {
        const { lid } = (await issueLicense(body(), ctx)) as { lid: string };
        await reissueLicense(lid, { password: ADMIN_PW, limits: { employees: 40 } }, ctx);
        expect(verifyRevocationToken(await licenseStatusToken(lid, 1), lid, new Date(), 1)?.status).toBe("superseded");
        expect(verifyRevocationToken(await licenseStatusToken(lid, 2), lid, new Date(), 2)?.status).toBe("active");
        expect(verifyRevocationToken(await licenseStatusToken(lid, 2), lid, new Date(), 1)).toBeNull(); // an answer about another seq says nothing about this one
    });
});

describe("reductions beyond modules and limits (review L3)", () => {
    it("an earlier updatesUntil, white-label off, a removed domain, the revocation check on and a lower warnDays are reductions", async () => {
        const { lid } = (await issueLicense(body({ whiteLabel: true, revocationCheck: false, warnDays: 14, domains: ["a.acme.example", "b.acme.example"] }), ctx)) as { lid: string };
        const earlier = `${new Date().getUTCFullYear() + 1}-06-01`;
        const err = (await rejection(reissueLicense(lid, { password: ADMIN_PW, updatesUntil: earlier, whiteLabel: false, domains: ["a.acme.example"], revocationCheck: true, warnDays: 3 }, ctx))) as PlanError;
        expect(err.extra.code).toBe("REDUCTION_NOT_CONFIRMED");
        const keys = (err.extra.reduced as { kind: string; key: string }[]).filter((r) => r.kind === "setting").map((r) => r.key).sort();
        expect(keys).toEqual(["domain", "revocationCheck", "updatesUntil", "warnDays", "whiteLabel"]);
        expect(((await reissueLicense(lid, { password: ADMIN_PW, whiteLabel: false, reduce: true }, ctx)) as { seq: number }).seq).toBe(2);
    });
});

describe("revocation check default", () => {
    const withoutField = () => {
        const rest: Record<string, unknown> = body();
        delete rest.revocationCheck;
        return rest;
    };
    const payloadOf = async (lid: string, seq: number) => {
        const doc = (await getDb()).collection("licenses").findOne({ _id: lid as never });
        return ((await doc) as unknown as { versions: { seq: number; payload: { revocationCheck: boolean } }[] }).versions.find((v) => v.seq === seq)!.payload;
    };

    it("a new license with the field left out has the check on; an explicit false is kept", async () => {
        const on = (await issueLicense(withoutField(), ctx)) as { lid: string };
        expect((await payloadOf(on.lid, 1)).revocationCheck).toBe(true);
        const off = (await issueLicense(body({ revocationCheck: false, directory: { enabled: false } }), ctx)) as { lid: string };
        expect((await payloadOf(off.lid, 1)).revocationCheck).toBe(false);
    });

    it("re-issuing without the field keeps a stored false (no injected default, no false 409)", async () => {
        const { lid } = (await issueLicense(body({ revocationCheck: false }), ctx)) as { lid: string };
        await reissueLicense(lid, { password: ADMIN_PW, limits: { employees: 40 } }, ctx);
        expect((await payloadOf(lid, 2)).revocationCheck).toBe(false);
        await reissueLicense(lid, { password: ADMIN_PW, whiteLabel: true }, ctx);
        expect((await payloadOf(lid, 3)).revocationCheck).toBe(false);
    });

    it("turning it on in a re-issue still needs confirmation", async () => {
        const { lid } = (await issueLicense(body({ revocationCheck: false }), ctx)) as { lid: string };
        const err = (await rejection(reissueLicense(lid, { password: ADMIN_PW, revocationCheck: true }, ctx))) as PlanError;
        expect(err.extra.code).toBe("REDUCTION_NOT_CONFIRMED");
    });
});

describe("revocation status", () => {
    it("signs active, revoked and unknown answers that installs accept only for their own lid and a fresh time", async () => {
        const { lid } = (await issueLicense(body(), ctx)) as { lid: string };
        const active = verifyRevocationToken(await licenseStatusToken(lid, 1), lid, new Date());
        expect(active).toMatchObject({ lid, seq: 1, status: "active" });
        expect(verifyRevocationToken(await licenseStatusToken(lid, 7), lid, new Date())?.status).toBe("unknown");
        expect(verifyRevocationToken(await licenseStatusToken("LIC-2026-9999", 1), "LIC-2026-9999", new Date())?.status).toBe("unknown");
        await revokeLicense(lid, {}, ctx);
        const token = await licenseStatusToken(lid, 1);
        expect(verifyRevocationToken(token, lid, new Date())?.status).toBe("revoked");
        expect(verifyRevocationToken(token, "LIC-2026-0002", new Date())).toBeNull();
        expect(verifyRevocationToken(token, lid, new Date(Date.now() + 25 * 3600_000))).toBeNull();
        expect(verifyRevocationToken(flipMiddle(token), lid, new Date())).toBeNull();
    });

    it("the public route answers text/plain, validates the query, hides in single-firm and needs the key", async () => {
        const { lid } = (await issueLicense(body(), ctx)) as { lid: string };
        const call = (query: string) => statusRoute(new NextRequest(`http://localhost/api/licenses/status?${query}`, { headers: { "x-forwarded-for": "203.0.113.9" } }));
        const res = await call(`lid=${lid}&seq=1&v=2026.1.0`);
        expect(res.status).toBe(200);
        expect(res.headers.get("content-type")).toContain("text/plain");
        expect(verifyRevocationToken(await res.text(), lid, new Date())?.status).toBe("active");
        expect((await call("lid=%24ne&seq=1")).status).toBe(400);
        expect((await call(`lid=${lid}&seq=0`)).status).toBe(400);
        expect((await call(`lid=${lid}`)).status).toBe(400);
        delete process.env.LICENSE_SIGNING_KEY;
        expect((await call(`lid=${lid}&seq=1`)).status).toBe(503);
        process.env.SMARTCARE_EDITION = "single-firm";
        expect((await call(`lid=${lid}&seq=1`)).status).toBe(404);
    });

    it("rate-limits per IP", async () => {
        const { lid } = (await issueLicense(body(), ctx)) as { lid: string };
        const call = () => statusRoute(new NextRequest(`http://localhost/api/licenses/status?lid=${lid}&seq=1`, { headers: { "x-forwarded-for": "198.51.100.7" } }));
        let last = 200;
        for (let i = 0; i < 62; i++) last = (await call()).status;
        expect(last).toBe(429);
    });
});

describe("offline CLI path", () => {
    it("produces the same payload as the service for the same input and meta", async () => {
        const online = (await issueLicense(body(), ctx)) as { lid: string };
        const stored = ((await getLicense(online.lid)) as { versions: { payload: unknown }[] }).versions[0].payload;
        const { password: _password, ...licenseFields } = body();
        const offline = signLicenseFromInput(
            licenseFields,
            { lid: online.lid, seq: 1, issuedAt: (stored as { issuedAt: string }).issuedAt, directoryCode: "ACME7Q" },
            { privateKeyPem: TEST_PRIVATE_KEY_PEM, kid: TEST_KID },
        );
        expect(JSON.stringify(offline.payload)).toBe(JSON.stringify(stored));
        expect(verifyLicenseText(offline.licenseText).ok).toBe(true);
    });
});

describe("authorization", () => {
    it("the master-admin issuer routes refuse a request with no token and create nothing", async () => {
        const res = await issueRoute(new NextRequest("http://localhost/api/master-admin/licenses", { method: "POST", body: JSON.stringify(body()) }), { params: {} });
        expect([401, 403]).toContain(res.status);
        expect(await (await getDb()).collection("licenses").countDocuments()).toBe(0);
    });
});
