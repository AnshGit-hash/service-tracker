// T-210: company-code directory (issuer writes, public lookup) and the connect QR text (docs/API.md L3, L4).
import bcrypt from "bcrypt";
import { ObjectId } from "mongodb";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearTestPublicKeys, registerTestPublicKey } from "@/lib/license/trusted-keys";
import type { AuditContext } from "@/lib/services/entitlementAudit.service";
import { buildConnectQr, getConnectQr, ipBucket, lookupDirectory, normalizeCode } from "@/lib/services/directory.service";
import { issueLicense, reissueLicense, revokeLicense } from "@/lib/services/licenseIssuer.service";
import { PlanError } from "@/lib/services/planHttp";
import { GET as directoryRoute } from "@/app/api/directory/[code]/route";
import { getDb, resetAll } from "../../ws/helpers";
import { TEST_KID, TEST_PRIVATE_KEY_PEM, TEST_PUBLIC_KEY_PEM } from "../fixtures/test-keys";

const licenseStateMock = vi.hoisted(() => ({ value: { kind: "not-applicable" } as unknown }));
vi.mock("@/lib/license/state", async (original) => ({ ...(await original<typeof import("@/lib/license/state")>()), licenseState: () => licenseStateMock.value }));

const ADMIN_ID = new ObjectId().toString();
const ADMIN_PW = "Master-pass-12345";
const ctx: AuditContext = { actor: { id: ADMIN_ID, name: "Raj", role: "masterAdmin" }, requestIp: "10.0.0.1", source: "web" };
const MODULES = ["service-requests", "contacts", "products", "companies"];
const future = () => `${new Date().getUTCFullYear() + 1}-12-10`;

function body(overrides: Record<string, unknown> = {}) {
    return {
        firm: { legalName: "Acme Electronics Pvt Ltd", contactName: "Sunil", email: "it@acme.example", phone: "+919800000000", address: "Pune" },
        domains: ["service.acme.example"],
        hosting: "self",
        modules: MODULES,
        limits: { employees: 25, engineers: 15, monthlyServiceRequests: null, products: null, storageGb: 50, branches: 0 },
        updatesUntil: future(),
        whiteLabel: false,
        revocationCheck: false,
        warnDays: 7,
        directory: { enabled: true, code: "ACME7Q" },
        password: ADMIN_PW,
        ...overrides,
    };
}

const lookup = (code: string, ip = "10.1.1.1") => directoryRoute(new NextRequest(`https://smarttcare.com/api/directory/${code}`, { headers: { "x-real-ip": ip } }), { params: Promise.resolve({ code }) });
const entries = async () => (await getDb()).collection("directory").find({}).toArray();

beforeEach(async () => {
    await resetAll();
    await (await getDb()).collection("users").insertOne({ _id: new ObjectId(ADMIN_ID), role: "masterAdmin", name: "Raj", email: "raj@smarttcare.test", phone: "9000000000", status: "active", password: await bcrypt.hash(ADMIN_PW, 4) });
    registerTestPublicKey(TEST_KID, TEST_PUBLIC_KEY_PEM);
    process.env.LICENSE_SIGNING_KEY = TEST_PRIVATE_KEY_PEM;
    delete process.env.SMARTCARE_EDITION;
    licenseStateMock.value = { kind: "not-applicable" };
});

afterEach(() => {
    clearTestPublicKeys();
    delete process.env.LICENSE_SIGNING_KEY;
    delete process.env.SMARTCARE_EDITION;
    delete process.env.APP_PUBLIC_URL;
});

describe("issuer writes the directory", () => {
    it("issuing creates an active entry with the first domain and the legal name", async () => {
        const { lid } = (await issueLicense(body(), ctx)) as { lid: string };
        expect(await entries()).toMatchObject([{ _id: "ACME7Q", serverUrl: "https://service.acme.example", firmName: "Acme Electronics Pvt Ltd", lid, active: true }]);
        expect(await lookup("acme7q").then((r) => r.json())).toEqual({ serverUrl: "https://service.acme.example", firmName: "Acme Electronics Pvt Ltd" });
    });

    it("no directory, no entry", async () => {
        await issueLicense(body({ directory: undefined }), ctx);
        expect(await entries()).toEqual([]);
    });

    it("re-issue updates the address, switches a changed or removed code off, and keeps it off", async () => {
        const { lid } = (await issueLicense(body(), ctx)) as { lid: string };
        await reissueLicense(lid, { domains: ["erp.acme.example"], password: ADMIN_PW, reduce: true }, ctx);
        expect(await lookup("ACME7Q").then((r) => r.json())).toMatchObject({ serverUrl: "https://erp.acme.example" });

        await reissueLicense(lid, { directory: { enabled: true, code: "BEST42" }, password: ADMIN_PW }, ctx);
        expect((await lookup("ACME7Q")).status).toBe(404);
        expect((await lookup("BEST42")).status).toBe(200);

        await reissueLicense(lid, { directory: { enabled: false }, password: ADMIN_PW }, ctx);
        expect((await lookup("BEST42")).status).toBe(404);
        expect((await entries()).every((e) => e.active === false)).toBe(true);
    });

    it("revoking switches the entry off", async () => {
        const { lid } = (await issueLicense(body(), ctx)) as { lid: string };
        await revokeLicense(lid, {}, ctx);
        expect((await lookup("ACME7Q")).status).toBe(404);
    });

    it("a code used by another license, or left by a switched-off one, is DIRECTORY_CODE_TAKEN and nothing is written", async () => {
        const a = (await issueLicense(body(), ctx)) as { lid: string };
        const taken = (await issueLicense(body({ domains: ["b.example"] }), ctx).catch((e) => e)) as PlanError;
        expect(taken.status).toBe(409);
        await reissueLicense(a.lid, { directory: { enabled: false }, password: ADMIN_PW }, ctx);
        const reused = (await issueLicense(body({ domains: ["b.example"] }), ctx).catch((e) => e)) as PlanError;
        expect(reused.status).toBe(409);
        expect(await (await getDb()).collection("licenses").countDocuments()).toBe(1);
        expect(await entries()).toHaveLength(1);
    });
});

describe("GET /api/directory/[code]", () => {
    it("answers the same 404 for unknown, switched-off and malformed codes", async () => {
        const { lid } = (await issueLicense(body(), ctx)) as { lid: string };
        await revokeLicense(lid, {}, ctx);
        const answers = await Promise.all(["ZZZZZZ", "ACME7Q", "bad", "ACME0O", "a".repeat(200)].map(async (c) => ({ status: (await lookup(c)).status, body: await (await lookup(c)).json() })));
        for (const answer of answers) expect(answer).toEqual({ status: 404, body: { error: "Unknown company code." } });
    });

    it("limits lookups per address (20 a minute) with Retry-After, and other addresses are unaffected", async () => {
        for (let i = 0; i < 20; i++) expect((await lookup("ZZZZZZ", "10.2.2.2")).status).toBe(404);
        const limited = await lookup("ZZZZZZ", "10.2.2.2");
        expect(limited.status).toBe(429);
        expect(Number(limited.headers.get("Retry-After"))).toBeGreaterThan(0);
        expect((await lookup("ZZZZZZ", "10.3.3.3")).status).toBe(404);
    });

    it("does not exist in single-firm (404 EDITION_NOT_AVAILABLE)", async () => {
        process.env.SMARTCARE_EDITION = "single-firm";
        const response = await lookup("ACME7Q");
        expect(response.status).toBe(404);
        expect(await response.json()).toMatchObject({ code: "EDITION_NOT_AVAILABLE" });
    });

    it("never stores or returns anything beyond serverUrl and firmName", async () => {
        await issueLicense(body(), ctx);
        expect(Object.keys(await lookup("ACME7Q").then((r) => r.json())).sort()).toEqual(["firmName", "serverUrl"]);
    });
});

describe("helpers and the connect QR", () => {
    it("normalizes codes", () => {
        expect(normalizeCode(" acme7q ")).toBe("ACME7Q");
        expect(normalizeCode("ACME7")).toBeNull();
        expect(normalizeCode("ACME0Q")).toBeNull();
        expect(normalizeCode(undefined)).toBeNull();
        expect(lookupDirectory("nope")).resolves.toBeNull();
    });

    it("builds the QR text with an encoded origin, with and without a code", () => {
        expect(buildConnectQr("https://service.acme.example", "ACME7Q")).toEqual({
            qrText: "https://service.acme.example/connect?s=https%3A%2F%2Fservice.acme.example&c=ACME7Q",
            directoryCode: "ACME7Q",
        });
        expect(buildConnectQr("https://service.acme.example", null).qrText).toBe("https://service.acme.example/connect?s=https%3A%2F%2Fservice.acme.example");
    });

    it("SaaS: smarttcare.com, no code", () => {
        expect(getConnectQr()).toEqual({ qrText: "https://smarttcare.com/connect?s=https%3A%2F%2Fsmarttcare.com", directoryCode: null });
    });

    it("single-firm: APP_PUBLIC_URL origin plus the licensed code; no code without a valid license; 503 when the address is unset", () => {
        process.env.SMARTCARE_EDITION = "single-firm";
        process.env.APP_PUBLIC_URL = "https://service.acme.example/some/path/";
        licenseStateMock.value = { kind: "active", license: { payload: { directoryCode: "ACME7Q" } } };
        expect(getConnectQr()).toEqual({ qrText: "https://service.acme.example/connect?s=https%3A%2F%2Fservice.acme.example&c=ACME7Q", directoryCode: "ACME7Q" });
        licenseStateMock.value = { kind: "unlicensed", reason: "MISSING" };
        expect(getConnectQr().directoryCode).toBeNull();
        delete process.env.APP_PUBLIC_URL;
        expect(() => getConnectQr()).toThrowError(/APP_PUBLIC_URL/);
    });

    it("single-firm: only an https APP_PUBLIC_URL gives a QR (http only for localhost outside production); others are 503", () => {
        process.env.SMARTCARE_EDITION = "single-firm";
        licenseStateMock.value = { kind: "unlicensed", reason: "MISSING" };
        const failure = (value: string) => {
            process.env.APP_PUBLIC_URL = value;
            try {
                getConnectQr();
            } catch (error) {
                return { status: (error as { status: number }).status, code: (error as { extra: { code: string } }).extra.code };
            }
            return null;
        };
        expect(failure("http://service.acme.example")).toEqual({ status: 503, code: "PUBLIC_URL_NOT_HTTPS" });
        for (const bad of ["javascript:alert(1)", "mailto:a@b.c", "data:text/html,hi", "file:///etc/passwd", "ftp://x.example"]) expect(failure(bad)).toEqual({ status: 503, code: "PUBLIC_URL_NOT_HTTPS" });
        for (const bad of ["", "not a url", "firm.test"]) expect(failure(bad)).toEqual({ status: 503, code: "PUBLIC_URL_MISSING" });
        expect(failure("http://localhost:3000")).toBeNull();
        vi.stubEnv("NODE_ENV", "production");
        expect(failure("http://localhost:3000")).toEqual({ status: 503, code: "PUBLIC_URL_NOT_HTTPS" });
        vi.unstubAllEnvs();
    });
});

describe("directory rate limits (L3)", () => {
    it("buckets IPv6 by /64 and leaves IPv4 alone", () => {
        expect(ipBucket("203.0.113.9")).toBe("203.0.113.9");
        expect(ipBucket("::ffff:203.0.113.9")).toBe("203.0.113.9");
        expect(ipBucket("2001:db8:1:2:aaaa:bbbb:cccc:dddd")).toBe(ipBucket("2001:0db8:0001:0002::1"));
        expect(ipBucket("2001:db8:1:2::1")).toBe("2001:db8:1:2::/64");
        expect(ipBucket("2001:db8:1:3::1")).not.toBe(ipBucket("2001:db8:1:2::1"));
        expect(ipBucket("::1")).toBe("0:0:0:0::/64");
        expect(ipBucket("unknown")).toBe("unknown");
    });

    it("addresses of one /64 share the per-IP limit", async () => {
        for (let i = 0; i < 20; i++) await lookup("ZZZZZZ", `2001:db8:5:6::${i + 1}`);
        expect((await lookup("ZZZZZZ", "2001:db8:5:6:ffff::9")).status).toBe(429);
        expect((await lookup("ZZZZZZ", "2001:db8:5:7::1")).status).toBe(404);
    });

    it("a global cap stops many addresses together", async () => {
        const db = await getDb();
        await db.collection("rateLimits").deleteMany({});
        const { enforceRateLimits } = await import("@/lib/security/rate-limit");
        for (let i = 0; i < 1999; i++) await enforceRateLimits([{ scope: "directory:all", subject: "all", limit: 2000, windowSeconds: 60 }]);
        expect((await lookup("ZZZZZZ", "10.8.0.1")).status).toBe(404);
        expect((await lookup("ZZZZZZ", "10.8.0.2")).status).toBe(429);
    });

    it("an address that is refused does not use up the global cap (N3): other addresses are still served", async () => {
        for (let i = 0; i < 20 + 50; i++) await lookup("ZZZZZZ", "10.9.9.9");
        const counter = await (await getDb()).collection("rateLimits").find({}).toArray();
        const global = counter.find((c) => String(c._id).includes("directory:all"));
        expect(global?.count).toBe(20); // only the 20 that passed the per-address rule
        expect((await lookup("ZZZZZZ", "10.9.9.10")).status).toBe(404);
    });
});
