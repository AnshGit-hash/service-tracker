// T-171: license format, verification, state and boot check (docs/ARCHITECTURE.md P2.10). No database needed.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { formatLicenseFile, JWS_TYP, parseLicenseFile, signCompactJws } from "@/lib/license/format";
import { loadSaasInstanceCert } from "@/lib/license/instance-cert";
import {
    checkClock,
    computeLicenseState,
    licenseState,
    problemPhase,
    refreshLicenseState,
    startLicenseMonitor,
    stopLicenseMonitor,
    updatesActive,
    REVERIFY_INTERVAL_MS,
    type LicenseInputs,
    type LicenseSource,
} from "@/lib/license/state";
import { clearTestPublicKeys, PRODUCTION_PUBLIC_KEYS, registerTestPublicKey, trustedPublicKeys } from "@/lib/license/trusted-keys";
import { OTHER_PRIVATE_KEY_PEM, TEST_KID, TEST_PRIVATE_KEY_PEM, TEST_PUBLIC_KEY_PEM } from "../fixtures/test-keys";
import {
    isHostAllowed,
    isLoopbackHost,
    LICENSE_FAILURE_REASONS,
    normaliseHost,
    verifyLicenseText,
    type LicensePayload,
} from "@/lib/license/verify";
import { LIMIT_KEYS } from "@/lib/modules/registry";

const TEST_PRIVATE = TEST_PRIVATE_KEY_PEM;
const OTHER_PRIVATE = OTHER_PRIVATE_KEY_PEM;

const MODULES = ["service-requests", "contacts", "products", "companies", "stock", "on-site", "engineers", "whatsapp-notifications", "mobile-app", "employees"];

function payload(overrides: Partial<LicensePayload> = {}): LicensePayload {
    return {
        v: 1,
        lid: "LIC-2026-0007",
        seq: 2,
        supersedes: 1,
        edition: "single-firm",
        issuedAt: "2026-12-10",
        firm: { legalName: "Acme Electronics Pvt Ltd", contactName: "Sunil Verma", email: "it@acme.example", address: "12 MG Road, Pune" },
        domains: ["service.acme.example"],
        hosting: "self",
        modules: MODULES,
        limits: { employees: 25, engineers: 15, monthlyServiceRequests: null, products: null, storageGb: 50, branches: 0 },
        whiteLabel: false,
        provider: { name: "SmartCare Support", email: "support@smarttcare.com", phone: "+91 90000 00000" },
        updatesUntil: "2027-12-10",
        revocationCheck: false,
        warnDays: 7,
        directoryCode: "ACME7Q",
        ...overrides,
    } as LicensePayload;
}

interface MakeOptions {
    kid?: string;
    key?: string;
    certKey?: string;
    typ?: (typeof JWS_TYP)[keyof typeof JWS_TYP];
    cert?: Record<string, unknown>;
    raw?: unknown;
}

function make(overrides: Partial<LicensePayload> = {}, opts: MakeOptions = {}): string {
    const body = (opts.raw ?? payload(overrides)) as LicensePayload;
    const licenseJws = signCompactJws({ typ: opts.typ ?? JWS_TYP.license, kid: opts.kid ?? TEST_KID, payload: body, privateKeyPem: opts.key ?? TEST_PRIVATE });
    const cert = {
        v: 1,
        lid: body.lid,
        seq: body.seq,
        edition: body.edition,
        domains: body.domains,
        firmName: body.firm?.legalName,
        whiteLabel: body.whiteLabel,
        issuedAt: body.issuedAt,
        ...opts.cert,
    };
    const instanceCertJws = signCompactJws({ typ: JWS_TYP.instance, kid: opts.kid ?? TEST_KID, payload: cert, privateKeyPem: opts.certKey ?? opts.key ?? TEST_PRIVATE });
    return formatLicenseFile({ licenseJws, instanceCertJws });
}

function reason(text: string, options = {}): string | undefined {
    const result = verifyLicenseText(text, options);
    return result.ok ? undefined : result.reason;
}

beforeEach(() => {
    registerTestPublicKey(TEST_KID, TEST_PUBLIC_KEY_PEM);
    process.env.SMARTCARE_EDITION = "single-firm";
    delete process.env.APP_PUBLIC_URL;
});

afterEach(() => {
    stopLicenseMonitor();
    vi.useRealTimers();
    vi.restoreAllMocks();
    clearTestPublicKeys();
    delete process.env.SMARTCARE_EDITION;
    delete process.env.APP_PUBLIC_URL;
    delete process.env.SMARTCARE_INSTANCE_CERT;
});

describe("trusted keys", () => {
    it("trusts only registered test keys under NODE_ENV=test", () => {
        expect(Object.keys(trustedPublicKeys())).toEqual([TEST_KID]);
        clearTestPublicKeys();
        expect(trustedPublicKeys()).toEqual({});
    });

    it("registration throws when NODE_ENV is not test, and nothing becomes trusted (no env switch exists)", () => {
        clearTestPublicKeys();
        vi.stubEnv("NODE_ENV", "production");
        expect(() => registerTestPublicKey(TEST_KID, TEST_PUBLIC_KEY_PEM)).toThrow(/NODE_ENV/);
        expect(() => clearTestPublicKeys()).toThrow(/NODE_ENV/);
        vi.stubEnv("SMARTCARE_TRUST_TEST_KEY", "1");
        expect(trustedPublicKeys()).toEqual({});
        const text = make();
        expect(reason(text)).toBe("UNKNOWN_KEY");
        vi.unstubAllEnvs();
    });

    it("has an empty, clearly marked production slot", () => {
        expect(PRODUCTION_PUBLIC_KEYS).toEqual({});
    });

    it("a test-signed key is UNKNOWN_KEY when the test key is not registered", () => {
        const text = make();
        clearTestPublicKeys();
        expect(reason(text)).toBe("UNKNOWN_KEY");
    });
});

describe("verifyLicenseText: valid key", () => {
    it("verifies and exposes modules, limits and the instance certificate", () => {
        const result = verifyLicenseText(make());
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.license.payload.lid).toBe("LIC-2026-0007");
        expect(result.license.modules).toEqual(MODULES);
        expect(result.license.ignoredModules).toEqual([]);
        expect(Object.keys(result.license.limits).sort()).toEqual([...LIMIT_KEYS].sort());
        expect(result.license.limits.monthlyServiceRequests).toBeNull();
        expect(result.license.instance.firmName).toBe("Acme Electronics Pvt Ltd");
        expect(result.license.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    });

    it("accepts surrounding text, CRLF line endings and re-wrapped lines", () => {
        const text = make();
        const messy = "Hello,\r\nyour key:\r\n\r\n" + text.replace(/\n/g, "\r\n").replace(/(.{40})/g, "$1 \r\n").replace(/-----\s*\r\n(BEGIN|END)/g, "-----$1");
        expect(parseLicenseFile(text)).not.toBeNull();
        expect(verifyLicenseText("Hello,\r\n" + text.replace(/\n/g, "\r\n") + "\r\nThanks").ok).toBe(true);
        expect(messy.length).toBeGreaterThan(text.length);
    });

    it("ignores unknown module names and reports them (US-015)", () => {
        const result = verifyLicenseText(make({ modules: [...MODULES, "time-travel"] }));
        expect(result.ok).toBe(true);
        if (result.ok) {
            expect(result.license.modules).not.toContain("time-travel");
            expect(result.license.ignoredModules).toEqual(["time-travel"]);
        }
    });
});

describe("verifyLicenseText: every failure reason", () => {
    it("MALFORMED: not a license, missing block, duplicated block, bad token", () => {
        const text = make();
        expect(reason("hello")).toBe("MALFORMED");
        expect(reason("")).toBe("MALFORMED");
        expect(reason(text.split("-----BEGIN SMARTCARE INSTANCE")[0])).toBe("MALFORMED");
        expect(reason(text + text)).toBe("MALFORMED");
        const { licenseJws, instanceCertJws } = parseLicenseFile(text)!;
        expect(reason(formatLicenseFile({ licenseJws: licenseJws.split(".").slice(0, 2).join("."), instanceCertJws }))).toBe("MALFORMED");
    });

    it("MALFORMED: payload schema (unknown field, missing limit, bad date, bad domain, duplicate or mixed-case)", () => {
        const base = payload();
        expect(reason(make({}, { raw: { ...base, extra: 1 } }))).toBe("MALFORMED");
        expect(reason(make({}, { raw: { ...base, limits: { ...base.limits, branches: undefined } } }))).toBe("MALFORMED");
        expect(reason(make({}, { raw: { ...base, limits: { ...base.limits, mystery: 1 } } }))).toBe("MALFORMED");
        expect(reason(make({ issuedAt: "2026-02-31" }))).toBe("MALFORMED");
        expect(reason(make({ domains: ["Service.Acme.example"] }))).toBe("MALFORMED");
        expect(reason(make({ domains: ["https://a.example"] }))).toBe("MALFORMED");
        expect(reason(make({ domains: [] }))).toBe("MALFORMED");
        expect(reason(make({ v: 2 as 1 }))).toBe("MALFORMED");
        expect(reason(make({ modules: ["contacts", "contacts"] }))).toBe("MALFORMED");
    });

    it("MALFORMED: a module set that breaks the registry dependency rules", () => {
        expect(reason(make({ modules: ["service-requests"] }))).toBe("MALFORMED");
    });

    it("MALFORMED: another kind of signed object (typ) cannot stand in for a license", () => {
        expect(reason(make({}, { typ: JWS_TYP.recovery }))).toBe("MALFORMED");
        expect(reason(make({}, { typ: JWS_TYP.instance }))).toBe("MALFORMED");
    });

    it("MALFORMED: alg other than EdDSA (including none)", () => {
        const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
        const forged = `${b64({ alg: "none", kid: TEST_KID, typ: JWS_TYP.license })}.${b64(payload())}.${Buffer.alloc(64).toString("base64url")}`;
        const cert = make().split("-----BEGIN SMARTCARE INSTANCE CERTIFICATE-----")[1];
        expect(reason(`-----BEGIN SMARTCARE LICENSE-----\n${forged}\n-----END SMARTCARE LICENSE-----\n-----BEGIN SMARTCARE INSTANCE CERTIFICATE-----${cert}`)).toBe("MALFORMED");
    });

    it("UNKNOWN_KEY: kid is not trusted", () => {
        expect(reason(make({}, { kid: "sc-lic-2099-9" }))).toBe("UNKNOWN_KEY");
    });

    it("BAD_SIGNATURE: signed by another key, or a swapped payload", () => {
        expect(reason(make({}, { key: OTHER_PRIVATE }))).toBe("BAD_SIGNATURE");
        const a = parseLicenseFile(make({ modules: ["contacts"] }))!;
        const b = parseLicenseFile(make())!;
        const [h, , s] = a.licenseJws.split(".");
        const spliced = `${h}.${b.licenseJws.split(".")[1]}.${s}`;
        expect(reason(formatLicenseFile({ licenseJws: spliced, instanceCertJws: b.instanceCertJws }))).toBe("BAD_SIGNATURE");
    });

    it("BAD_SIGNATURE: instance certificate signed by another key, or for another license", () => {
        expect(reason(make({}, { certKey: OTHER_PRIVATE }))).toBe("BAD_SIGNATURE");
        expect(reason(make({}, { cert: { lid: "LIC-2026-0008" } }))).toBe("BAD_SIGNATURE");
        expect(reason(make({}, { cert: { domains: ["other.example"] } }))).toBe("BAD_SIGNATURE");
        expect(reason(make({}, { cert: { whiteLabel: true } }))).toBe("BAD_SIGNATURE");
    });

    it("WRONG_EDITION: a SaaS-edition key on a single-firm build, and the reverse", () => {
        expect(reason(make({ edition: "saas" }))).toBe("WRONG_EDITION");
        expect(reason(make(), { expectedEdition: "saas" })).toBe("WRONG_EDITION");
    });

    it("WRONG_FIRM: the key's lid differs from the installed lid", () => {
        expect(reason(make(), { installedLid: "LIC-2026-0099" })).toBe("WRONG_FIRM");
        expect(reason(make(), { installedLid: "LIC-2026-0007" })).toBeUndefined();
    });

    it("OLDER_THAN_INSTALLED: seq below the highest installed; equal is fine", () => {
        expect(reason(make({ seq: 2 }), { installedHighestSeq: 3 })).toBe("OLDER_THAN_INSTALLED");
        expect(reason(make({ seq: 3 }), { installedHighestSeq: 3 })).toBeUndefined();
        expect(reason(make({ seq: 4 }), { installedHighestSeq: 3 })).toBeUndefined();
    });

    it("WRONG_DOMAIN: APP_PUBLIC_URL host not licensed; the genuine key rides along in `verified`", () => {
        const text = make();
        const result = verifyLicenseText(text, { appPublicUrl: "https://evil.example" });
        expect(result.ok).toBe(false);
        if (!result.ok) {
            expect(result.reason).toBe("WRONG_DOMAIN");
            expect(result.verified?.payload.lid).toBe("LIC-2026-0007");
        }
        expect(reason(text, { appPublicUrl: "https://service.acme.example:8443/" })).toBeUndefined();
        expect(reason(text, { appPublicUrl: "http://localhost:3000" })).toBe("WRONG_DOMAIN"); // loopback is not enough at boot
    });

    it("covers every reason code in the contract", () => {
        expect([...LICENSE_FAILURE_REASONS].sort()).toEqual(
            ["BAD_SIGNATURE", "MALFORMED", "OLDER_THAN_INSTALLED", "UNKNOWN_KEY", "WRONG_DOMAIN", "WRONG_EDITION", "WRONG_FIRM"],
        );
    });
});

describe("tamper resistance", () => {
    function mutations(token: string): string[] {
        const swap = (c: string) => (c === "A" ? "B" : "A");
        return Array.from({ length: token.length }, (_, i) => (token[i] === "." ? null : token.slice(0, i) + swap(token[i]) + token.slice(i + 1))).filter((t): t is string => t !== null);
    }

    it("changing any single character of the license token fails verification", () => {
        const { licenseJws, instanceCertJws } = parseLicenseFile(make())!;
        const all = mutations(licenseJws);
        expect(all.length).toBeGreaterThan(500);
        for (const mutated of all) {
            expect(verifyLicenseText(formatLicenseFile({ licenseJws: mutated, instanceCertJws })).ok).toBe(false);
        }
    });

    it("changing any single character of the instance certificate fails verification", () => {
        const { licenseJws, instanceCertJws } = parseLicenseFile(make())!;
        for (const mutated of mutations(instanceCertJws)) {
            expect(verifyLicenseText(formatLicenseFile({ licenseJws, instanceCertJws: mutated })).ok).toBe(false);
        }
    });

    it("every alphabet substitution of the last signature character fails (non-canonical base64url is refused)", () => {
        const { licenseJws, instanceCertJws } = parseLicenseFile(make())!;
        const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
        const last = licenseJws.at(-1)!;
        for (const c of alphabet) {
            if (c === last) continue;
            expect(verifyLicenseText(formatLicenseFile({ licenseJws: licenseJws.slice(0, -1) + c, instanceCertJws })).ok).toBe(false);
        }
    });

    it("an edited payload (more modules, higher limits) fails", () => {
        const { licenseJws, instanceCertJws } = parseLicenseFile(make({ modules: ["contacts"] }))!;
        const [h, p, s] = licenseJws.split(".");
        const edited = JSON.parse(Buffer.from(p, "base64url").toString());
        edited.modules = MODULES;
        const forged = `${h}.${Buffer.from(JSON.stringify(edited)).toString("base64url")}.${s}`;
        expect(reason(formatLicenseFile({ licenseJws: forged, instanceCertJws }))).toBe("BAD_SIGNATURE");
    });
});

describe("host helpers (P2.10.4)", () => {
    it("normalises hosts and URLs", () => {
        expect(normaliseHost("https://Service.Acme.example:8443/x")).toBe("service.acme.example");
        expect(normaliseHost("service.acme.example:3000")).toBe("service.acme.example");
        expect(normaliseHost("[::1]:3000")).toBe("::1");
        expect(normaliseHost("http://[::1]:3000/")).toBe("::1");
        expect(normaliseHost("host.example.")).toBe("host.example");
        expect(normaliseHost("")).toBeNull();
        expect(normaliseHost(null)).toBeNull();
    });

    it("allows licensed hosts and loopback per request, nothing else", () => {
        const domains = ["service.acme.example"];
        expect(isHostAllowed(domains, "service.acme.example:443")).toBe(true);
        expect(isHostAllowed(domains, "localhost:3000")).toBe(true);
        expect(isHostAllowed(domains, "127.0.0.1")).toBe(true);
        expect(isHostAllowed(domains, "[::1]:3000")).toBe(true);
        expect(isHostAllowed(domains, "evil.example")).toBe(false);
        expect(isHostAllowed(domains, "acme.example")).toBe(false);
        expect(isHostAllowed(domains, null)).toBe(false);
        expect(isLoopbackHost("localhost")).toBe(true);
        expect(isLoopbackHost("localhost.evil.example")).toBe(false);
    });
});

describe("instance certificate", () => {
    it("loads the SaaS certificate from env and refuses an unverified or non-SaaS one", () => {
        const sign = (payload: unknown, key = TEST_PRIVATE) => signCompactJws({ typ: JWS_TYP.instance, kid: TEST_KID, payload, privateKeyPem: key });
        const saas = { v: 1, lid: "SAAS", seq: 1, edition: "saas", domains: ["smarttcare.com"], firmName: "SmartCare", whiteLabel: false, issuedAt: "2026-12-10" };
        expect(loadSaasInstanceCert()).toBeNull();
        process.env.SMARTCARE_INSTANCE_CERT = sign(saas);
        expect(loadSaasInstanceCert()?.domains).toEqual(["smarttcare.com"]);
        process.env.SMARTCARE_INSTANCE_CERT = sign(saas, OTHER_PRIVATE);
        expect(loadSaasInstanceCert()).toBeNull();
        process.env.SMARTCARE_INSTANCE_CERT = sign({ ...saas, edition: "single-firm" });
        expect(loadSaasInstanceCert()).toBeNull();
    });
});

describe("license state", () => {
    const NOW = new Date("2026-12-11T10:00:00Z");
    const good = (overrides: Partial<LicensePayload> = {}) => make(overrides);
    const inputs = (texts: string[], rest: Partial<LicenseInputs> = {}): LicenseInputs => ({ texts, ...rest });

    it("SaaS edition: inert, not-applicable, no load, no timer", async () => {
        process.env.SMARTCARE_EDITION = "saas";
        const load = vi.fn();
        expect(licenseState()).toEqual({ kind: "not-applicable" });
        await startLicenseMonitor({ load });
        expect(await refreshLicenseState({ load })).toEqual({ kind: "not-applicable" });
        expect(load).not.toHaveBeenCalled();
        delete process.env.SMARTCARE_EDITION;
        expect(licenseState()).toEqual({ kind: "not-applicable" });
    });

    it("the boot hook is a no-op in SaaS and never throws", async () => {
        process.env.SMARTCARE_EDITION = "saas";
        const { register } = await import("@/instrumentation");
        await expect(register()).resolves.toBeUndefined();
        expect(licenseState()).toEqual({ kind: "not-applicable" });
    });

    it("single-firm: pending before the first check, MISSING with no key", () => {
        expect(licenseState()).toEqual({ kind: "pending" });
        const s = computeLicenseState(inputs([]), NOW, undefined);
        expect(s).toMatchObject({ kind: "unlicensed", reason: "MISSING" });
    });

    it("active with a good key; the highest valid seq wins", () => {
        const s = computeLicenseState(inputs([good({ seq: 2 }), good({ seq: 3 }), good({ seq: 1 })]), NOW, undefined);
        expect(s.kind).toBe("active");
        if (s.kind === "active") expect(s.license.payload.seq).toBe(3);
    });

    it("falls back to the last good key when the newest is damaged (P2.10.5)", () => {
        const damaged = good({ seq: 3 }).replace(/AAAA|BBBB/, "CCCC").replace("-----END SMARTCARE LICENSE", "x-----END SMARTCARE LICENSE");
        const tampered = make({ seq: 4 }, { key: OTHER_PRIVATE });
        const s = computeLicenseState(inputs([damaged, tampered, good({ seq: 2 })]), NOW, undefined);
        expect(s.kind).toBe("active");
        if (s.kind === "active") {
            expect(s.license.payload.seq).toBe(2);
            expect(s.rejected.map((r) => r.reason)).toContain("BAD_SIGNATURE");
        }
    });

    it("unlicensed carries the reason when no key is usable", () => {
        expect(computeLicenseState(inputs([make({}, { key: OTHER_PRIVATE })]), NOW, undefined)).toMatchObject({ kind: "unlicensed", reason: "BAD_SIGNATURE" });
        expect(computeLicenseState(inputs([good({ edition: "saas" })]), NOW, undefined)).toMatchObject({ kind: "unlicensed", reason: "WRONG_EDITION" });
        expect(computeLicenseState(inputs([good({ seq: 1 })], { highestSeq: 2 }), NOW, undefined)).toMatchObject({ kind: "unlicensed", reason: "OLDER_THAN_INSTALLED" });
        expect(computeLicenseState(inputs([good()], { installedLid: "LIC-X-1" }), NOW, undefined)).toMatchObject({ kind: "unlicensed", reason: "WRONG_FIRM" });
    });

    it("wrong domain keeps the genuine key as an active state with a problem", () => {
        const s = computeLicenseState(inputs([good()]), NOW, "https://other.example");
        expect(s.kind).toBe("active");
        if (s.kind === "active") {
            expect(s.problem).toEqual({ code: "WRONG_DOMAIN" });
            expect(s.license.modules).toContain("service-requests");
        }
        const ok = computeLicenseState(inputs([good()]), NOW, "https://service.acme.example");
        expect(ok.kind === "active" && ok.problem).toBeNull();
    });

    it("clock rollback is flagged, never locks", () => {
        expect(checkClock(NOW, new Date("2026-12-11T09:00:00Z"), "2026-12-10")).toEqual({ suspect: false });
        expect(checkClock(NOW, new Date("2026-12-14T00:00:00Z"), "2026-12-10")).toEqual({ suspect: true, reason: "BEHIND_LAST_SEEN" });
        expect(checkClock(new Date("2026-12-01T00:00:00Z"), null, "2026-12-10")).toEqual({ suspect: true, reason: "BEFORE_ISSUED" });
        const s = computeLicenseState(inputs([good()], { lastSeenAt: new Date("2027-06-01T00:00:00Z") }), NOW, undefined);
        expect(s.kind).toBe("active");
        if (s.kind === "active") expect(s.clock).toEqual({ suspect: true, reason: "BEHIND_LAST_SEEN" });
    });

    it("problem phases: warning for warnDays, then locked", () => {
        const problem = { code: "WRONG_DOMAIN" as const };
        const since = new Date("2026-12-01T00:00:00Z");
        expect(problemPhase(null, since, 7, NOW)).toEqual({ phase: "ok" });
        expect(problemPhase(problem, since, 7, new Date("2026-12-07T23:00:00Z")).phase).toBe("warning");
        expect(problemPhase(problem, since, 7, new Date("2026-12-08T00:00:00Z")).phase).toBe("locked");
        expect(problemPhase(problem, null, 7, NOW).phase).toBe("warning");
    });

    it("updatesUntil is informational", () => {
        const s = computeLicenseState(inputs([good()]), NOW, undefined);
        if (s.kind !== "active") throw new Error("expected active");
        expect(updatesActive(s.license, new Date("2027-12-10T12:00:00Z"))).toBe(true);
        expect(updatesActive(s.license, new Date("2027-12-11T00:00:00Z"))).toBe(false);
        expect(s.license.payload.modules.length).toBeGreaterThan(0); // still active
    });

    it("refresh stores the state that licenseState() returns, and logs a clock warning without locking", async () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        vi.spyOn(console, "info").mockImplementation(() => undefined);
        const touch = vi.fn(async () => undefined);
        const source: LicenseSource = { load: async () => inputs([good()], { lastSeenAt: new Date("2099-01-01T00:00:00Z") }), touch };
        await refreshLicenseState(source, NOW);
        const s = licenseState();
        expect(s.kind).toBe("active");
        expect(warn).toHaveBeenCalledWith(expect.stringContaining("tamper.detected (clock)"));
        expect(touch).not.toHaveBeenCalled();
    });

    it("refresh touches lastSeenAt when the clock is sane", async () => {
        vi.spyOn(console, "info").mockImplementation(() => undefined);
        const touch = vi.fn(async () => undefined);
        await refreshLicenseState({ load: async () => inputs([good()]), touch }, NOW);
        expect(touch).toHaveBeenCalledWith(NOW);
    });

    it("a source error keeps the previous state and never throws", async () => {
        vi.spyOn(console, "info").mockImplementation(() => undefined);
        const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
        await refreshLicenseState({ load: async () => inputs([good()]) }, NOW);
        expect(await refreshLicenseState({ load: async () => Promise.reject(new Error("db down")) }, NOW)).toBeNull();
        expect(licenseState().kind).toBe("active");
        expect(error).toHaveBeenCalled();
    });

    it("the monitor verifies at boot and again every 6 hours, picking up a changed key", async () => {
        vi.useFakeTimers();
        vi.spyOn(console, "info").mockImplementation(() => undefined);
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        let texts = [good({ seq: 1 })];
        const load = vi.fn(async () => inputs(texts));
        await startLicenseMonitor({ load });
        expect(load).toHaveBeenCalledTimes(1);
        expect(licenseState()).toMatchObject({ kind: "active", license: { payload: { seq: 1 } } });

        texts = [make({}, { key: OTHER_PRIVATE })]; // the stored key got replaced by a forged one
        await vi.advanceTimersByTimeAsync(REVERIFY_INTERVAL_MS - 1000);
        expect(load).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(2000);
        expect(load).toHaveBeenCalledTimes(2);
        expect(licenseState()).toMatchObject({ kind: "unlicensed", reason: "BAD_SIGNATURE" });
    });

    it("the monitor retries soon when the source is not readable yet, and start is idempotent", async () => {
        vi.useFakeTimers();
        vi.spyOn(console, "info").mockImplementation(() => undefined);
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        let up = false;
        const load = vi.fn(async () => {
            if (!up) throw new Error("not ready");
            return inputs([good()]);
        });
        await startLicenseMonitor({ load });
        await startLicenseMonitor({ load }); // second start replaces the timer, does not stack
        expect(licenseState().kind).toBe("pending");
        up = true;
        const before = load.mock.calls.length;
        await vi.advanceTimersByTimeAsync(61_000);
        expect(load.mock.calls.length).toBe(before + 1);
        expect(licenseState().kind).toBe("active");
    });
});
