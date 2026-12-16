// R3 wave A, QA re-verification after the fix round: H1 customer rule, M3 --undo, L5-L8, M1/M6 migrations, connect-qr https, pre-RMA.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import bcrypt from "bcryptjs";
import { MongoClient, ObjectId, type Db } from "mongodb";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { exportFirm, importFirm, ObjectMissing, parseFirmId, TransferRefused, undoImport, type TargetStorage } from "@/lib/services/firmTransfer.service";
import { getStorageConfig } from "@/lib/storage/config";
import { runMigrations } from "@/lib/migrations/runner";
import { migrateAtBoot, runBootMigrations } from "@/lib/migrations";
import { MigrationError, type Migration } from "@/lib/migrations/types";
import * as connectQr from "@/app/api/firm-admin/connect-qr/route";
import * as preRma from "@/app/api/customer/pre-service-requests/route";
import { getDb } from "../../../ws/helpers";
import { as, envBegin, envEnd, seedInstall, type RouteModule } from "./world";

const URI = process.env.WS_TEST_MONGODB_URI ?? "mongodb://127.0.0.1:27019/?replicaSet=rs0";
const SRC = `${process.env.WS_TEST_MONGODB_DB ?? "r3qd_test"}`.replace(/_test$/, "") + "_src_test";
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)(:|\/)/.test(URI) || URI.includes(":27018")) throw new Error("needs the local test replica set (never 27018)");

class MemoryStorage implements TargetStorage {
    objects = new Map<string, Buffer>();
    async stat(name: string) { const b = this.objects.get(name); if (!b) throw new ObjectMissing(name); return { size: b.length, contentType: "image/jpeg" }; }
    async read(name: string) { const b = this.objects.get(name); if (!b) throw new ObjectMissing(name); return Readable.from([b]); }
    async write(name: string, body: Readable) { const c: Buffer[] = []; for await (const x of body) c.push(Buffer.from(x)); this.objects.set(name, Buffer.concat(c)); }
    async remove(name: string) { this.objects.delete(name); }
}

let client: MongoClient;
let src: Db;
let dst: Db;
let acceptedBases: string[] = [];
let publicBase = "";
const NEW_BASE = "https://files.lifetime.test/smart-care";
const dirs: string[] = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "r3f-")); dirs.push(d); return d; };
const sourceStorage = new MemoryStorage();
let targetStorage = new MemoryStorage();

interface Seed { firm: ObjectId; other: ObjectId; referenced: ObjectId; contactOnly: ObjectId; referencedByOtherOnly: ObjectId }

async function seedSaas(): Promise<Seed> {
    const firm = new ObjectId(), other = new ObjectId();
    const fid = firm.toString();
    await src.collection("firms").insertMany([{ _id: firm, name: "Acme Cooling", type: "distributor", address: "12 Road", logoUrl: `${publicBase}/logos/${fid}/logo.png` }, { _id: other, name: "Rival", type: "distributor" }]);
    const hash = await bcrypt.hash("Staff-pass-12345", 4);
    const referenced = new ObjectId(), contactOnly = new ObjectId(), referencedByOtherOnly = new ObjectId();
    const cust = (id: ObjectId, phone: string, name: string) => ({ _id: id, firmId: null, role: "customer", name, email: `${name.toLowerCase().replace(/\W/g, "")}@x.test`, phone, status: "active", createdAt: new Date("2026-01-02T03:04:05Z"), password: hash, address: "SECRET ADDRESS", area: "SECRET AREA", pincode: "560001", fcmToken: "tok", pendingOtp: { code: "1" }, kycNote: "SECRET-NOTE" });
    await src.collection("users").insertMany([
        { _id: new ObjectId(), firmId: firm, role: "firmAdmin", name: "A Admin", email: "admin@acme.test", phone: "9811100001", status: "active", password: hash },
        cust(referenced, "9876500011", "Referenced Rita"),
        cust(contactOnly, "9876500012", "Contact Only Carl"),
        cust(referencedByOtherOnly, "9876500013", "Other Firm Olga"),
    ]);
    // every one of the three is a contact of the firm, only one is referenced by the firm's own records
    await src.collection("contacts").insertMany([
        { firmId: firm, name: "r", phone: "9876500011" }, { firmId: firm, name: "c", phone: "9876500012" }, { firmId: firm, name: "o", phone: "9876500013" },
        { firmId: other, name: "o", phone: "9876500013" },
    ]);
    const photo = `photos/${fid}/p1.jpg`;
    sourceStorage.objects.set(photo, Buffer.from("photo"));
    await src.collection("serviceRequests").insertOne({ firmId: firm, rmaNumber: "A-1", photoUrl: `${publicBase}/${photo}` });
    await src.collection("preServiceRequests").insertMany([
        { firmId: firm, customerUserId: referenced, code: "P1" },
        { firmId: other, customerUserId: referencedByOtherOnly, code: "P2" },
    ]);
    await src.collection("products").insertOne({ firmId: firm, name: "Split AC" });
    await src.collection("counters").insertOne({ _id: `rma:${fid}:2026` as never, sequenceValue: 5 });
    return { firm, other, referenced, contactOnly, referencedByOtherOnly };
}

async function freshInstall() {
    const inst = await seedInstall();
    await dst.collection("users").deleteMany({ _id: { $in: [inst.admin.id, inst.employee.id, inst.otherFirmAdmin.id] } });
    await dst.collection("firms").deleteOne({ _id: inst.otherFirmId });
    return inst;
}
const exportTo = (seed: Seed, outDir: string | null, firmId = seed.firm.toString()) => exportFirm({ db: src, storage: sourceStorage, firmId, outDir, storageBases: acceptedBases });
const imp = (dir: string, extra: Partial<Parameters<typeof importFirm>[0]> = {}, db: Db = dst) =>
    importFirm({ db, expectedDb: db.databaseName, storage: targetStorage, dir, targetBase: NEW_BASE, execute: true, edition: "single-firm", ...extra });
/** Every collection that holds data, as text; bookkeeping collections of the importer are listed separately. */
const BOOK = new Set(["firmImports", "firmImportLog", "firmImportsLog"]);
const dump = async (db: Db, withBook = false) => JSON.stringify(await Promise.all((await db.listCollections().toArray()).filter((c) => withBook || !BOOK.has(c.name)).map(async (c) => [c.name, await db.collection(c.name).find({}).sort({ _id: 1 }).toArray()]).map(async (p) => { const [n, d] = await p; return (d as unknown[]).length ? [n, d] : null; })));

beforeAll(async () => {
    client = await MongoClient.connect(URI);
    src = client.db(SRC);
    dst = await getDb();
    envBegin();
    ({ acceptedBases, publicBase } = getStorageConfig());
});
afterAll(async () => { envEnd(); await src.dropDatabase(); await client.close(); for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
beforeEach(async () => { await src.dropDatabase(); sourceStorage.objects.clear(); targetStorage = new MemoryStorage(); });
afterEach(() => vi.restoreAllMocks());

describe("H1: customers", () => {
    it("a contact-phone customer nobody references is NOT exported, in the manifest, the data file or the target; a referenced one is, allow-listed fields only", async () => {
        const seed = await seedSaas();
        const out = tmp();
        const { manifest } = await exportTo(seed, out);
        expect(manifest.collections.customers).toBe(1);
        const raw = readFileSync(join(out, "data", "customers.jsonl"), "utf8");
        for (const leak of ["Contact Only Carl", "Other Firm Olga", "SECRET ADDRESS", "SECRET AREA", "560001", "SECRET-NOTE", "tok", "password", "9876500012", "9876500013"]) expect(raw, leak).not.toContain(leak);
        await freshInstall();
        await imp(out);
        const rows = await dst.collection("users").find({ role: "customer" }).toArray();
        expect(rows.map((r) => String(r._id))).toEqual([String(seed.referenced)]);
        expect(Object.keys(rows[0]).sort()).toEqual(["_id", "createdAt", "email", "firmId", "name", "phone", "role", "status"]);
        expect(rows[0].firmId).toBeNull();
        expect(rows[0].password).toBeUndefined();
        expect(JSON.stringify(await dst.collection("users").find({}).toArray())).not.toMatch(/Carl|Olga|SECRET|560001/);
    });

    it("zero references means zero customers (and the import still passes its count check)", async () => {
        const seed = await seedSaas();
        await src.collection("preServiceRequests").deleteMany({});
        const out = tmp();
        const { manifest } = await exportTo(seed, out);
        expect(manifest.collections.customers).toBe(0);
        await freshInstall();
        const report = await imp(out);
        expect(report.rows.every((r) => r.ok)).toBe(true);
        expect(await dst.collection("users").countDocuments({ role: "customer" })).toBe(0);
    });
});

describe("M3: --undo", () => {
    /** Wraps the target so one call never answers (a killed process): the real write happens first when `applyThenHang` is set. */
    function killingDb(real: Db, hangOn: { collection: string; method: string; applyThenHang?: boolean }): Db {
        return new Proxy(real, {
            get(target, prop, receiver) {
                if (prop !== "collection") { const v = Reflect.get(target, prop, receiver); return typeof v === "function" ? v.bind(target) : v; }
                return (name: string) => {
                    const col = target.collection(name);
                    if (name !== hangOn.collection) return col;
                    return new Proxy(col, {
                        get(c, m) {
                            const v = (c as never as Record<string, unknown>)[m as string];
                            if (m !== hangOn.method || typeof v !== "function") return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(c) : v;
                            return async (...args: unknown[]) => { if (hangOn.applyThenHang) await (v as (...a: unknown[]) => unknown).apply(c, args); return new Promise(() => undefined); };
                        },
                    });
                };
            },
        }) as Db;
    }
    const importRecord = async () => (await dst.collection("firmImports").find({}).toArray())[0];

    it("kill mid-way (files copied, staff and contacts in, serviceRequests insert never answers): undo restores a fresh install, a re-import works", async () => {
        const seed = await seedSaas();
        const out = tmp();
        await exportTo(seed, out);
        const inst = await freshInstall();
        const fresh = await dump(dst);
        void imp(out, {}, killingDb(dst, { collection: "serviceRequests", method: "insertMany" })).catch(() => undefined); // never settles
        const deadline = Date.now() + 15_000;
        while (Date.now() < deadline && !(await dst.collection("contacts").countDocuments({}) && (await importRecord())?.status === "running")) await new Promise((r) => setTimeout(r, 50));
        const rec = await importRecord();
        expect(rec.status).toBe("running");
        expect(await dst.collection("contacts").countDocuments({})).toBe(3);
        expect(targetStorage.objects.size).toBe(1);
        expect(await dump(dst)).not.toBe(fresh);
        // a second import while one is unfinished is refused, and says how to undo
        await expect(imp(out)).rejects.toThrow(/did not finish|--undo|not empty|already has/);
        // dry run counts, writes nothing
        const dry = await undoImport({ forceUndo: true, db: dst, expectedDb: dst.databaseName, storage: targetStorage, importId: String(rec._id), execute: false });
        expect(dry.executed).toBe(false);
        expect(dry.documents).toBeGreaterThan(0);
        expect(dry.files).toBe(1);
        expect((await importRecord()).status).toBe("running");
        // wrong db, junk id, unknown id: refused
        await expect(undoImport({ forceUndo: true, db: dst, expectedDb: "other_test", storage: targetStorage, importId: String(rec._id), execute: true })).rejects.toBeInstanceOf(TransferRefused);
        await expect(undoImport({ forceUndo: true, db: dst, expectedDb: dst.databaseName, storage: targetStorage, importId: "nope", execute: true })).rejects.toBeInstanceOf(TransferRefused);
        await expect(undoImport({ forceUndo: true, db: dst, expectedDb: dst.databaseName, storage: targetStorage, importId: new ObjectId().toString(), execute: true })).rejects.toBeInstanceOf(TransferRefused);
        const done = await undoImport({ forceUndo: true, db: dst, expectedDb: dst.databaseName, storage: targetStorage, importId: String(rec._id), execute: true });
        expect(done.executed).toBe(true);
        expect(await dump(dst)).toBe(fresh); // byte-identical data, owner and wizard firm untouched
        expect(targetStorage.objects.size).toBe(0);
        expect(await dst.collection("firmImports").countDocuments({})).toBe(0);
        expect(inst.firmId).toBeTruthy();
        const again = await imp(out);
        expect(again.rows.every((r) => r.ok)).toBe(true);
        expect(await dst.collection("serviceRequests").countDocuments({})).toBe(1);
    });

    it("kill after the firm patch was applied but not acknowledged: undo also removes the firm fields it filled", async () => {
        const seed = await seedSaas();
        const out = tmp();
        await exportTo(seed, out);
        await freshInstall();
        const fresh = await dump(dst);
        void imp(out, {}, killingDb(dst, { collection: "firms", method: "updateOne", applyThenHang: true })).catch(() => undefined);
        const deadline = Date.now() + 15_000;
        while (Date.now() < deadline && !(Object.keys((await importRecord())?.firmSet ?? {}).length > 0)) await new Promise((r) => setTimeout(r, 50));
        expect((await importRecord()).status).toBe("running");
        expect(await dump(dst)).not.toBe(fresh);
        await undoImport({ forceUndo: true, db: dst, expectedDb: dst.databaseName, storage: targetStorage, importId: String((await importRecord())._id), execute: true });
        expect(await dump(dst)).toBe(fresh);
    });

    it("a finished import cannot be undone; the data stays", async () => {
        const seed = await seedSaas();
        const out = tmp();
        await exportTo(seed, out);
        await freshInstall();
        const report = await imp(out);
        const after = await dump(dst);
        await expect(undoImport({ forceUndo: true, db: dst, expectedDb: dst.databaseName, storage: targetStorage, importId: report.importId!, execute: true })).rejects.toThrow(/finished/);
        expect(await dump(dst)).toBe(after);
    });

    it("two imports started together: never both succeed, no duplicates, no half state, no running record, and a retry then works", async () => {
        const seed = await seedSaas();
        const out = tmp();
        const { manifest } = await exportTo(seed, out);
        await freshInstall();
        const fresh = await dump(dst);
        const results = await Promise.allSettled([imp(out), imp(out)]);
        const ok = results.filter((r) => r.status === "fulfilled").length;
        expect(ok).toBeLessThanOrEqual(1);
        expect(await dst.collection("firmImports").countDocuments({ status: "running" })).toBe(0);
        const contacts = await dst.collection("contacts").countDocuments({});
        if (ok === 1) expect(contacts).toBe(manifest.collections.contacts);
        else expect(await dump(dst), "both failed: the target must be back to fresh").toBe(fresh);
        if (ok === 0) expect((await imp(out)).rows.every((r) => r.ok)).toBe(true);
        console.log(`QA-NOTE concurrent imports: ${ok} succeeded of 2`);
    });
});

describe("L5, L6, L7, L8", () => {
    it("L5: --force never lifts the edition check, and with no installState.setup.firmId the oldest firm is NOT used", async () => {
        const seed = await seedSaas();
        const out = tmp();
        await exportTo(seed, out);
        await freshInstall();
        const before = await dump(dst);
        await expect(imp(out, { edition: "saas", force: true })).rejects.toThrow(/single-firm/);
        await dst.collection("installState").updateOne({ _id: "install" as never }, { $unset: { setup: "" } });
        const mid = await dump(dst);
        await expect(imp(out, { force: true })).rejects.toThrow(/no firm yet|wizard/i);
        expect(await dump(dst)).toBe(mid);
        expect(before).not.toBe("");
    });

    it("L6: a changed firm.json or files.json (or a file key naming another firm's folder) is refused before anything is written", async () => {
        const seed = await seedSaas();
        const out = tmp();
        await exportTo(seed, out);
        await freshInstall();
        const fresh = await dump(dst);
        const firmPath = join(out, "firm.json");
        const original = readFileSync(firmPath, "utf8");
        writeFileSync(firmPath, original.replace("Acme Cooling", "Evil Corp"));
        await expect(imp(out)).rejects.toBeInstanceOf(TransferRefused);
        writeFileSync(firmPath, original);
        const filesPath = join(out, "files.json");
        const files = JSON.parse(readFileSync(filesPath, "utf8"));
        files.push({ key: `photos/${new ObjectId()}/x.jpg`, included: true, bytes: 1, sha256: "00" });
        writeFileSync(filesPath, JSON.stringify(files));
        await expect(imp(out)).rejects.toBeInstanceOf(TransferRefused);
        expect(await dump(dst)).toBe(fresh);
        expect(targetStorage.objects.size).toBe(0);
    });

    it("L7: upper-case ids are normalised (counters and files still carried), 12-character and junk ids refused", async () => {
        const seed = await seedSaas();
        expect(parseFirmId(seed.firm.toString().toUpperCase())).toBe(seed.firm.toString());
        for (const bad of ["abcdefghijkl", "", "zz".repeat(12), 123, null, undefined, `${seed.firm.toString()}0`]) expect(() => parseFirmId(bad), String(bad)).toThrow();
        const upper = await exportTo(seed, null, seed.firm.toString().toUpperCase());
        const lower = await exportTo(seed, null);
        expect(upper.manifest.collections.counters).toBe(1);
        expect(upper.manifest.collections).toEqual(lower.manifest.collections);
        expect(upper.manifest.files).toEqual(lower.manifest.files);
        expect(upper.manifest.source.firmId).toBe(seed.firm.toString());
    });

    it("L8: staff and products beyond the license limits are refused (nothing written); within limits or with over-limits it imports", async () => {
        const seed = await seedSaas();
        for (let i = 0; i < 3; i++) await src.collection("users").insertOne({ firmId: seed.firm, role: "employee", name: `E${i}`, email: `e${i}@acme.test`, phone: `98111000${10 + i}`, status: "active", password: "h" });
        await src.collection("products").insertMany([{ firmId: seed.firm, name: "P2" }, { firmId: seed.firm, name: "P3" }]);
        const out = tmp();
        await exportTo(seed, out);
        await freshInstall();
        const fresh = await dump(dst);
        await expect(imp(out, { limits: { employees: 2, engineers: null, products: null, branches: null } })).rejects.toThrow(/allows 2 employees/);
        await expect(imp(out, { limits: { employees: null, engineers: null, products: 1, branches: null } })).rejects.toThrow(/allows 1 products/);
        expect(await dump(dst)).toBe(fresh);
        const ok = await imp(out, { limits: { employees: 3, engineers: 0, products: 3, branches: 0 } });
        expect(ok.rows.every((r) => r.ok)).toBe(true);
    });
});

describe("M1 and M6: migrations", () => {
    const quiet = { log: () => undefined };
    const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

    it("M1: an unreachable database is retried with a log, then the boot proceeds; never reachable gives a clear log WITHOUT the restore advice", async () => {
        const mongo = await import("@/lib/mongodb");
        const real = mongo.connectToDatabase;
        let calls = 0;
        const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        vi.spyOn(console, "log").mockImplementation(() => undefined);
        const spy = vi.spyOn(mongo, "connectToDatabase").mockImplementation(async () => { calls++; if (calls <= 2) throw new Error("connect ECONNREFUSED"); return real(); });
        const result = await runBootMigrations({ waitMs: 10_000, pauseMs: 20 });
        expect(calls).toBe(3);
        expect(result.applied.length + result.alreadyApplied.length).toBeGreaterThan(0);
        expect(warn.mock.calls.flat().join("\n")).toMatch(/not reachable yet/);
        spy.mockImplementation(async () => { throw new Error("connect ECONNREFUSED"); });
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const exit = vi.fn((c: number) => { throw new Error(`exit:${c}`); });
        await expect(migrateAtBoot(() => runBootMigrations({ waitMs: 200, pauseMs: 20 }), exit as never)).rejects.toThrow("exit:1");
        const text = errors.mock.calls.flat().join("\n");
        expect(text).toMatch(/STARTUP STOPPED/);
        expect(text).toMatch(/not reachable/);
        expect(text).not.toMatch(/smartcare restore|partly upgraded/);
    });

    it("M1: a step that really failed still gets the restore advice", async () => {
        const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const exit = vi.fn((c: number) => { throw new Error(`exit:${c}`); });
        await expect(migrateAtBoot(async () => { throw new MigrationError("Migration 0002-x failed: nope", "0002-x"); }, exit as never)).rejects.toThrow("exit:1");
        expect(errors.mock.calls.flat().join("\n")).toMatch(/smartcare restore/);
    });

    it("M6: a step three times longer than the lease keeps its lock (heartbeat): a second instance waits and never runs it", async () => {
        const db = await getDb();
        await db.collection("migrationLock").deleteMany({});
        await db.collection("schemaMigrations").deleteMany({});
        let running = 0, max = 0, runs = 0;
        const steps: Migration[] = [{ id: "0001-slow", description: "slow", up: async () => { runs++; running++; max = Math.max(max, running); await delay(900); running--; } }];
        const opts = { appVersion: "t", leaseMs: 300, pollMs: 25, ...quiet };
        await Promise.all([runMigrations(db, steps, opts), delay(60).then(() => runMigrations(db, steps, opts))]);
        expect(runs).toBe(1);
        expect(max).toBe(1);
        expect(await db.collection("migrationLock").countDocuments({})).toBe(0);
    });

    it("M6: a lock stolen while a long step runs stops the runner with a clear error and does not release the thief's lock", async () => {
        const db = await getDb();
        await db.collection("migrationLock").deleteMany({});
        await db.collection("schemaMigrations").deleteMany({});
        const steps: Migration[] = [{ id: "0001-a", description: "a", up: async () => { await db.collection("migrationLock").updateOne({ _id: "boot" as never }, { $set: { owner: "thief" } }); await delay(600); } }, { id: "0002-b", description: "b", up: async () => undefined }];
        const err = await runMigrations(db, steps, { appVersion: "t", leaseMs: 200, ...quiet }).catch((e) => e);
        expect(err).toBeInstanceOf(MigrationError);
        expect(String(err.message)).toMatch(/lock was lost/i);
        expect((await db.collection("schemaMigrations").find({}).toArray()).map((r) => r._id)).not.toContain("0002-b");
        expect((await db.collection("migrationLock").findOne({ _id: "boot" as never }))?.owner).toBe("thief");
        await db.collection("migrationLock").deleteMany({});
    });

    it("M6: a crashed holder's lock is taken over once its (now shorter) lease runs out", async () => {
        const db = await getDb();
        await db.collection("schemaMigrations").deleteMany({});
        await db.collection("migrationLock").deleteMany({});
        await db.collection("migrationLock").insertOne({ _id: "boot" as never, owner: "crashed", acquiredAt: new Date(), expiresAt: new Date(Date.now() + 250) });
        const t0 = Date.now();
        const r = await runMigrations(db, [{ id: "0001-a", description: "a", up: async () => undefined }], { appVersion: "t", pollMs: 25, waitMs: 5000, ...quiet });
        expect(r.applied).toEqual(["0001-a"]);
        expect(Date.now() - t0).toBeGreaterThanOrEqual(200);
        expect(Date.now() - t0).toBeLessThan(4000);
    });
});

describe("connect-qr https rules and pre-RMA", () => {
    beforeEach(() => { envEnd(); envBegin("single-firm"); });
    it("http:// and non-web schemes: 503 PUBLIC_URL_NOT_HTTPS (or MISSING for junk), https fine, http://localhost allowed outside production", async () => {
        const inst = await seedInstall();
        const get = () => as(connectQr as RouteModule, inst.owner, "GET", "/api/firm-admin/connect-qr");
        for (const bad of ["http://firm.test", "http://192.168.1.5:3000", "ftp://firm.test", "javascript:alert(1)", "mailto:a@b.c", "data:text/html,hi", "file:///etc/passwd"]) {
            process.env.APP_PUBLIC_URL = bad;
            const r = await get();
            expect(r.status, bad).toBe(503);
            expect(["PUBLIC_URL_NOT_HTTPS", "PUBLIC_URL_MISSING"], `${bad} ${JSON.stringify(r.body)}`).toContain(r.body.code);
        }
        process.env.APP_PUBLIC_URL = "http://firm.test";
        expect((await get()).body.code).toBe("PUBLIC_URL_NOT_HTTPS");
        for (const bad of ["", "   ", "not a url"]) { process.env.APP_PUBLIC_URL = bad; expect((await get()).body.code, bad).toBe("PUBLIC_URL_MISSING"); }
        process.env.APP_PUBLIC_URL = "https://firm.test:8443/x?y#z";
        expect((await get()).body.qrText.startsWith("https://firm.test:8443/connect?s=")).toBe(true);
        process.env.APP_PUBLIC_URL = "http://localhost:3000";
        expect((await get()).status).toBe(200);
        vi.stubEnv("NODE_ENV", "production");
        expect((await get()).status).toBe(503);
        vi.unstubAllEnvs();
    });

    it("pre-RMA: any non-string firmId is a 400 (object, toString trick, number, array, boolean), nothing stored; the install's own id and absence still work", async () => {
        const inst = await seedInstall();
        const db = await getDb();
        const { mkUser } = await import("./world");
        const customer = await mkUser("customer", null, "Cust-pass-12345");
        const r = (firmId: unknown) => as(preRma as RouteModule, customer, "POST", "/api/customer/pre-service-requests", { body: { ...(firmId === undefined ? {} : { firmId }), servicedProducts: [{ name: "Split AC", serialNumber: "SN-1" }] } });
        for (const bad of [{ toString: "x" }, { $ne: "a" }, 12, true, [String(inst.firmId)], { valueOf: 1 }]) expect((await r(bad)).status, JSON.stringify(bad)).toBe(400);
        expect(await db.collection("preServiceRequests").countDocuments()).toBe(0);
        expect((await r(undefined)).status).toBe(200);
        expect((await r(String(inst.firmId))).status).toBe(200);
        expect((await r(String(inst.otherFirmId))).status).toBe(400);
    });
});

describe("web: the QR card", () => {
    it("ConnectMobile renders nothing on SaaS and the card (loading state) on single-firm", async () => {
        const { createElement } = await import("react");
        const { renderToStaticMarkup } = await import("react-dom/server");
        const { ConnectMobile } = await import("@/components/owner/connect-mobile");
        envEnd(); envBegin("saas");
        expect(renderToStaticMarkup(createElement(ConnectMobile))).toBe("");
        envEnd(); envBegin("single-firm");
        const html = renderToStaticMarkup(createElement(ConnectMobile));
        expect(html.length).toBeGreaterThan(0);
        expect(html).toMatch(/panel-loading|Connect the mobile app/);
    });

    it("the recovery notice banner is rendered (server snapshot: not dismissed) with a labelled dismiss button", async () => {
        const { createElement } = await import("react");
        const { renderToStaticMarkup } = await import("react-dom/server");
        const { LicenseNotices } = await import("@/components/owner/license-notices");
        const view = { hostProblemSince: null, recoveryNotice: { at: new Date().toISOString(), lid: "LIC-1" }, warnDays: 7, problem: null, clock: null } as never;
        const html = renderToStaticMarkup(createElement(LicenseNotices, { view, role: "owner" }));
        expect(html).toContain('data-testid="recovery-notice"');
        expect(html).toContain('aria-label="Dismiss this notice"');
        expect(renderToStaticMarkup(createElement(LicenseNotices, { view, role: "firmAdmin" }))).not.toContain("recovery-notice");
    });
});
