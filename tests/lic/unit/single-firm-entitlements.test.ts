// T-173: single-firm entitlement source, license install, problem windows, revocation check and recovery redeem
// (docs/ARCHITECTURE.md P2.2.3, P2.10.3-P2.10.8; API.md L4).
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import bcrypt from "bcrypt";
import { ObjectId } from "mongodb";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setSetupCompleteCheck } from "@/lib/handlers/api-handler";
import { getProviderContact, invalidateProvider } from "@/lib/entitlements/provider";
import { getInstanceInfo } from "@/lib/services/instance.service";
import { firmCache, invalidateAll } from "@/lib/entitlements/cache";
import { isEntitlementError } from "@/lib/entitlements/errors";
import { ensureOwnerIndex } from "@/lib/services/setup.service";
import { guardPublic } from "@/lib/entitlements/guard-public";
import { checksDisabled, enforcementMode, limitsEnforcementMode } from "@/lib/entitlements/config";
import { hostBindingRefusal, resetHostProblems } from "@/lib/handlers/host-binding";
import { getEntitlements } from "@/lib/entitlements/resolver";
import { getLicenseView, installLicense, RecoveryInvalidError, redeemRecovery } from "@/lib/license/install";
import { formatLicenseFile, JWS_TYP, signCompactJws } from "@/lib/license/format";
import { buildLicensePayload, issueInputSchema, signLicenseFromInput, signRecoveryToken, signRevocationStatus } from "@/lib/license/issuer";
import { checkRevocation } from "@/lib/license/revocation";
import { defaultLicenseSource } from "@/lib/license/source";
import { licenseState, recordProblem, refreshLicenseState, resetMismatchThrottle, startLicenseMonitor, stopLicenseMonitor } from "@/lib/license/state";
import { resetTamperReports } from "@/lib/license/tamper";
import { clearTestPublicKeys, registerTestPublicKey } from "@/lib/license/trusted-keys";
import { MODULE_KEYS } from "@/lib/modules/registry";
import type { AuditContext } from "@/lib/services/entitlementAudit.service";
import { GET as licenseGet } from "@/app/api/license/route";
import { POST as recoverRoute } from "@/app/api/license/recover/route";
import { getDb, resetAll } from "../../ws/helpers";
import { OTHER_PRIVATE_KEY_PEM, TEST_KID, TEST_PRIVATE_KEY_PEM, TEST_PUBLIC_KEY_PEM } from "../fixtures/test-keys";

const wa = vi.hoisted(() => ({ send: null as null | ((payload: any) => Promise<boolean>) }));
vi.mock("@/lib/whatsapp-utils", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/whatsapp-utils")>()),
    sendWhatsAppMessage: async (payload: unknown) => (wa.send ? wa.send(payload) : false),
}));
vi.mock("@/lib/integrations/whatsapp-config", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/integrations/whatsapp-config")>()),
    getWhatsAppConfig: async () => (wa.send ? { phoneNumberId: "1", accessToken: "t" } : null),
    canSendWithConfig: (config: unknown) => !!config,
}));
const mailbox = vi.hoisted(() => ({ send: null as null | ((message: { to: string; text: string }) => Promise<boolean>) }));
vi.mock("@/lib/integrations/email", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/lib/integrations/email")>()),
    getEmailConfig: async () => (mailbox.send ? { host: "smtp.test", port: 587, secure: false, user: "", pass: "", from: "x@test" } : null),
    sendEmail: async (message: { to: string; text: string }) => (mailbox.send ? mailbox.send(message) : false),
}));

const KEY = { privateKeyPem: TEST_PRIVATE_KEY_PEM, kid: TEST_KID };
const ctx: AuditContext = { actor: { id: new ObjectId().toString(), name: "Owner", role: "owner" }, requestIp: null, source: "web" };
const MODULES = ["service-requests", "contacts", "products", "companies", "stock", "mobile-app", "employees"];
const HOST = "service.acme.example";
const future = () => `${new Date().getUTCFullYear() + 1}-12-10`;

function input(overrides: Record<string, unknown> = {}) {
    return {
        firm: { legalName: "Acme Electronics Pvt Ltd" },
        domains: [HOST],
        hosting: "self",
        modules: MODULES,
        limits: { employees: 25, engineers: 0, monthlyServiceRequests: null, products: null, storageGb: 50, branches: 0 },
        updatesUntil: future(),
        warnDays: 7,
        revocationCheck: false,
        ...overrides,
    };
}

function key(seq: number, overrides: Record<string, unknown> = {}, lid = "LIC-2026-0007", signer = KEY): string {
    return signLicenseFromInput(input(overrides), { lid, seq, supersedes: seq > 1 ? seq - 1 : null, issuedAt: new Date().toISOString().slice(0, 10) }, signer).licenseText;
}

/** A key signed by something other than the real issuer path, or with a bad field, to test refusals. */
function forged(seq: number, options: { privateKeyPem?: string; kid?: string; edition?: string } = {}): string {
    const payload = buildLicensePayload(issueInputSchema.parse(input()), { lid: "LIC-2026-0007", seq, issuedAt: new Date().toISOString().slice(0, 10) });
    const body = { ...payload, edition: options.edition ?? payload.edition };
    const pem = options.privateKeyPem ?? TEST_PRIVATE_KEY_PEM;
    const kid = options.kid ?? TEST_KID;
    const cert = { v: 1, lid: body.lid, seq, edition: body.edition, domains: body.domains, firmName: body.firm.legalName, whiteLabel: body.whiteLabel, issuedAt: body.issuedAt };
    return formatLicenseFile({
        licenseJws: signCompactJws({ typ: JWS_TYP.license, kid, payload: body, privateKeyPem: pem }),
        instanceCertJws: signCompactJws({ typ: JWS_TYP.instance, kid, payload: cert, privateKeyPem: pem }),
    });
}

async function seedFirm(extra: Record<string, unknown> = {}): Promise<string> {
    const { insertedId } = await (await getDb()).collection("firms").insertOne({ name: "Acme Electronics", type: "distributor", ...extra });
    return insertedId.toString();
}

async function seedOwner(): Promise<ObjectId> {
    const { insertedId } = await (await getDb()).collection("users").insertOne({ name: "Sunil", email: "owner@acme.example", phone: "9800000000", role: "owner", status: "active", password: await bcrypt.hash("OldPassword123", 4), mustChangePassword: false });
    return insertedId;
}

const installDoc = async () => (await getDb()).collection("installState").findOne({ _id: "install" as never });
const audits = async (action: string) => (await getDb()).collection("entitlementAudit").find({ action }).toArray();
const reasonOf = async (promise: Promise<unknown>) => {
    try {
        await promise;
    } catch (err) {
        return isEntitlementError(err) ? err.extra.reason : (err as Error).message;
    }
    return "accepted";
};

beforeEach(async () => {
    await resetAll();
    registerTestPublicKey(TEST_KID, TEST_PUBLIC_KEY_PEM);
    process.env.SMARTCARE_EDITION = "single-firm";
    process.env.APP_PUBLIC_URL = `https://${HOST}`;
    process.env.LICENSE_SIGNING_KEY = TEST_PRIVATE_KEY_PEM;
    delete process.env.SMARTCARE_LICENSE_FILE;
    stopLicenseMonitor();
    resetTamperReports();
    invalidateAll();
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
    stopLicenseMonitor();
    clearTestPublicKeys();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    for (const name of ["SMARTCARE_EDITION", "APP_PUBLIC_URL", "LICENSE_SIGNING_KEY", "TRUSTED_HOST_HEADER"]) delete process.env[name];
});

describe("single-firm entitlements come only from the license", () => {
    it("no license: nothing licensed and access blocked", async () => {
        const firmId = await seedFirm();
        const ent = await getEntitlements(firmId);
        expect(ent).toMatchObject({ edition: "single-firm", source: "license", access: { state: "blocked" } });
        expect(MODULE_KEYS.every((k) => ent.modules[k] === false)).toBe(true);
    });

    it("an installed key sets modules, limits, access, branding and the license summary", async () => {
        const firmId = await seedFirm();
        await installLicense(key(1, { whiteLabel: true }), ctx);
        const ent = await getEntitlements(firmId);
        expect(ent.access).toEqual({ state: "active" });
        expect(MODULE_KEYS.filter((k) => ent.modules[k]).sort()).toEqual([...MODULES].sort());
        expect(ent.limits).toMatchObject({ employees: 25, engineers: 0, monthlyServiceRequests: null, storageGb: 50 });
        expect(ent.license).toMatchObject({ lid: "LIC-2026-0007", seq: 1, whiteLabel: true });
        expect(ent.branding).toMatchObject({ firmName: "Acme Electronics", poweredBy: false });
        expect(ent.version).toMatch(/^1\./);
    });

    it("editing firms.entitlements, limits or expiry changes nothing and reports tamper.detected once a day", async () => {
        const firmId = await seedFirm();
        await installLicense(key(1), ctx);
        const before = await getEntitlements(firmId);
        const db = await getDb();
        await db.collection("firms").updateOne(
            { _id: new ObjectId(firmId) },
            { $set: { entitlements: { modules: Object.fromEntries(MODULE_KEYS.map((k) => [k, true])), limits: { employees: null, branches: 99 }, lifecycle: { graceDays: 0, readOnlyDays: 0 }, overrides: { modules: [], limits: [], lifecycle: false }, version: 5 }, subscriptionExpiryDate: new Date("2020-01-01") } },
        );
        firmCache.clear();
        const after = await getEntitlements(firmId);
        expect(after.modules).toEqual(before.modules);
        expect(after.limits).toEqual(before.limits);
        expect(after.access).toEqual({ state: "active" }); // an expired date does not read-only or block a lifetime install
        await getEntitlements(firmId);
        const entries = await audits("tamper.detected");
        expect(entries.map((e) => e.item).sort()).toEqual([`firm:${firmId}:entitlements`, `firm:${firmId}:expiry`].sort());
        expect(JSON.stringify(entries.find((e) => String(e.item).endsWith("entitlements"))!.after)).toContain("module:customer-portal");
    });

    it("a database that agrees with the license is not tamper", async () => {
        const firmId = await seedFirm({ entitlements: { modules: { "service-requests": true, "transport-challans": false }, limits: { employees: 25 }, version: 1 } });
        await installLicense(key(1), ctx);
        await getEntitlements(firmId);
        expect(await audits("tamper.detected")).toHaveLength(0);
    });

    it("the SaaS edition still resolves from the firm document", async () => {
        const firmId = await seedFirm({ subscriptionTier: "advanced", entitlements: { modules: { stock: false }, limits: { employees: 3 }, lifecycle: { graceDays: 5, readOnlyDays: 30 }, overrides: { modules: [], limits: [], lifecycle: false }, version: 2 } });
        process.env.SMARTCARE_EDITION = "saas";
        const ent = await getEntitlements(firmId);
        expect(ent).toMatchObject({ edition: "saas", source: "plan" });
        expect(ent.modules.stock).toBe(false);
        expect(ent.limits.employees).toBe(3);
    });
});

describe("installing a key (POST /api/license)", () => {
    it("a higher seq of the same license applies at once, with no restart, even with a warm cache", async () => {
        const firmId = await seedFirm();
        await installLicense(key(1), ctx);
        expect((await getEntitlements(firmId)).modules.reports).toBe(false); // warm cache
        await installLicense(key(2, { modules: [...MODULES, "reports"], limits: { employees: 40, engineers: 0, monthlyServiceRequests: null, products: null, storageGb: 50, branches: 0 } }), ctx);
        const ent = await getEntitlements(firmId);
        expect(ent.modules.reports).toBe(true);
        expect(ent.limits.employees).toBe(40);
        expect(ent.version).toMatch(/^2\./);
        expect(licenseState()).toMatchObject({ kind: "active", license: { payload: { seq: 2 } } });
        expect(await installDoc()).toMatchObject({ lid: "LIC-2026-0007", highestSeq: 2, schemaVersion: 1 });
        expect(await audits("license.install")).toHaveLength(2);
    });

    it("refuses with the right reason and leaves the installed key alone", async () => {
        await seedFirm();
        await installLicense(key(2), ctx);
        expect(await reasonOf(installLicense(key(1), ctx))).toBe("OLDER_THAN_INSTALLED");
        expect(await reasonOf(installLicense(key(3, {}, "LIC-2026-0099"), ctx))).toBe("WRONG_FIRM");
        expect(await reasonOf(installLicense(forged(3, { privateKeyPem: OTHER_PRIVATE_KEY_PEM }), ctx))).toBe("BAD_SIGNATURE");
        expect(await reasonOf(installLicense(forged(3, { kid: "sc-lic-2099-1" }), ctx))).toBe("UNKNOWN_KEY");
        expect(await reasonOf(installLicense(forged(3, { edition: "saas" }), ctx))).toBe("WRONG_EDITION");
        expect(await reasonOf(installLicense("hello", ctx))).toBe("MALFORMED");
        const damaged = key(3).replace(/(-----BEGIN SMARTCARE LICENSE-----\n.)./, "$1A");
        expect(["MALFORMED", "BAD_SIGNATURE"]).toContain(await reasonOf(installLicense(damaged, ctx)));
        expect(licenseState()).toMatchObject({ kind: "active", license: { payload: { seq: 2 } } });
        expect((await installDoc())!.highestSeq).toBe(2);
        expect(await audits("license.install")).toHaveLength(1);
        expect(await reasonOf(installLicense(key(2), ctx))).toBe("accepted"); // the same key again is fine
    });

    it("refuses a key for another domain (WRONG_DOMAIN) and names the licensed domains", async () => {
        process.env.APP_PUBLIC_URL = "https://other.example";
        try {
            await installLicense(key(1), ctx);
            throw new Error("accepted");
        } catch (err) {
            expect(isEntitlementError(err) && err.extra).toMatchObject({ reason: "WRONG_DOMAIN", licensedDomains: [HOST] });
            expect(isEntitlementError(err) && err.status).toBe(400);
        }
        expect(await installDoc()).toBeNull();
    });

    it("refuses to paste when the server reads its license from a file", async () => {
        process.env.SMARTCARE_LICENSE_FILE = "/etc/smartcare/license.txt";
        await expect(installLicense(key(1), ctx)).rejects.toMatchObject({ status: 409 });
        delete process.env.SMARTCARE_LICENSE_FILE;
    });

    it("two pastes at once cannot leave the lower seq installed", async () => {
        await seedFirm();
        await Promise.allSettled([installLicense(key(3), ctx), installLicense(key(2), ctx)]);
        expect((await installDoc())!.highestSeq).toBe(3);
        await refreshLicenseState(defaultLicenseSource());
        expect(licenseState()).toMatchObject({ kind: "active", license: { payload: { seq: 3 } } });
    });
});

describe("boot and the stored key", () => {
    it("a restart re-verifies the stored text and gets the same entitlements", async () => {
        const firmId = await seedFirm();
        await installLicense(key(2), ctx);
        stopLicenseMonitor();
        expect(licenseState().kind).toBe("pending");
        await startLicenseMonitor(defaultLicenseSource());
        expect((await getEntitlements(firmId)).license?.seq).toBe(2);
    });

    it("a stored key that was edited, swapped for a forged one or removed grants nothing", async () => {
        const firmId = await seedFirm();
        await installLicense(key(1), ctx);
        const db = await getDb();
        const doc = (await installDoc())!;
        const payloadPart = String(doc.licenseJws).split(".")[1];
        const edited = JSON.parse(Buffer.from(payloadPart, "base64url").toString());
        edited.modules = MODULE_KEYS;
        const forged = String(doc.licenseJws).split(".");
        forged[1] = Buffer.from(JSON.stringify(edited)).toString("base64url");
        await db.collection("installState").updateOne({ _id: "install" as never }, { $set: { licenseJws: forged.join(".") } });
        await refreshLicenseState(defaultLicenseSource());
        expect(licenseState()).toMatchObject({ kind: "unlicensed", reason: "BAD_SIGNATURE" });
        expect((await getEntitlements(firmId)).access.state).toBe("blocked");

        await db.collection("installState").updateOne({ _id: "install" as never }, { $unset: { licenseJws: "" } });
        await refreshLicenseState(defaultLicenseSource());
        expect(licenseState()).toMatchObject({ kind: "unlicensed", reason: "MISSING" });
    });

    it("rolling the stored key back below highestSeq is refused", async () => {
        await seedFirm();
        await installLicense(key(1), ctx);
        const old = (await installDoc())!;
        await installLicense(key(2), ctx);
        await (await getDb()).collection("installState").updateOne({ _id: "install" as never }, { $set: { licenseJws: old.licenseJws, instanceCertJws: old.instanceCertJws } });
        await refreshLicenseState(defaultLicenseSource());
        expect(licenseState()).toMatchObject({ kind: "unlicensed", reason: "OLDER_THAN_INSTALLED" });
    });

    it("a clock rolled back is logged and flagged, and nothing locks", async () => {
        const firmId = await seedFirm();
        await installLicense(key(1), ctx);
        await (await getDb()).collection("installState").updateOne({ _id: "install" as never }, { $set: { lastSeenAt: new Date(Date.now() + 5 * 86_400_000) } });
        await refreshLicenseState(defaultLicenseSource());
        expect(licenseState()).toMatchObject({ kind: "active", clock: { suspect: true } });
        expect((await getEntitlements(firmId)).access.state).toBe("active");
        expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("tamper.detected (clock)"));
        const view = await getLicenseView(firmId);
        expect(view).toMatchObject({ clock: { suspect: true } });
    });
});

describe("wrong domain: warning window, then lockout (P2.10.5)", () => {
    it("keeps entitlements for warnDays, then blocks; the window survives a restart; a corrected key clears it", async () => {
        const firmId = await seedFirm();
        await installLicense(key(1), ctx);
        process.env.APP_PUBLIC_URL = "https://moved.example";
        await refreshLicenseState(defaultLicenseSource());
        const state = licenseState();
        expect(state).toMatchObject({ kind: "active", problem: { code: "WRONG_DOMAIN" } });
        const since = (await installDoc())!.problem.since as Date;
        expect((await installDoc())!.problem.code).toBe("WRONG_DOMAIN");

        const early = await getEntitlements(firmId, new Date(since.getTime() + 6 * 86_400_000));
        expect(early.access.state).toBe("active");
        expect(early.modules["service-requests"]).toBe(true);
        expect(early.license?.problem?.code).toBe("WRONG_DOMAIN");
        const late = await getEntitlements(firmId, new Date(since.getTime() + 7 * 86_400_000 + 1000));
        expect(late.access.state).toBe("blocked");

        await refreshLicenseState(defaultLicenseSource()); // restart: the window does not start over
        expect(((await installDoc())!.problem.since as Date).getTime()).toBe(since.getTime());
        const view = await getLicenseView(firmId, new Date(since.getTime() + 2 * 86_400_000));
        expect(view.problem).toMatchObject({ code: "WRONG_DOMAIN", phase: "warning" });

        // the Founder re-issues a key for the new address; the owner pastes it
        await installLicense(key(2, { domains: ["moved.example"] }), ctx);
        expect((await installDoc())!.problem).toBeNull();
        expect(licenseState()).toMatchObject({ kind: "active", problem: null });
        expect((await getEntitlements(firmId, new Date(since.getTime() + 30 * 86_400_000))).access.state).toBe("active");
    });

    it("a request-host mismatch is persisted first-writer-wins: restarts and a passing boot check do not restart the window", async () => {
        await seedFirm();
        await installLicense(key(1), ctx);
        resetHostProblems();
        const DAY = 86_400_000;
        const t0 = new Date("2027-03-01T10:00:00Z");
        const evil = new Headers({ host: "evil.example" });
        // a forged Host from a customer or an employee never starts the persistent window
        expect(hostBindingRefusal(evil, "/api/stock", "customer", t0)).toBeNull();
        expect(hostBindingRefusal(evil, "/api/stock", "employee", new Date(t0.getTime() + 3_600_000))).toBeNull();
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect((await installDoc())?.problem ?? null).toBeNull();
        // an owner or firm admin on the wrong host does
        expect(hostBindingRefusal(evil, "/api/stock", "firmAdmin", t0)).toBeNull();
        await vi.waitFor(async () => expect((await installDoc())?.problem).toMatchObject({ code: "WRONG_DOMAIN", seq: 1 }));
        expect(((await installDoc())!.problem.since as Date).getTime()).toBe(t0.getTime());

        // never moves later: a second writer at a later time keeps the first since
        expect((await recordProblem("WRONG_DOMAIN", new Date(t0.getTime() + 3 * DAY))).getTime()).toBe(t0.getTime());
        expect(((await installDoc())!.problem.since as Date).getTime()).toBe(t0.getTime());

        // restart: in-memory state and the host memory are gone; the boot check passes (APP_PUBLIC_URL is the licensed domain)
        stopLicenseMonitor();
        resetHostProblems();
        await refreshLicenseState(defaultLicenseSource());
        expect(licenseState()).toMatchObject({ kind: "active", problem: null });
        expect((await getLicenseView(await seedFirm(), new Date(t0.getTime() + DAY))).hostProblemSince).toBe(t0.toISOString()); // the owner is warned
        expect(((await installDoc())!.problem.since as Date).getTime()).toBe(t0.getTime()); // not cleared by the boot check
        expect(hostBindingRefusal(evil, "/api/stock", "firmAdmin", new Date(t0.getTime() + 6 * DAY))).toBeNull();
        expect(hostBindingRefusal(evil, "/api/stock", "firmAdmin", new Date(t0.getTime() + 7 * DAY + 1000))).toMatchObject({ status: 503, code: "LICENSE_INVALID" });

        // another restart still continues from the same since
        stopLicenseMonitor();
        resetHostProblems();
        await refreshLicenseState(defaultLicenseSource());
        expect(hostBindingRefusal(evil, "/api/stock", "firmAdmin", new Date(t0.getTime() + 8 * DAY))).toMatchObject({ status: 503 });

        // a valid newer license clears it
        await installLicense(key(2), ctx);
        expect((await installDoc())!.problem).toBeNull();
    });
});

describe("revocation check (P2.10.8)", () => {
    it("accepts only a signed, fresh answer for this license; any failure changes nothing", async () => {
        await seedFirm();
        await installLicense(key(1, { revocationCheck: true }), ctx);
        const license = (licenseState() as { license: Parameters<typeof checkRevocation>[0] }).license;
        const answer = (status: "active" | "revoked", lid = "LIC-2026-0007", checkedAt = new Date().toISOString()) => signRevocationStatus({ lid, seq: 1, status, checkedAt }, KEY);
        const ok = (body: string) => (async () => new Response(body, { status: 200 })) as unknown as typeof fetch;
        const now = new Date();
        expect((await checkRevocation(license, now, ok(answer("revoked"))))?.status).toBe("revoked");
        expect(await checkRevocation(license, now, ok(answer("revoked", "LIC-2026-0001")))).toBeNull();
        expect(await checkRevocation(license, now, ok(answer("revoked", "LIC-2026-0007", new Date(Date.now() - 3 * 86_400_000).toISOString())))).toBeNull();
        expect(await checkRevocation(license, now, ok("garbage"))).toBeNull();
        expect(await checkRevocation(license, now, (async () => new Response("x", { status: 500 })) as unknown as typeof fetch)).toBeNull();
        expect(await checkRevocation(license, now, (async () => Promise.reject(new Error("offline"))) as unknown as typeof fetch)).toBeNull();
    });

    it("a revoked answer starts the same warning-then-lockout; no check when the key says revocationCheck false", async () => {
        const firmId = await seedFirm();
        await installLicense(key(1, { revocationCheck: true }), ctx);
        const fetchMock = vi.fn(async (url: URL) => new Response(signRevocationStatus({ lid: url.searchParams.get("lid")!, seq: Number(url.searchParams.get("seq")), status: "revoked", checkedAt: new Date().toISOString() }, KEY)));
        vi.stubGlobal("fetch", fetchMock);
        await startLicenseMonitor(defaultLicenseSource());
        expect(fetchMock).toHaveBeenCalledTimes(1);
        const url = fetchMock.mock.calls[0][0] as URL;
        expect([...url.searchParams.keys()].sort()).toEqual(["lid", "seq", "v"]); // nothing else is sent
        expect(licenseState()).toMatchObject({ kind: "active", problem: { code: "REVOKED" } });
        expect((await installDoc())!.revocation).toMatchObject({ lid: "LIC-2026-0007", status: "revoked" });
        const since = (await installDoc())!.problem.since as Date;
        expect((await getEntitlements(firmId, new Date(since.getTime() + 8 * 86_400_000))).access.state).toBe("blocked");

        stopLicenseMonitor();
        await startLicenseMonitor(defaultLicenseSource());
        expect(fetchMock).toHaveBeenCalledTimes(1); // checked within the month: not asked again

        await installLicense(key(2, { revocationCheck: false }), ctx);
        expect(licenseState()).toMatchObject({ kind: "active", problem: null }); // a key without the check ignores the answer
        stopLicenseMonitor();
        await startLicenseMonitor(defaultLicenseSource());
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });
});

describe("license page data (GET /api/license)", () => {
    it("has the L4 fields with usage, plus kid, provider and problem", async () => {
        const firmId = await seedFirm();
        await installLicense(key(1, { provider: { name: "SmartCare Support", phone: "+91 90000 00000" } }), ctx);
        const db = await getDb();
        await db.collection("users").insertMany([1, 2, 3].map((n) => ({ firmId: new ObjectId(firmId), role: "employee", name: `E${n}`, email: `e${n}@x.test`, status: "active" })));
        await db.collection("entitlementAudit").insertOne({ action: "tamper.detected", at: new Date() });
        const view = await getLicenseView(firmId);
        expect(view).toMatchObject({
            status: "active", warnDays: 7, lid: "LIC-2026-0007", seq: 1, kid: TEST_KID, firmLegalName: "Acme Electronics Pvt Ltd", domains: [HOST],
            updatesActive: true, whiteLabel: false, problem: null, tamperEvents: 1, provider: { name: "SmartCare Support", phone: "+91 90000 00000" },
        });
        expect(typeof (view as { appVersion: string }).appVersion).toBe("string");
        expect((view as { modules: Record<string, boolean> }).modules).toMatchObject({ stock: true, "transport-challans": false });
        expect(Object.keys((view as { modules: object }).modules)).toHaveLength(MODULE_KEYS.length);
        const employees = (view as { limits: { resource: string; limit: number; used: number; percent: number }[] }).limits.find((l) => l.resource === "employees")!;
        expect(employees).toMatchObject({ limit: 25, used: 3, percent: 12 });
    });

    it("updatesUntil in the past is informational: still active", async () => {
        const firmId = await seedFirm();
        const text = signLicenseFromInput({ ...input(), updatesUntil: future() }, { lid: "LIC-2026-0007", seq: 1, issuedAt: "2020-01-01" }, KEY).licenseText;
        await installLicense(text, ctx);
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(new Date(`${new Date().getUTCFullYear() + 3}-01-01T00:00:00Z`));
        const view = await getLicenseView(firmId);
        vi.useRealTimers();
        expect(view).toMatchObject({ updatesActive: false, status: "active" });
        expect((await getEntitlements(firmId)).access.state).toBe("active");
    });

    it("without a license the page still answers, with the reason as the problem", async () => {
        const firmId = await seedFirm();
        expect(await getLicenseView(firmId)).toMatchObject({ status: "unlicensed", lid: null, provider: null, warnDays: null, problem: { code: "MISSING", phase: "locked" } });
    });

    it("the route needs a signed-in owner or firm admin", async () => {
        const res = await licenseGet(new NextRequest("http://localhost/api/license"), { params: {} });
        expect([401, 403]).toContain(res.status);
    });
});

describe("recovery redeem (POST /api/license/recover)", () => {
    async function setup() {
        const firmId = await seedFirm();
        const ownerId = await seedOwner();
        await installLicense(key(1), ctx);
        return { firmId, ownerId };
    }
    const token = (overrides: { lid?: string; domain?: string; now?: Date } = {}) =>
        signRecoveryToken({ lid: overrides.lid ?? "LIC-2026-0007", domain: overrides.domain ?? HOST, now: overrides.now ?? new Date() }, KEY).token;
    const request = (t: string, extra: Record<string, unknown> = {}) => ({ token: t, newPassword: "BrandNewPass456", requestHost: HOST, ...extra });
    const reason = async (promise: Promise<unknown>) => {
        try {
            await promise;
        } catch (err) {
            return err instanceof RecoveryInvalidError ? err.reason : `other:${(err as Error).message}`;
        }
        return "accepted";
    };
    const sysCtx: AuditContext = { actor: { system: "license" }, requestIp: null, source: "web" };

    it("resets the owner password once, audits it, and refuses a second use", async () => {
        const { ownerId } = await setup();
        const t = token();
        await redeemRecovery(request(t, { newEmail: "new@acme.example" }), sysCtx);
        const owner = (await (await getDb()).collection("users").findOne({ _id: ownerId }))!;
        expect(await bcrypt.compare("BrandNewPass456", owner.password)).toBe(true);
        expect(owner).toMatchObject({ email: "new@acme.example", mustChangePassword: false });
        expect((await installDoc())!.usedRecoveryNonces).toHaveLength(1);
        const audit = await audits("recovery.redeem");
        expect(audit).toHaveLength(1);
        expect(JSON.stringify(audit[0])).not.toContain(t);
        expect(await reason(redeemRecovery(request(t), sysCtx))).toBe("USED");
    });

    it("each reason code", async () => {
        await setup();
        expect(await reason(redeemRecovery(request("not-a-token"), sysCtx))).toBe("BAD_SIGNATURE");
        expect(await reason(redeemRecovery(request(token({ lid: "LIC-2026-0001" })), sysCtx))).toBe("WRONG_LICENSE");
        expect(await reason(redeemRecovery(request(token(), { requestHost: "evil.example" }), sysCtx))).toBe("WRONG_DOMAIN");
        expect(await reason(redeemRecovery(request(token({ now: new Date(Date.now() - 49 * 3600_000) })), sysCtx))).toBe("EXPIRED");
        expect(await reason(redeemRecovery(request(token({ now: new Date(Date.now() - 47 * 3600_000) })), sysCtx))).toBe("accepted");
    });

    it("a weak password or bad email is a 400 and does not consume the token", async () => {
        await setup();
        const t = token();
        expect(await reason(redeemRecovery(request(t, { newPassword: "short1" }), sysCtx))).toContain("other:");
        expect(await reason(redeemRecovery(request(t, { newPassword: "onlylettersnodigits" }), sysCtx))).toContain("other:");
        expect(await reason(redeemRecovery(request(t, { newEmail: "nope" }), sysCtx))).toContain("other:");
        expect(await reason(redeemRecovery(request(t), sysCtx))).toBe("accepted");
    });

    it("two redemptions at once: exactly one wins", async () => {
        await setup();
        const t = token();
        const results = await Promise.all([reason(redeemRecovery(request(t), sysCtx)), reason(redeemRecovery(request(t, { newPassword: "AnotherPass789x" }), sysCtx))]);
        expect(results.sort()).toEqual(["USED", "accepted"]);
        expect((await installDoc())!.usedRecoveryNonces).toHaveLength(1);
    });

    it("refuses when the install has no valid license, and a license token cannot be a recovery token", async () => {
        await seedFirm();
        await seedOwner();
        expect(await reason(redeemRecovery(request(token()), sysCtx))).toBe("WRONG_LICENSE");
        await installLicense(key(1), ctx);
        const licenseJws = (await installDoc())!.licenseJws as string;
        expect(await reason(redeemRecovery(request(licenseJws), sysCtx))).toBe("BAD_SIGNATURE");
    });

    it("the route: 404 in SaaS, 400 RECOVERY_INVALID with the reason, 200 on success using the request host", async () => {
        const restoreSetup = setSetupCompleteCheck(async () => true);
        await setup();
        const call = (body: unknown, host = HOST) =>
            recoverRoute(new NextRequest("http://localhost/api/license/recover", { method: "POST", body: JSON.stringify(body), headers: { host, "x-forwarded-for": "203.0.113.50", "content-type": "application/json" } }));
        const bad = await call({ token: "junk", newPassword: "BrandNewPass456" });
        expect(bad.status).toBe(400);
        expect(await bad.json()).toMatchObject({ code: "RECOVERY_INVALID", reason: "BAD_SIGNATURE" });
        expect((await call({ token: token(), newPassword: "BrandNewPass456" }, "evil.example")).status).toBe(400);
        expect((await call({ newPassword: "x" })).status).toBe(400);
        const ok = await call({ token: token(), newPassword: "BrandNewPass456" });
        expect(ok.status).toBe(200);
        expect(await ok.json()).toEqual({ ok: true });
        process.env.SMARTCARE_EDITION = "saas";
        expect((await call({ token: token(), newPassword: "BrandNewPass456" })).status).toBe(404);
        setSetupCompleteCheck(restoreSetup);
    });
});

describe("test support: useTestLicense", () => {
    it("gives a single-firm test a license with every module on", async () => {
        const { useTestLicense, releaseTestLicense } = await import("../fixtures/single-firm-license");
        const firmId = await seedFirm();
        useTestLicense({ limits: { employees: 2 } });
        const ent = await getEntitlements(firmId);
        expect(ent.access.state).toBe("active");
        expect(MODULE_KEYS.every((k) => ent.modules[k])).toBe(true);
        expect(ent.limits.employees).toBe(2);
        releaseTestLicense();
    });
});

describe("client view: the license summary is for owner and firm admin only (L1)", () => {
    it("strips `license` for every other role", async () => {
        const { clientEntitlements } = await import("@/lib/entitlements/client-view");
        const firmId = await seedFirm();
        await installLicense(key(1), ctx);
        const ent = await getEntitlements(firmId);
        expect(ent.license?.lid).toBe("LIC-2026-0007");
        for (const role of ["owner", "firmAdmin"]) expect(clientEntitlements(role, ent, null).license?.lid).toBe("LIC-2026-0007");
        for (const role of ["employee", "engineer", "branchManager", "customer", "service-center", "masterAdmin"]) {
            expect(clientEntitlements(role, ent, null)).not.toHaveProperty("license");
        }
    });
});

describe("enforcement is not configurable on a single-firm install (review C1)", () => {
    it("every env value gives on / on / checks enabled, and the override is logged once", () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        for (const [entitlements, limits] of [["off", "off"], ["shadow", "shadow"], [undefined, undefined], ["bogus", "bogus"]]) {
            if (entitlements) process.env.ENTITLEMENTS_ENFORCEMENT = entitlements;
            else delete process.env.ENTITLEMENTS_ENFORCEMENT;
            if (limits) process.env.LIMITS_ENFORCEMENT = limits;
            else delete process.env.LIMITS_ENFORCEMENT;
            expect([enforcementMode(), limitsEnforcementMode(), checksDisabled()]).toEqual(["on", "on", false]);
        }
        expect(warn.mock.calls.filter(([line]) => String(line).includes("tamper.detected (env)")).length).toBeLessThanOrEqual(1);
        delete process.env.ENTITLEMENTS_ENFORCEMENT;
        delete process.env.LIMITS_ENFORCEMENT;
    });

    it("SaaS keeps its switches", () => {
        process.env.SMARTCARE_EDITION = "saas";
        process.env.ENTITLEMENTS_ENFORCEMENT = "off";
        process.env.LIMITS_ENFORCEMENT = "off";
        expect([enforcementMode(), limitsEnforcementMode(), checksDisabled()]).toEqual(["off", "off", true]);
        delete process.env.ENTITLEMENTS_ENFORCEMENT;
        delete process.env.LIMITS_ENFORCEMENT;
    });
});

describe("the resolver never throws on firm data and fails closed (review C2, M2)", () => {
    const edits: [string, Record<string, unknown>][] = [
        ["entitlements.limits = 1", { "entitlements.limits": 1 }],
        ["entitlements = 'x'", { entitlements: "x" }],
        ["entitlements.modules = []", { entitlements: { modules: [], limits: { employees: 9999 } } }],
        ["entitlements.limits = [1]", { entitlements: { limits: [1], modules: { stock: true, "service-requests": false } } }],
        ["entitlements = null", { entitlements: null }],
    ];

    it.each(edits)("%s: the license still decides (an unlicensed module stays off, limits stay the license's)", async (_name, edit) => {
        const firmId = await seedFirm();
        await installLicense(key(1), ctx);
        await (await getDb()).collection("firms").updateOne({ _id: new ObjectId(firmId) }, { $set: edit });
        invalidateAll();
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        const ent = await getEntitlements(firmId);
        expect(ent.access).toEqual({ state: "active" });
        expect(ent.modules["reports"]).toBe(false);
        expect(ent.modules["service-requests"]).toBe(true);
        expect(ent.limits.employees).toBe(25);
    });

    it("a malformed entitlements field is reported as tamper", async () => {
        const firmId = await seedFirm();
        await installLicense(key(1), ctx);
        await (await getDb()).collection("firms").updateOne({ _id: new ObjectId(firmId) }, { $set: { "entitlements.limits": 1 } });
        invalidateAll();
        await getEntitlements(firmId);
        expect((await audits("tamper.detected")).length).toBeGreaterThan(0);
    });

    it("a firm id with no firm document is blocked, never 'no checks'", async () => {
        await seedFirm();
        await installLicense(key(1), ctx);
        const ent = await getEntitlements(new ObjectId().toString());
        expect(ent.access).toEqual({ state: "blocked" });
        expect(MODULE_KEYS.every((k) => ent.modules[k] === false)).toBe(true);
        expect((await getEntitlements("not-an-id")).access.state).toBe("blocked");
    });

    it("the install firm's own document missing is blocked", async () => {
        const firmId = await seedFirm();
        await installLicense(key(1), ctx);
        await (await getDb()).collection("firms").deleteOne({ _id: new ObjectId(firmId) });
        invalidateAll();
        expect((await getEntitlements(firmId)).access.state).toBe("blocked");
    });

    it("an infrastructure error while resolving is blocked and logged, not 'allowed'", async () => {
        const firmId = await seedFirm();
        await installLicense(key(1), ctx);
        invalidateAll();
        const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
        vi.spyOn(firmCache, "get").mockImplementation(() => {
            throw new Error("database is down");
        });
        const ent = await getEntitlements(firmId);
        expect(ent.access).toEqual({ state: "blocked" });
        expect(error.mock.calls.some(([line]) => String(line).includes("[entitlements] error"))).toBe(true);
    });

    it("M2: a second firm document gets nothing and tamper.detected (firm); the install's firm is untouched", async () => {
        const first = await seedFirm();
        await installLicense(key(1), ctx);
        const second = await seedFirm({ name: "Group Company Two" });
        expect((await getEntitlements(first)).access.state).toBe("active");
        const ent = await getEntitlements(second);
        expect(ent.access).toEqual({ state: "blocked" });
        expect(MODULE_KEYS.every((k) => ent.modules[k] === false)).toBe(true);
        expect((await audits("tamper.detected")).some((a) => String(a.item).includes(`${second}:firm`))).toBe(true);
    });

    it("M2: installState.setup.firmId names the install's firm, even when it is not the oldest", async () => {
        await seedFirm();
        const chosen = await seedFirm({ name: "Chosen" });
        await installLicense(key(1), ctx);
        await (await getDb()).collection("installState").updateOne({ _id: "install" as never }, { $set: { "setup.firmId": new ObjectId(chosen) } });
        invalidateAll();
        expect((await getEntitlements(chosen)).access.state).toBe("active");
    });
});

describe("a license file cannot go back to an older seq (review M1)", () => {
    it("file mode persists highestSeq, so a lower-seq file for the same lid is OLDER_THAN_INSTALLED", async () => {
        await seedFirm();
        const dir = mkdtempSync(join(tmpdir(), "lic-m1-"));
        const file = join(dir, "license.txt");
        process.env.SMARTCARE_LICENSE_FILE = file;
        writeFileSync(file, key(2));
        await refreshLicenseState(defaultLicenseSource());
        expect(licenseState()).toMatchObject({ kind: "active" });
        expect((await installDoc())!.highestSeq).toBe(2);
        writeFileSync(file, key(1));
        await refreshLicenseState(defaultLicenseSource());
        expect(licenseState()).toMatchObject({ kind: "unlicensed", reason: "OLDER_THAN_INSTALLED" });
        delete process.env.SMARTCARE_LICENSE_FILE;
    });
});

describe("one owner per install (review L7)", () => {
    it("ensureOwnerIndex makes a second owner impossible", async () => {
        await seedFirm();
        await ensureOwnerIndex();
        await seedOwner();
        await expect(seedOwner()).rejects.toMatchObject({ code: 11000 });
        await (await getDb()).collection("users").insertOne({ name: "A", email: "a@acme.example", role: "firmAdmin" });
        await (await getDb()).collection("users").insertOne({ name: "B", email: "b@acme.example", role: "firmAdmin" });
    });
});

describe("public routes are gated by setup and license (review L11)", () => {
    it("guardPublic refuses before setup and with no license, lets a licensed install through, and does nothing in SaaS", async () => {
        const firmId = await seedFirm();
        const restore = setSetupCompleteCheck(async () => false);
        expect((await guardPublic({ route: "public/firms", method: "GET" }))?.status).toBe(503);
        expect(await (await guardPublic({ route: "auth/login", method: "POST", gate: "setup-only" }))?.json()).toMatchObject({ code: "SETUP_REQUIRED" });
        setSetupCompleteCheck(async () => true);
        expect(await guardPublic({ route: "auth/login", method: "POST", gate: "setup-only" })).toBeNull(); // sign-in stays reachable with a bad license
        await refreshLicenseState(defaultLicenseSource()); // no key installed: unlicensed
        const noLicense = await guardPublic({ route: "public/firms", method: "GET" });
        expect(noLicense?.status).toBe(503);
        expect(await noLicense?.json()).toMatchObject({ code: "LICENSE_INVALID" });
        await installLicense(key(1), ctx);
        expect(await guardPublic({ route: "public/firms", method: "GET", firmId })).toBeNull();
        process.env.SMARTCARE_EDITION = "saas";
        setSetupCompleteCheck(async () => false);
        expect(await guardPublic({ route: "public/firms", method: "GET" })).toBeNull();
        setSetupCompleteCheck(restore);
    });
});

describe("recovery hardening (review H1, L2)", () => {
    const sysCtx: AuditContext = { actor: { system: "license" }, requestIp: null, source: "web" };
    const token = () => signRecoveryToken({ lid: "LIC-2026-0007", domain: HOST, now: new Date() }, KEY).token;

    it("refuses an email another user already has, without consuming the token", async () => {
        await seedFirm();
        const ownerId = await seedOwner();
        await installLicense(key(1), ctx);
        await (await getDb()).collection("users").insertOne({ name: "Staff", email: "staff@acme.example", role: "firmAdmin" });
        const t = token();
        await expect(redeemRecovery({ token: t, newPassword: "BrandNewPass456", newEmail: "staff@acme.example", requestHost: HOST }, sysCtx)).rejects.toMatchObject({ status: 409, extra: { code: "EMAIL_IN_USE" } });
        await redeemRecovery({ token: t, newPassword: "BrandNewPass456", newEmail: "fresh@acme.example", requestHost: HOST }, sysCtx);
        expect((await (await getDb()).collection("users").findOne({ _id: ownerId }))!.email).toBe("fresh@acme.example");
    });

    it("sets passwordChangedAt (ends older sessions), notifies the OLD contact and leaves an owner banner", async () => {
        const firmId = await seedFirm();
        const ownerId = await seedOwner();
        await installLicense(key(1), ctx);
        const sent: { to: string; text: string }[] = [];
        mailbox.send = async (message) => {
            sent.push(message);
            return true;
        };
        const before = Date.now();
        await redeemRecovery({ token: token(), newPassword: "BrandNewPass456", newEmail: "fresh@acme.example", requestHost: HOST }, sysCtx);
        const owner = (await (await getDb()).collection("users").findOne({ _id: ownerId }))!;
        expect((owner.passwordChangedAt as Date).getTime()).toBeGreaterThanOrEqual(before);
        expect(sent).toHaveLength(1);
        expect(sent[0].to).toBe("owner@acme.example"); // the old address, not the new one
        expect(sent[0].text).toContain("LIC-2026-0007");
        const view = await getLicenseView(firmId);
        expect(view.recoveryNotice).toMatchObject({ lid: "LIC-2026-0007" });
        expect((await audits("recovery.redeem"))).toHaveLength(1);
        mailbox.send = null;
    });
});

describe("superseded is a notice, revoked locks (review N5)", () => {
    const answerFor = (status: "revoked" | "superseded") => async (url: URL) =>
        new Response(signRevocationStatus({ lid: url.searchParams.get("lid")!, seq: Number(url.searchParams.get("seq")), status, checkedAt: new Date().toISOString() }, KEY));

    it("a superseded answer shows SUPERSEDED with no lockout, however long it lasts", async () => {
        const firmId = await seedFirm();
        await installLicense(key(1, { revocationCheck: true }), ctx);
        vi.stubGlobal("fetch", vi.fn(answerFor("superseded")));
        await startLicenseMonitor(defaultLicenseSource());
        expect(licenseState()).toMatchObject({ kind: "active", problem: { code: "SUPERSEDED" } });
        const since = (await installDoc())!.problem.since as Date;
        const later = await getEntitlements(firmId, new Date(since.getTime() + 60 * 86_400_000));
        expect(later.access).toEqual({ state: "active" });
        expect(later.license?.problem).toEqual({ code: "SUPERSEDED" });
        const view = await getLicenseView(firmId, new Date(since.getTime() + 60 * 86_400_000));
        expect(view.problem).toMatchObject({ code: "SUPERSEDED", phase: "warning", lockoutOn: null });
    });

    it("a revoked answer still locks after warnDays", async () => {
        const firmId = await seedFirm();
        await installLicense(key(1, { revocationCheck: true }), ctx);
        vi.stubGlobal("fetch", vi.fn(answerFor("revoked")));
        await startLicenseMonitor(defaultLicenseSource());
        const since = (await installDoc())!.problem.since as Date;
        expect((await getEntitlements(firmId, new Date(since.getTime() + 8 * 86_400_000))).access.state).toBe("blocked");
    });
});

describe("a mistaken wrong-host visit clears itself (review L1)", () => {
    it("one admin visit on an alias, then 4 days of correct-host traffic: no lockout", async () => {
        await seedFirm();
        await installLicense(key(1), ctx);
        resetHostProblems();
        const DAY = 86_400_000;
        const t0 = new Date("2027-03-01T10:00:00Z");
        const alias = new Headers({ host: "192.168.1.20" });
        expect(hostBindingRefusal(alias, "/api/stock", "firmAdmin", t0)).toBeNull();
        await vi.waitFor(async () => expect((await installDoc())?.problem).toMatchObject({ code: "WRONG_DOMAIN" }));
        // 4 days later the monitor runs (boot check passes, no wrong-host request since): the problem is cleared
        stopLicenseMonitor();
        resetHostProblems();
        await refreshLicenseState(defaultLicenseSource(), new Date(t0.getTime() + 4 * DAY));
        expect((await installDoc())!.problem).toBeNull();
        // the alias is used again on day 9: a NEW window starts, so it is not locked (the old one would have been, 8 days after t0)
        expect(hostBindingRefusal(alias, "/api/stock", "firmAdmin", new Date(t0.getTime() + 9 * DAY))).toBeNull();
    });

    it("a slow first persist cannot bring back a window that a later boot check already cleared (the CI flake)", async () => {
        await seedFirm();
        await installLicense(key(1), ctx);
        resetHostProblems();
        const DAY = 86_400_000;
        const t0 = new Date("2027-03-01T10:00:00Z");
        const real = defaultLicenseSource();
        let open!: () => void;
        const gate = new Promise<void>((resolve) => (open = resolve));
        // the database write is done, but the in-memory update after it is held back
        const slow = { ...real, recordProblemOnce: async (problem: Parameters<NonNullable<typeof real.recordProblemOnce>>[0]) => { const at = await real.recordProblemOnce!(problem); await gate; return at; } };
        const pending = recordProblem("WRONG_DOMAIN", t0, slow);
        await vi.waitFor(async () => expect((await installDoc())?.problem).toMatchObject({ code: "WRONG_DOMAIN" }));
        stopLicenseMonitor();
        await refreshLicenseState(real, new Date(t0.getTime() + 4 * DAY));
        expect((await installDoc())!.problem).toBeNull();
        open();
        await pending;
        expect(licenseState()).toMatchObject({ kind: "active", hostProblemSince: null });
        resetHostProblems();
        expect(hostBindingRefusal(new Headers({ host: "192.168.1.20" }), "/api/stock", "firmAdmin", new Date(t0.getTime() + 9 * DAY))).toBeNull();
    });

    it("a mismatch that keeps coming keeps the window alive", async () => {
        await seedFirm();
        await installLicense(key(1), ctx);
        resetHostProblems();
        resetMismatchThrottle();
        const DAY = 86_400_000;
        const t0 = new Date("2027-03-01T10:00:00Z");
        const alias = new Headers({ host: "192.168.1.20" });
        hostBindingRefusal(alias, "/api/stock", "firmAdmin", t0);
        await vi.waitFor(async () => expect((await installDoc())?.problem).toMatchObject({ code: "WRONG_DOMAIN" }));
        for (const day of [2, 4, 6]) {
            hostBindingRefusal(new Headers({ host: "192.168.1.20" }), "/api/stock", "employee", new Date(t0.getTime() + day * DAY)); // any source counts
            await new Promise((resolve) => setTimeout(resolve, 60));
            resetMismatchThrottle();
        }
        stopLicenseMonitor();
        resetHostProblems();
        await refreshLicenseState(defaultLicenseSource(), new Date(t0.getTime() + 7 * DAY));
        expect((await installDoc())!.problem).toMatchObject({ code: "WRONG_DOMAIN" });
    });
});

describe("public routes without headers never start a host window (review N1)", () => {
    it("a valid license, no headers, time advanced past warnDays: still let through; a licensed host with headers too", async () => {
        const firmId = await seedFirm();
        await installLicense(key(1), ctx);
        const restore = setSetupCompleteCheck(async () => true);
        resetHostProblems();
        vi.useFakeTimers({ toFake: ["Date"] });
        try {
            for (const days of [0, 8, 40]) {
                vi.setSystemTime(new Date(Date.now() + days * 86_400_000));
                expect(await guardPublic({ route: "public/inquiries", method: "POST" })).toBeNull();
                expect(await guardPublic({ route: "public/inquiries", method: "POST", firmId, gate: "none" })).toBeNull();
                expect(await guardPublic({ route: "public/firms", method: "GET", headers: new Headers({ host: HOST }) })).toBeNull();
            }
        } finally {
            vi.useRealTimers();
            setSetupCompleteCheck(restore);
        }
    });
});

describe("the recovery notice (review N2)", () => {
    const sysCtx: AuditContext = { actor: { system: "license" }, requestIp: null, source: "web" };
    const token = () => signRecoveryToken({ lid: "LIC-2026-0007", domain: HOST, now: new Date() }, KEY).token;
    const redeem = async () => {
        await seedFirm();
        await seedOwner();
        await installLicense(key(1), ctx);
        await redeemRecovery({ token: token(), newPassword: "BrandNewPass456", requestHost: HOST }, sysCtx);
        return (await audits("recovery.notify"))[0]?.after as { channels: { channel: string; outcome: string }[] } | undefined;
    };
    afterEach(() => {
        wa.send = null;
        mailbox.send = null;
    });

    it("WhatsApp goes as the recovery_notice template (not free text) with the time and the license id; the outcome is 'accepted' per channel", async () => {
        const sent: any[] = [];
        wa.send = async (payload) => {
            sent.push(payload);
            return true;
        };
        mailbox.send = async () => true;
        const notify = await redeem();
        const message = sent[0].messages[0];
        expect(message.kind).toBe("template");
        expect(message.template).toMatchObject({ name: "recovery_notice", language: "en" });
        expect(JSON.stringify(message.template.components)).toContain("LIC-2026-0007");
        expect(notify!.channels).toEqual([{ channel: "whatsapp", outcome: "accepted" }, { channel: "email", outcome: "accepted" }]);
    });

    it("a WhatsApp error falls back to email, and a channel that is not set up is recorded as such", async () => {
        wa.send = async () => false;
        mailbox.send = async () => true;
        expect((await redeem())!.channels).toEqual([{ channel: "whatsapp", outcome: "failed" }, { channel: "email", outcome: "accepted" }]);
    });

    it("nothing configured: both channels are recorded as not configured and the recovery still works", async () => {
        expect((await redeem())!.channels).toEqual([{ channel: "whatsapp", outcome: "not-configured" }, { channel: "email", outcome: "not-configured" }]);
    });
});

describe("provider contact in single-firm (as-built gap 2)", () => {
    const provider = { name: "SmartCare Support", phone: "+91 90000 00000" };

    it("/api/instance and the provider lookup use the verified license's contact; a bad signature still shows it, marked unverified", async () => {
        await seedFirm();
        await installLicense(key(1, { provider }), ctx);
        expect((await getProviderContact())?.name).toBe("SmartCare Support");
        // wrong domain: the key is genuine, so the contact is verified
        process.env.APP_PUBLIC_URL = "https://moved.example";
        await refreshLicenseState(defaultLicenseSource());
        const wrongDomain = (await getInstanceInfo()) as { provider?: { name: string }; providerVerified?: boolean };
        expect(wrongDomain).toMatchObject({ provider: { name: "SmartCare Support" }, providerVerified: true });
        // damaged signature: unlicensed, the text still parses
        process.env.APP_PUBLIC_URL = `https://${HOST}`;
        const stored = (await installDoc())!.licenseJws as string;
        await (await getDb()).collection("installState").updateOne({ _id: "install" as never }, { $set: { licenseJws: stored.replace(/.$/, (c) => (c === "A" ? "B" : "A")) } });
        await refreshLicenseState(defaultLicenseSource());
        expect(licenseState()).toMatchObject({ kind: "unlicensed" });
        const broken = (await getInstanceInfo()) as { provider?: { name: string; phone: string | null }; providerVerified?: boolean; licenseProblem?: { code: string } };
        expect(broken).toMatchObject({ licenseProblem: { code: expect.any(String) }, provider: { name: "SmartCare Support", phone: "+91 90000 00000" }, providerVerified: false });
    });

    it("no contact in the key: the install's own setting is used", async () => {
        await seedFirm();
        await (await getDb()).collection("systemSettings").insertOne({ _id: "provider" as never, name: "Local IT", email: "it@acme.example" });
        invalidateProvider();
        await installLicense(key(1), ctx);
        expect(await getProviderContact()).toMatchObject({ name: "Local IT", email: "it@acme.example" });
    });
});

describe("recovery notice expires; clock rollback is audited (as-built gaps 3, 4)", () => {
    it("the owner banner is returned for 14 days only", async () => {
        const firmId = await seedFirm();
        await seedOwner();
        await installLicense(key(1), ctx);
        const t = signRecoveryToken({ lid: "LIC-2026-0007", domain: HOST, now: new Date() }, KEY).token;
        await redeemRecovery({ token: t, newPassword: "BrandNewPass456", requestHost: HOST }, { actor: { system: "license" }, requestIp: null, source: "web" });
        const at = Date.now();
        expect((await getLicenseView(firmId, new Date(at + 13 * 86_400_000))).recoveryNotice).toMatchObject({ lid: "LIC-2026-0007" });
        expect((await getLicenseView(firmId, new Date(at + 15 * 86_400_000))).recoveryNotice).toBeNull();
    });

    it("a clock far behind lastSeenAt writes tamper.detected (clock) once, and GET /api/license keeps `clock`", async () => {
        const firmId = await seedFirm();
        await installLicense(key(1), ctx);
        await (await getDb()).collection("installState").updateOne({ _id: "install" as never }, { $set: { lastSeenAt: new Date(Date.now() + 3 * 86_400_000) } });
        await refreshLicenseState(defaultLicenseSource());
        await refreshLicenseState(defaultLicenseSource());
        const entries = (await audits("tamper.detected")).filter((a) => String(a.item).endsWith(":clock"));
        expect(entries).toHaveLength(1);
        expect((await getLicenseView(firmId)).clock).toMatchObject({ suspect: true, reason: "BEHIND_LAST_SEEN" });
    });
});

describe("the WhatsApp webhook in single-firm (as-built gap 5)", () => {
    const payload = {
        object: "whatsapp_business_account",
        entry: [{ changes: [{ field: "messages", value: { metadata: { phone_number_id: "1" }, contacts: [{ profile: { name: "X" }, wa_id: "919800000001" }], messages: [{ from: "919800000001", id: "wamid.T1", timestamp: "1700000000", type: "text", text: { body: "hi" } }] } }] }],
    };
    const post = async () =>
        (await import("@/app/api/whatsapp/webhook/route")).POST(new NextRequest("http://localhost/api/whatsapp/webhook", { method: "POST", body: JSON.stringify(payload) }));
    const stored = async () => (await getDb()).collection("whatsapp_messages").countDocuments({});

    beforeEach(() => {
        wa.send = async () => true; // only makes the mocked WhatsApp config look configured
    });
    afterEach(() => {
        wa.send = null;
    });

    it("drops the message with 200 before setup, without the M18 module, and with no license; stores it when everything is on", async () => {
        const collectionName = (await import("@/lib/services/whatsappInbox.service")) as unknown as { MESSAGES_COLLECTION?: string };
        void collectionName;
        await seedFirm();
        const restore = setSetupCompleteCheck(async () => false);
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        let response = await post();
        expect([response.status, (await response.json()).status, await stored()]).toEqual([200, "ignored", 0]); // not set up
        setSetupCompleteCheck(async () => true);
        await installLicense(key(1, { modules: ["service-requests", "contacts", "products", "companies"] }), ctx);
        response = await post();
        expect([response.status, (await response.json()).status, await stored()]).toEqual([200, "ignored", 0]); // no whatsapp module
        invalidateAll();
        await installLicense(key(2, { modules: ["service-requests", "contacts", "products", "companies", "whatsapp-notifications"] }), ctx);
        response = await post();
        expect([response.status, (await response.json()).status]).toEqual([200, "ok"]);
        expect(await stored()).toBeGreaterThan(0);
        setSetupCompleteCheck(restore);
    });
});
