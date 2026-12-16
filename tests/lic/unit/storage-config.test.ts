import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { brand } from "@/lib/branding";
import {
    getStorageConfig, isOwnStorageUrl, objectNameFromUrl, resetStorageWarnings, resolveUseSSL, SAAS_LEGACY_STORAGE_ORIGIN, storageUrlBases,
} from "@/lib/storage/config";
import { TALLY_SETUP_NEEDED_CODE } from "@/lib/tally-mongodb";
import { assertOnsiteUploadUrl, validateVisitPhotos } from "@/lib/utils/on-site-visit";
import { createMasterAdmin, isLocalTarget, parseArgs, validateInput } from "../../../scripts/create-master-admin";
import { getDb, resetAll } from "../../ws/helpers";

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
    resetStorageWarnings();
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => warn.mockRestore());

describe("STORAGE_USE_SSL / MINIO_USE_SSL", () => {
    it("STORAGE_USE_SSL has normal meaning and logs nothing", () => {
        expect(resolveUseSSL({ STORAGE_USE_SSL: "true" })).toBe(true);
        expect(resolveUseSSL({ STORAGE_USE_SSL: "false" })).toBe(false);
        expect(warn).not.toHaveBeenCalled();
    });
    it("only MINIO_USE_SSL: old inverted meaning, one deprecation warning", () => {
        expect(resolveUseSSL({ MINIO_USE_SSL: "false" })).toBe(true);
        expect(resolveUseSSL({ MINIO_USE_SSL: "true" })).toBe(false);
        expect(resolveUseSSL({ MINIO_USE_SSL: "false" })).toBe(true);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(String(warn.mock.calls[0][0])).toContain("STORAGE_USE_SSL");
    });
    it("both set: STORAGE_USE_SSL wins, MINIO_USE_SSL is ignored", () => {
        expect(resolveUseSSL({ STORAGE_USE_SSL: "false", MINIO_USE_SSL: "false" })).toBe(false);
        expect(resolveUseSSL({ STORAGE_USE_SSL: "true", MINIO_USE_SSL: "true" })).toBe(true);
        expect(warn).not.toHaveBeenCalled();
    });
    it("neither set: no SSL, no warning", () => {
        expect(resolveUseSSL({})).toBe(false);
        expect(warn).not.toHaveBeenCalled();
    });
});

describe("production URLs are pinned (SaaS edition, today's env)", () => {
    const production = { MINIO_ENDPOINT: "minio", MINIO_PORT: "9000", MINIO_USE_SSL: "false", MINIO_PUBLIC_URL: "https://storage.smarttcare.com" };
    it("with MINIO_PUBLIC_URL set, as production has it", () => {
        const config = getStorageConfig(production);
        expect(config.useSSL).toBe(true);
        expect(config.bucket).toBe("smart-care");
        expect(config.publicBase).toBe("https://storage.smarttcare.com/smart-care");
        expect(config.acceptedBases).toEqual(["https://storage.smarttcare.com/smart-care"]);
        expect(`${config.publicBase}/onsite/1-a.jpg`).toBe("https://storage.smarttcare.com/smart-care/onsite/1-a.jpg");
    });
    it("with no public URL env at all (the old upload.service constant)", () => {
        expect(getStorageConfig({}).publicBase).toBe(`${SAAS_LEGACY_STORAGE_ORIGIN}/smart-care`);
        expect(SAAS_LEGACY_STORAGE_ORIGIN).toBe("https://storage.smarttcare.com");
    });
    it("stored links keep validating and deleting", () => {
        const config = getStorageConfig(production);
        const url = "https://storage.smarttcare.com/smart-care/onsite/9/x.jpg";
        expect(isOwnStorageUrl(url, config)).toBe(true);
        expect(objectNameFromUrl(url, config)).toBe("onsite/9/x.jpg");
        expect(isOwnStorageUrl("https://evil.example/smart-care/onsite/x.jpg", config)).toBe(false);
    });
});

describe("a second install", () => {
    const own = { SMARTCARE_EDITION: "single-firm", STORAGE_PUBLIC_URL: "https://files.acme.example/", STORAGE_USE_SSL: "true" };
    it("uses its own host and never the SaaS one", () => {
        const config = getStorageConfig(own);
        expect(config.publicBase).toBe("https://files.acme.example/smart-care");
        expect(config.acceptedBases).toEqual(["https://files.acme.example/smart-care"]);
        expect(isOwnStorageUrl("https://storage.smarttcare.com/smart-care/onsite/x.jpg", config)).toBe(false);
    });
    it("derives the public base from the endpoint when none is set", () => {
        const config = getStorageConfig({ SMARTCARE_EDITION: "single-firm", MINIO_ENDPOINT: "minio", MINIO_PORT: "9000" });
        expect(config.publicBase).toBe("http://minio:9000/smart-care");
    });
    it("STORAGE_BUCKET and STORAGE_LEGACY_PUBLIC_URLS are honoured", () => {
        const config = getStorageConfig({ ...own, STORAGE_BUCKET: "acme", STORAGE_LEGACY_PUBLIC_URLS: " https://old.acme.example , https://older.example/acme/ ," });
        expect(config.acceptedBases).toEqual(["https://files.acme.example/acme", "https://old.acme.example/acme", "https://older.example/acme"]);
        expect(isOwnStorageUrl("https://old.acme.example/acme/onsite/a.jpg", config)).toBe(true);
    });
    it("SaaS: STORAGE_PUBLIC_URL moves new links but old SaaS links still validate", () => {
        const config = getStorageConfig({ STORAGE_PUBLIC_URL: "https://cdn.example" });
        expect(config.publicBase).toBe("https://cdn.example/smart-care");
        expect(isOwnStorageUrl("https://storage.smarttcare.com/smart-care/onsite/a.jpg", config)).toBe(true);
    });
});

describe("on-site photo and proof checks", () => {
    const bases = getStorageConfig({ SMARTCARE_EDITION: "single-firm", STORAGE_PUBLIC_URL: "https://files.acme.example", STORAGE_LEGACY_PUBLIC_URLS: "https://storage.smarttcare.com" }).acceptedBases;
    it("accept the configured base and a legacy base, reject others and other folders", () => {
        expect(assertOnsiteUploadUrl("https://files.acme.example/smart-care/onsite/a.jpg", bases)).toContain("acme");
        expect(assertOnsiteUploadUrl("https://storage.smarttcare.com/smart-care/onsite/a.jpg", bases)).toContain("smarttcare");
        expect(() => assertOnsiteUploadUrl("https://evil.example/smart-care/onsite/a.jpg", bases)).toThrow(/not uploaded/);
        expect(() => assertOnsiteUploadUrl("https://files.acme.example/smart-care/bills/a.jpg", bases)).toThrow(/not uploaded/);
    });
    it("still accept a single string base", () => {
        expect(() => assertOnsiteUploadUrl("https://h/smart-care/onsite/a.jpg", "https://h/smart-care")).not.toThrow();
    });
    it("visit photos accept legacy links", () => {
        const photos = ["serial", "product", "issue"].map((kind) => ({ kind, url: `https://storage.smarttcare.com/smart-care/onsite/${kind}.jpg` }));
        expect(validateVisitPhotos(photos, bases)).toHaveLength(3);
    });
    it("the default config in the SaaS test environment accepts the SaaS link", () => {
        expect(storageUrlBases()).toContain("https://storage.smarttcare.com/smart-care");
    });
});

describe("Tally is lazy", () => {
    const saved = { uri: process.env.MONGODB_TALLY_URI, db: process.env.MONGODB_TALLY_DB };
    afterEach(() => {
        if (saved.uri === undefined) delete process.env.MONGODB_TALLY_URI; else process.env.MONGODB_TALLY_URI = saved.uri;
        if (saved.db === undefined) delete process.env.MONGODB_TALLY_DB; else process.env.MONGODB_TALLY_DB = saved.db;
    });
    it("importing needs no env; connecting without it gives a coded error", async () => {
        delete process.env.MONGODB_TALLY_URI;
        delete process.env.MONGODB_TALLY_DB;
        vi.resetModules();
        const mod = await import("@/lib/tally-mongodb");
        const error = await mod.connectToTallyDatabase().catch((e) => e);
        expect(error).toBeInstanceOf(mod.TallyNotConfiguredError);
        expect(error.code).toBe(TALLY_SETUP_NEEDED_CODE);
        expect(error.message).toMatch(/^Setup needed/);
        expect(mod.tallySetupNeededBody(error)).toEqual({ error: error.message, code: "TALLY_SETUP_NEEDED" });
    });
    it("a missing database name is also Setup needed", async () => {
        process.env.MONGODB_TALLY_URI = "mongodb://127.0.0.1:1/";
        delete process.env.MONGODB_TALLY_DB;
        vi.resetModules();
        const mod = await import("@/lib/tally-mongodb");
        await expect(mod.connectToTallyDatabase()).rejects.toBeInstanceOf(mod.TallyNotConfiguredError);
    });
});

describe("brand()", () => {
    it("SaaS (default) is the fixed platform brand whatever is passed", () => {
        const expected = { edition: "saas", name: "Smart Care", logoUrl: "/logo.png", poweredBy: "Powered by Smart Care" };
        expect(brand({}, "saas")).toEqual(expected);
        expect(brand({ firmName: "Acme", firmLogoUrl: "/x.png", whiteLabel: true }, "saas")).toEqual(expected);
    });
    it("single-firm shows the firm and its logo; Powered by only goes with whiteLabel", () => {
        const env = "single-firm" as const;
        expect(brand({ firmName: " Acme ", firmLogoUrl: "https://x/logo.png" }, env)).toEqual({ edition: "single-firm", name: "Acme", logoUrl: "https://x/logo.png", poweredBy: "Powered by Smart Care" });
        expect(brand({ firmName: "Acme", whiteLabel: true }, env).poweredBy).toBeNull();
        expect(brand({}, env).name).toBe("Smart Care");
    });
});

describe("scripts/create-master-admin", () => {
    it("treats only loopback targets as local", () => {
        expect(isLocalTarget("mongodb://127.0.0.1:27019/?replicaSet=rs0")).toBe(true);
        expect(isLocalTarget("mongodb://user:pw@localhost/db")).toBe(true);
        expect(isLocalTarget("mongodb://[::1]:27017")).toBe(true);
        expect(isLocalTarget("mongodb://127.0.0.1,db.example.com/x")).toBe(false);
        expect(isLocalTarget("mongodb://db.example.com:27017")).toBe(false);
        expect(isLocalTarget("mongodb+srv://127.0.0.1/x")).toBe(false);
    });
    it("has no password option", () => {
        expect(() => parseArgs(["--password", "x"])).toThrow(/Unknown option/);
        expect(parseArgs(["--db", "d", "--another"])).toMatchObject({ db: "d", another: true });
    });
    it("validates its input", () => {
        const ok = { name: "Raj", email: "raj@x.test", phone: "9876543210", password: "longenough1" };
        expect(validateInput(ok).email).toBe("raj@x.test");
        expect(() => validateInput({ ...ok, password: "short" })).toThrow(/at least/);
        expect(() => validateInput({ ...ok, email: "nope" })).toThrow(/email/);
    });
    it("creates the first master admin on an empty database, then refuses a second", async () => {
        await resetAll();
        const db = await getDb();
        const input = validateInput({ name: "Raj", email: "raj@x.test", phone: "9876543210", password: "longenough1" });
        const id = await createMasterAdmin(db, input, { another: false });
        const doc = await db.collection("users").findOne({ role: "masterAdmin" });
        expect(String(doc?._id)).toBe(id);
        expect(doc).toMatchObject({ status: "active", firmId: null, email: "raj@x.test" });
        expect(doc?.password).not.toBe("longenough1");
        expect((await import("bcrypt")).default.compareSync("longenough1", doc!.password)).toBe(true);
        await expect(createMasterAdmin(db, input, { another: false })).rejects.toThrow(/already exists/);
        await expect(createMasterAdmin(db, input, { another: true })).rejects.toThrow(/email or phone/);
        expect(await db.collection("users").countDocuments()).toBe(1);
    });
});
