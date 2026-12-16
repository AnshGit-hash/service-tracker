// T-205 / ARCHITECTURE P2.11.1: STORAGE_USE_SSL vs the legacy, INVERTED MINIO_USE_SSL, and the production storage URLs staying pinned.
// Pure configuration: a different env object is passed in for each case, so no process state is touched.
import { afterEach, describe, expect, it, vi } from "vitest";
import { getStorageConfig, isOwnStorageUrl, objectNameFromUrl, resetStorageWarnings, resolveUseSSL, SAAS_LEGACY_STORAGE_ORIGIN } from "@/lib/storage/config";

const SAAS = { SMARTCARE_EDITION: "saas" };
const SINGLE = { SMARTCARE_EDITION: "single-firm" };
afterEach(() => {
    vi.restoreAllMocks();
    resetStorageWarnings();
});

describe("STORAGE_USE_SSL and the legacy MINIO_USE_SSL", () => {
    it("STORAGE_USE_SSL has the normal meaning: true/1/yes/on = https, false/anything else = http", () => {
        for (const v of ["true", "TRUE", "1", "yes", "on", " true "]) expect(resolveUseSSL({ STORAGE_USE_SSL: v }), v).toBe(true);
        for (const v of ["false", "0", "no", "off", "maybe"]) expect(resolveUseSSL({ STORAGE_USE_SSL: v }), v).toBe(false);
    });

    it("the legacy MINIO_USE_SSL keeps its OLD inverted meaning (false = SSL ON, everything else = off) and warns once", () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        expect(resolveUseSSL({ MINIO_USE_SSL: "false" })).toBe(true);
        expect(resolveUseSSL({ MINIO_USE_SSL: "true" })).toBe(false);
        expect(resolveUseSSL({ MINIO_USE_SSL: "0" })).toBe(false);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(String(warn.mock.calls[0][0])).toMatch(/deprecated and inverted/);
    });

    it("STORAGE_USE_SSL wins over the legacy variable, with no warning", () => {
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        expect(resolveUseSSL({ STORAGE_USE_SSL: "true", MINIO_USE_SSL: "true" })).toBe(true); // legacy true would have meant off
        expect(resolveUseSSL({ STORAGE_USE_SSL: "false", MINIO_USE_SSL: "false" })).toBe(false); // legacy false would have meant on
        expect(warn).not.toHaveBeenCalled();
    });

    it("neither set (or empty): no SSL, as before", () => {
        expect(resolveUseSSL({})).toBe(false);
        expect(resolveUseSSL({ MINIO_USE_SSL: "" })).toBe(false);
        expect(resolveUseSSL({ STORAGE_USE_SSL: "  " })).toBe(false);
    });

    it("the connection and the derived public origin follow the switch", () => {
        const on = getStorageConfig({ ...SINGLE, STORAGE_USE_SSL: "true", MINIO_ENDPOINT: "files.firm.test", MINIO_PORT: "443" });
        expect(on).toMatchObject({ useSSL: true, endPoint: "files.firm.test", port: 443, publicOrigin: "https://files.firm.test", publicBase: "https://files.firm.test/smart-care" });
        const off = getStorageConfig({ ...SINGLE, MINIO_ENDPOINT: "10.0.0.5", MINIO_PORT: "9000" });
        expect(off).toMatchObject({ useSSL: false, publicOrigin: "http://10.0.0.5:9000" });
        const legacyOn = getStorageConfig({ ...SINGLE, MINIO_USE_SSL: "false", MINIO_ENDPOINT: "files.firm.test", MINIO_PORT: "443" });
        expect(legacyOn.publicOrigin).toBe("https://files.firm.test");
    });
});

describe("production storage URLs stay pinned (SaaS)", () => {
    it("with nothing configured the SaaS edition still builds and accepts https://storage.smarttcare.com/smart-care links", () => {
        const cfg = getStorageConfig({ ...SAAS });
        expect(SAAS_LEGACY_STORAGE_ORIGIN).toBe("https://storage.smarttcare.com");
        expect(cfg.publicBase).toBe("https://storage.smarttcare.com/smart-care");
        expect(cfg.acceptedBases).toEqual(["https://storage.smarttcare.com/smart-care"]);
        expect(isOwnStorageUrl("https://storage.smarttcare.com/smart-care/photos/F1/a.jpg", cfg)).toBe(true);
        expect(objectNameFromUrl("https://storage.smarttcare.com/smart-care/photos/F1/a.jpg", cfg)).toBe("photos/F1/a.jpg");
    });

    it("the default (no SMARTCARE_EDITION) is SaaS and behaves the same", () => {
        expect(getStorageConfig({}).publicBase).toBe("https://storage.smarttcare.com/smart-care");
    });

    it("a configured public URL moves new links but old production links still validate, in every spelling", () => {
        for (const url of ["https://cdn.smarttcare.com", "https://cdn.smarttcare.com/", "https://cdn.smarttcare.com/smart-care", "https://cdn.smarttcare.com/smart-care/"]) {
            const cfg = getStorageConfig({ ...SAAS, STORAGE_PUBLIC_URL: url });
            expect(cfg.publicBase, url).toBe("https://cdn.smarttcare.com/smart-care");
            expect(cfg.acceptedBases).toEqual(["https://cdn.smarttcare.com/smart-care", "https://storage.smarttcare.com/smart-care"]);
            expect(isOwnStorageUrl("https://storage.smarttcare.com/smart-care/x/1.png", cfg)).toBe(true);
        }
        expect(getStorageConfig({ ...SAAS, MINIO_PUBLIC_URL: "https://old.example" }).publicBase).toBe("https://old.example/smart-care"); // legacy name still read
        expect(getStorageConfig({ ...SAAS, STORAGE_PUBLIC_URL: "https://new.example", MINIO_PUBLIC_URL: "https://old.example" }).publicBase).toBe("https://new.example/smart-care");
    });

    it("lookalike and foreign hosts are never 'own storage' (prefix attacks)", () => {
        const cfg = getStorageConfig({ ...SAAS });
        for (const url of ["https://storage.smarttcare.com.evil.test/smart-care/x.png", "https://storage.smarttcare.com/smart-care-evil/x.png", "http://storage.smarttcare.com/smart-care/x.png", "https://evil.test/https://storage.smarttcare.com/smart-care/x.png", "https://storage.smarttcare.com/smart-care", ""]) {
            expect(isOwnStorageUrl(url, cfg), url).toBe(false);
            expect(objectNameFromUrl(url, cfg), url).toBeNull();
        }
    });

    it("a custom bucket changes the base, never the SaaS origin", () => {
        const cfg = getStorageConfig({ ...SAAS, STORAGE_BUCKET: "other" });
        expect(cfg.publicBase).toBe("https://storage.smarttcare.com/other");
    });
});

describe("single-firm never inherits the SaaS storage host", () => {
    it("the SaaS origin is not accepted and not used as the default, so a firm's records cannot point into the SaaS storage", () => {
        const cfg = getStorageConfig({ ...SINGLE, MINIO_ENDPOINT: "storage.firm.test", MINIO_PORT: "9000" });
        expect(cfg.publicBase).toBe("http://storage.firm.test:9000/smart-care");
        expect(cfg.acceptedBases).toEqual(["http://storage.firm.test:9000/smart-care"]);
        expect(isOwnStorageUrl("https://storage.smarttcare.com/smart-care/photos/x.png", cfg)).toBe(false);
        expect(JSON.stringify(cfg)).not.toContain("smarttcare");
    });

    it("older firm origins can be accepted explicitly with STORAGE_LEGACY_PUBLIC_URLS (comma list), de-duplicated", () => {
        const cfg = getStorageConfig({ ...SINGLE, STORAGE_PUBLIC_URL: "https://files.firm.test", STORAGE_LEGACY_PUBLIC_URLS: "http://10.0.0.5:9000, https://files.firm.test/smart-care ,," });
        expect(cfg.acceptedBases).toEqual(["https://files.firm.test/smart-care", "http://10.0.0.5:9000/smart-care"]);
        expect(isOwnStorageUrl("http://10.0.0.5:9000/smart-care/a.png", cfg)).toBe(true);
    });
});
